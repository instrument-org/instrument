import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import {
  type StepPart,
  type TranscriptMessage,
  transcriptMessage,
} from "./transcript-message";
import { turnVideosOf } from "./turn-videos";
import { repliesOf, type Turn, turnsOf, type TurnsCache } from "./turns-of";

const sessionId = StoreId.newSessionId();
let clock = Date.parse("2026-12-20T09:00:00Z");
const tick = () => new Date((clock += 1000));

type Build = (messageId: StoreId.Message) => SessionMessagePart.Type;

function message(
  role: "assistant" | "user",
  ...builds: Build[]
): TranscriptMessage {
  const id = StoreId.newMessageId();
  const light = transcriptMessage({
    id,
    metadata: {
      createdAt: tick(),
      sessionId,
      ...(role === "assistant" && {
        finishedAt: tick(),
        modelId: "m",
        providerId: "p",
      }),
    },
    parts: builds.map((build) => build(id)),
    role,
    // A stored message as the store hands it back; only what is read here.
  } as unknown as SessionMessage.WithParts);
  if (!light) {
    throw new Error("Not a transcript message");
  }
  return light;
}

const part =
  (fields: Record<string, unknown>, id = StoreId.newPartId()): Build =>
  (messageId) =>
    ({
      ...fields,
      metadata: { createdAt: tick(), id, messageId, sessionId },
      // One part of a kind the test names, with only the fields read here.
    }) as unknown as SessionMessagePart.Type;

const says = (text: string, state: "done" | "streaming" = "done") =>
  part({ state, text, type: "text" });
const typed = (text: string) => message("user", says(text));

const call = (tool: string, fields: Record<string, unknown>, id?: string) =>
  part(
    {
      input: {},
      output: { exitCode: 0 },
      state: "output-available",
      toolCallId: "call",
      type: `tool-${tool}`,
      ...fields,
    },
    id as StoreId.Part | undefined,
  );
const looks = () => call("bash", { input: { activity: "Looking" } });

const model = { connection: "Grok", name: "Grok Imagine Video 1.5" };
const asks = (id: StoreId.Part) =>
  call(
    "generate_video",
    {
      input: { filePath: "clip", prompt: "A harbor" },
      output: {
        filePath: "clip.mp4",
        ignored: [],
        settings: { aspectRatio: "9:16", duration: 6 },
        state: "started",
        videoModel: model,
      },
    },
    id,
  );
const cutOff = (id: StoreId.Part) =>
  call(
    "generate_video",
    {
      errorText: "Stopped",
      input: { aspectRatio: "1:1", filePath: "clip", prompt: "A harbor" },
      state: "output-error",
    },
    id,
  );
const told = (id: StoreId.Part, status: "failed" | "made" = "made") =>
  message(
    "user",
    part({
      data: { videos: [{ id, model, path: "clip.mp4", status }] },
      type: "data-videoEvent",
    }),
  );

const shape = (turn: Turn | undefined) =>
  turn?.rows.map((row) =>
    row.kind === "text"
      ? row.part.text
      : row.kind === "video-spaces" || row.kind === "activity"
        ? `${row.kind} x${row.steps.length.toString()}`
        : row.kind,
  );

const done = { isRunning: false };

describe("a video call's space", () => {
  it("goes under the first words said after it, out of the work", () => {
    const [turn] = turnsOf(
      [
        typed("Film the harbor"),
        message("assistant", looks(), asks(StoreId.newPartId())),
        message("assistant", says("On its way.")),
        message("assistant", looks(), says("The rest is done too.")),
      ],
      done,
    );
    expect(shape(turn)).toEqual([
      "activity x1",
      "On its way.",
      "video-spaces x1",
      "activity x1",
      "The rest is done too.",
    ]);
  });

  it("goes above the work that comes before any words, with the one asked for beside it", () => {
    const [turn] = turnsOf(
      [
        typed("Film the harbor twice"),
        message(
          "assistant",
          asks(StoreId.newPartId()),
          asks(StoreId.newPartId()),
        ),
        message("assistant", looks(), says("Both are on their way.")),
      ],
      done,
    );
    expect(shape(turn)).toEqual([
      "video-spaces x2",
      "activity x1",
      "Both are on their way.",
    ]);
  });

  it("is the agent's working line until something follows it", () => {
    const messages = [
      typed("Film the harbor"),
      message("assistant", asks(StoreId.newPartId())),
    ];
    const [live] = turnsOf(messages, { isRunning: true });
    expect(shape(live)).toEqual(["activity x1"]);
    expect(live?.live?.kind).toBe("activity");
    expect(shape(turnsOf(messages, done)[0])).toEqual(["video-spaces x1"]);
  });

  it("waits for the words said after it to be whole", () => {
    const asked = [
      typed("Film the harbor"),
      message("assistant", asks(StoreId.newPartId())),
    ];
    const live = { isRunning: true };
    const saying = (state: "done" | "streaming") =>
      turnsOf(
        [...asked, message("assistant", says("On its way", state))],
        live,
      );
    expect(shape(saying("streaming")[0])).toEqual(["On its way"]);
    expect(shape(saying("done")[0])).toEqual(["On its way", "video-spaces x1"]);
  });

  it("stays in view when the work around it folds, under a footer of its own reply", () => {
    const turns = turnsOf(
      [
        typed("Film the harbor"),
        message("assistant", looks(), asks(StoreId.newPartId())),
        message("assistant", looks(), says("On its way.")),
      ],
      done,
    );
    const [turn] = turns;
    expect(
      turn?.rows
        .filter((row) => turn.foldedRowIds.has(row.id))
        .map((row) => row.kind),
    ).toEqual(["activity", "activity"]);

    const [after] = turnsOf(
      [
        typed("Film the harbor"),
        message("assistant", looks(), asks(StoreId.newPartId())),
        message("assistant", says("On its way.")),
      ],
      done,
    );
    expect(after?.foldedRowIds.size).toBe(1);
    expect([...repliesOf(after ? [after] : []).ends.values()]).toMatchObject([
      { hasFooter: true },
    ]);
  });

  it("comes for a call that was cut off only once its video is known of", () => {
    const id = StoreId.newPartId();
    const messages = [
      typed("Film the harbor"),
      message("assistant", cutOff(id)),
    ];
    const cache: TurnsCache = new Map();
    expect(shape(turnsOf(messages, done, cache)[0])).toEqual(["activity x1"]);
    const [known] = turnsOf(
      messages,
      { ...done, videosInTheMaking: [id] },
      cache,
    );
    expect(shape(known)).toEqual(["video-spaces x1"]);
    const [space] = known?.rows ?? [];
    expect(
      space?.kind === "video-spaces" &&
        space.steps.map(({ video }: StepPart) => video),
    ).toEqual([{ aspectRatio: "1:1", cutOff: true, path: "clip.mp4" }]);
    // The job is gone once the chat is told, whose note then vouches for it.
    expect(shape(turnsOf([...messages, told(id)], done, cache)[0])?.[0]).toBe(
      "video-spaces x1",
    );
  });
});

describe("turnVideosOf", () => {
  const read = (messages: TranscriptMessage[]) => {
    const turns = turnsOf(messages, done);
    const videos = turnVideosOf(turns);
    return turns.map((turn) => {
      const found = videos.get(turn.id);
      return (
        found && {
          came: Object.values(found.came).map(({ isBelow }) => isBelow),
          isInLastReply: found.isInLastReply,
          landed: found.landed.length,
        }
      );
    });
  };

  it("fills the space in the reply that asked while that is the chat's last", () => {
    const id = StoreId.newPartId();
    const asked = [
      typed("Film the harbor"),
      message("assistant", asks(id), says("On its way.")),
    ];
    expect(
      read([...asked, told(id), message("assistant", says("Here it is."))]),
    ).toEqual([
      { came: [false], isInLastReply: true, landed: 0 },
      { came: [], isInLastReply: true, landed: 0 },
    ]);
  });

  it("leaves the clip to the reply it came with once the person wrote on", () => {
    const id = StoreId.newPartId();
    expect(
      read([
        typed("Film the harbor"),
        message("assistant", asks(id), says("On its way.")),
        typed("And a title?"),
        message("assistant", says("Harbor at dawn.")),
        told(id),
        message("assistant", says("The clip is ready.")),
      ]),
    ).toEqual([
      { came: [true], isInLastReply: false, landed: 0 },
      undefined,
      { came: [], isInLastReply: true, landed: 1 },
    ]);
  });

  it("holds a clip back until the reply that brings it has said something", () => {
    const id = StoreId.newPartId();
    const before = [
      typed("Film the harbor"),
      message("assistant", asks(id), says("On its way.")),
      typed("And a title?"),
      message("assistant", says("Harbor at dawn.")),
      told(id),
    ];
    const arriving = (isRunning: boolean, ...after: TranscriptMessage[]) => {
      const turns = turnsOf([...before, ...after], { isRunning });
      const videos = turnVideosOf(turns);
      const [first, , last] = turns.map((turn) => videos.get(turn.id));
      expect(first?.came[id]?.arriving).toEqual(last?.arriving);
      return last?.arriving;
    };
    // The reply has not begun, and may never where the app closed first.
    expect(arriving(false)).toEqual({ by: expect.any(Date) });
    expect(arriving(true)).toEqual({});
    expect(
      arriving(true, message("assistant", says("The clip", "streaming"))),
    ).toEqual({});
    const said = message("assistant", says("The clip is ready."));
    expect(arriving(true, said)).toBeUndefined();
    expect(arriving(false, said)).toBeUndefined();
  });

  it("draws a clip whose call is not here, a task's, where it came", () => {
    const messages = [
      typed("Film the harbor"),
      message("assistant", says("A task is on it.")),
      told(StoreId.newPartId()),
      message("assistant", says("The clip is ready.")),
    ];
    expect(read(messages)[1]).toEqual({
      came: [],
      isInLastReply: true,
      landed: 1,
    });
    expect(shape(turnsOf(messages, done)[1])).toEqual([
      "The clip is ready.",
      "videos",
    ]);
  });

  it("keeps the note's own line for one that was not made", () => {
    const [, after] = turnsOf(
      [
        typed("Film the harbor"),
        message("assistant", says("A task is on it.")),
        told(StoreId.newPartId(), "failed"),
        message("assistant", says("It could not be made.")),
      ],
      done,
    );
    expect(shape(after)).toEqual(["note", "It could not be made."]);
  });
});
