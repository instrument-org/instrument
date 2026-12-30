import { describe, expect, it } from "vitest";

import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import {
  applyFeedEvent,
  applyOlder,
  lastPageOf,
  lastTurnsOf,
  type TranscriptFeed,
  type TranscriptFeedEvent,
  TranscriptProjection,
} from "./feed";
import { instructionsChanges } from "./instructions-changes";

const sessionId = StoreId.newSessionId();

function stored(
  role: "assistant" | "user",
  parts: (id: StoreId.Message) => unknown[],
  id = StoreId.newMessageId(),
): SessionMessage.WithParts {
  const metadata = {
    createdAt: new Date(0),
    sessionId,
    ...(role === "assistant"
      ? { finishReason: "stop", modelId: "m", providerId: "p" }
      : {}),
  };
  // Only the fields the projection reads.
  return {
    id,
    metadata,
    parts: parts(id),
    role,
  } as unknown as SessionMessage.WithParts;
}

const partMeta = (messageId: StoreId.Message, id = StoreId.newPartId()) => ({
  createdAt: new Date(0),
  id,
  messageId,
  sessionId,
});
const text = (
  messageId: StoreId.Message,
  words: string,
  id?: StoreId.Part,
  state = "streaming",
) =>
  ({
    metadata: partMeta(messageId, id),
    state,
    text: words,
    type: "text",
  }) as SessionMessagePart.Type;
const typed = (words: string) =>
  stored("user", (id) => [text(id, words, undefined, "done")]);

/** A message sent with the workspace's instructions as they stood. */
const typedUnder = (instructions: string, words = "Hi") =>
  stored("user", (id) => [
    text(id, words, undefined, "done"),
    {
      data: { file: "AGENTS.md", instructions },
      metadata: partMeta(id),
      type: "data-workspaceInstructions",
    },
  ]);
const updated = [{ instructions: "updated", kind: "workspace" }];
const changesIn = (feed: TranscriptFeed) =>
  feed.messages.map(
    (message) => message.role === "user" && message.instructionsChanges,
  );

describe("instructions changed between messages", () => {
  it("says what changed on the message that brought it, without the texts", () => {
    const feed = lastTurnsOf([typedUnder("Be brief"), typedUnder("Be kind")]);
    expect(changesIn(feed)).toEqual([undefined, updated]);
    expect(JSON.stringify(feed)).not.toMatch(/Be (brief|kind)/);
  });

  it("reads a page's first message against the page above it", () => {
    const messages = [
      typedUnder("Be brief"),
      typedUnder("Be kind"),
      typedUnder("Be kind"),
    ];
    const last = lastTurnsOf(messages, { turns: 2 });
    expect(changesIn(last)).toEqual([updated, undefined]);
    const above = lastTurnsOf(messages, { before: last.messages[0]!.id });
    expect(changesIn(applyOlder(last, above))).toEqual([
      undefined,
      updated,
      undefined,
    ]);
  });

  it("sends what a new message brought, and again when its notes come after it", () => {
    const first = typedUnder("Be brief");
    const second = typedUnder("Be kind", "Two");
    const third = typed("Three");
    const notes = stored("user", () => typedUnder("Be quick").parts.slice(1));
    const projection = new TranscriptProjection();
    let held = applyFeedEvent(undefined, projection.reset([first]));
    const arrive = (
      message: SessionMessage.WithParts,
      all: SessionMessage.WithParts[],
    ) => {
      const event = projection.update({
        changed: [message],
        instructions: instructionsChanges(all),
        removed: [],
      });
      held = applyFeedEvent(held, event!);
    };
    arrive(second, [first, second]);
    expect(changesIn(held)).toEqual([undefined, updated]);
    arrive(third, [first, second, third]);
    arrive(notes, [first, second, third, notes]);
    expect(changesIn(held)).toEqual([undefined, updated, updated, undefined]);
  });
});

describe("TranscriptProjection", () => {
  it("keeps the objects of what did not move when a reader comes back", () => {
    const same = typed("One");
    const id = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const moved = (words: string) =>
      stored("assistant", (message) => [text(message, words, partId)], id);
    const held = applyFeedEvent(
      undefined,
      new TranscriptProjection().reset([same, moved("Two")]),
    );
    const back = applyFeedEvent(
      held,
      new TranscriptProjection().reset([same, moved("Two and more")]),
    );
    expect(back.messages[0]).toBe(held.messages[0]);
    expect(back.messages[1]).not.toBe(held.messages[1]);
  });

  it("sends a settled reply whose metadata alone changed whole", () => {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const reply = (extra: Record<string, unknown>) =>
      stored(
        "assistant",
        (id) => [
          {
            ...text(id, "Words", partId, "done"),
            metadata: { ...partMeta(id, partId), ...extra },
          },
        ],
        messageId,
      );
    const projection = new TranscriptProjection();
    projection.reset([typed("Hi"), reply({})]);
    const next = projection.update({
      changed: [reply({ promptsSent: [{ fence: 0 }] })],
      removed: [],
    });
    expect(next?.kind === "change" && next.patches).toMatchObject([
      { kind: "part", part: { metadata: { promptsSent: [{ fence: 0 }] } } },
    ]);
  });

  it.each(["the notes", "the late step"])(
    "places %s by the session's order where that is not by id",
    (arrives) => {
      const asked = typed("Hi");
      const notes = typed("");
      const late = stored("assistant", (id) => [text(id, "Late")]);
      const inOrder = [asked, late, notes];
      const last = arrives === "the notes" ? notes : late;
      const projection = new TranscriptProjection();
      const first = projection.reset(inOrder.filter((each) => each !== last));

      const next = projection.update({
        changed: [last],
        ids: inOrder.map(({ id }) => id),
        removed: [],
      });

      const held = applyFeedEvent(applyFeedEvent(undefined, first), next!);
      expect(held.messages.map(({ id }) => id)).toEqual(
        inOrder.map(({ id }) => id),
      );
    },
  );

  it("sends only the words a token adds", () => {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const reply = (words: string) =>
      stored("assistant", (id) => [text(id, words, partId)], messageId);
    const projection = new TranscriptProjection();
    const first = projection.reset([typed("Hi"), reply("Good")]);
    const next = projection.update({
      changed: [reply("Good day")],
      removed: [],
    });
    expect(next).toEqual({
      kind: "change",
      patches: [{ kind: "append", messageId, partId, text: " day" }],
      removed: [],
      upserted: [],
    });
    if (!next) {
      throw new Error("Nothing was sent");
    }
    const held = applyFeedEvent(applyFeedEvent(undefined, first), next);
    const last = held.messages.at(-1)?.parts[0];
    expect(last?.type === "text" && last.text).toBe("Good day");
  });

  it("sends nothing when what changed does not show", () => {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const reply = () =>
      stored(
        "assistant",
        (id) => [
          text(id, "Done", partId, "done"),
          { metadata: partMeta(id), type: "step-start" },
        ],
        messageId,
      );
    const projection = new TranscriptProjection();
    projection.reset([reply()]);
    expect(
      projection.update({ changed: [reply()], removed: [] }),
    ).toBeUndefined();
  });

  // A message its records had not named a computer for goes out again whole
  // once they do.
  it("says which computer a message was sent on, and sends a new one whole", () => {
    const question = typed("Hi");
    const reply = stored("assistant", (id) => [
      text(id, "Hello", StoreId.newPartId(), "done"),
    ]);
    const projection = new TranscriptProjection();
    const reset = projection.reset([question, reply]);
    expect(
      reset.kind === "reset" && reset.messages.map((one) => one.writtenOn),
    ).toEqual([undefined, undefined]);

    const air = { device: "dev_AIR00000", here: false, name: "MacBook Air" };
    const event = projection.update({
      changed: [question, reply],
      removed: [],
      writtenOn: new Map([
        [question.id, air],
        [reply.id, air],
      ]),
    });
    expect(
      event?.kind === "change" &&
        event.upserted.map((one) => ({
          role: one.role,
          writtenOn: one.writtenOn,
        })),
    ).toEqual([
      { role: "user", writtenOn: air },
      { role: "assistant", writtenOn: air },
    ]);

    // A change to a message that brings no writer leaves the one it has.
    expect(
      projection.update({ changed: [question, reply], removed: [] }),
    ).toBeUndefined();
  });

  it("patches a call's part without touching its step, which shares its id", () => {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const metadata = {
      createdAt: new Date(0),
      id: partId,
      messageId,
      sessionId,
    };
    const step = { metadata, status: "done", tool: "tool-x", type: "step" };
    const tool = {
      input: {},
      metadata,
      state: "input-available",
      type: "tool-x",
    };
    const held = {
      hasOlder: false,
      olderTurns: 0,
      messages: [
        { id: messageId, metadata: {}, parts: [step, tool], role: "assistant" },
      ],
    } as unknown as TranscriptFeed;
    const next = applyFeedEvent(held, {
      kind: "change",
      patches: [
        {
          kind: "part",
          messageId,
          part: { ...tool, state: "output-available" },
        },
      ],
      removed: [],
      upserted: [],
    } as unknown as TranscriptFeedEvent);
    expect(next.messages[0]?.parts.map((part) => part.type)).toEqual([
      "step",
      "tool-x",
    ]);
  });

  it.each([
    [
      "a sign-in's running step when its card lands",
      "tool-connect_app",
      { state: "input-available" },
      {
        output: {
          kind: "sign-in",
          name: "Notion",
          slug: "notion",
          state: "asked",
        },
        state: "output-available",
      },
    ],
    [
      "a question's step when it finishes streaming",
      "tool-choose",
      { state: "input-streaming" },
      { state: "input-available" },
    ],
  ])("replaces %s", (_name, type, before, after) => {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const call = (state: object) =>
      stored(
        "assistant",
        (id) => [
          {
            input: { apps: ["notion"], questions: [] },
            metadata: partMeta(id, partId),
            toolCallId: "call",
            type,
            ...state,
          },
        ],
        messageId,
      );
    const projection = new TranscriptProjection();
    const first = projection.reset([typed("Hi"), call(before)]);
    const next = projection.update({ changed: [call(after)], removed: [] });
    if (!next) {
      throw new Error("Nothing was sent");
    }
    const held = applyFeedEvent(applyFeedEvent(undefined, first), next);
    expect(held.messages.at(-1)?.parts.map((part) => part.type)).toEqual([
      type,
    ]);
  });

  it("leaves what did not move as the same objects", () => {
    const a = typed("One");
    const projection = new TranscriptProjection();
    const held = applyFeedEvent(undefined, projection.reset([a]));
    const added = stored("assistant", (id) => [text(id, "Reply")]);
    const event = projection.update({ changed: [added], removed: [] });
    if (!event) {
      throw new Error("Nothing was sent");
    }
    const next = applyFeedEvent(held, event);
    expect(next.messages[0]).toBe(held.messages[0]);
    expect(next.messages).toHaveLength(2);
  });

  it("carries a step that keeps a call's words out of what is sent", () => {
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const call = (output: string) =>
      stored(
        "assistant",
        (id) => [
          {
            input: { command: "cat big" },
            metadata: { ...partMeta(id, partId), startedAt: new Date(0) },
            output: { exitCode: 0, output },
            state: "output-available",
            toolCallId: "x",
            type: "tool-bash",
          },
        ],
        messageId,
      );
    const projection = new TranscriptProjection();
    const first = projection.reset([call("x".repeat(100_000))]);
    expect(JSON.stringify(first).length).toBeLessThan(2000);
  });
});

describe("paging", () => {
  const session = Array.from({ length: 5 }, (_, turn) => [
    typed(`Turn ${turn.toString()}`),
    stored("assistant", (id) => [text(id, `Reply ${turn.toString()}`)]),
  ]).flat();

  it("gives the last turns whole, and says more are above them", () => {
    const feed = lastTurnsOf(session, { turns: 2 });
    expect(feed.hasOlder).toBe(true);
    expect(feed.olderTurns).toBe(3);
    expect(feed.messages).toHaveLength(4);
    expect(feed.messages[0]?.id).toBe(session[6]?.id);
  });

  it("reads the page before a message, and puts it above what is held", () => {
    const held = lastTurnsOf(session, { turns: 2 });
    const older = lastTurnsOf(session, {
      before: held.messages[0]?.id,
      turns: 2,
    });
    const both = applyOlder(held, older);
    expect(both.messages[0]?.id).toBe(session[2]?.id);
    expect(both.messages).toHaveLength(8);
    expect(both.hasOlder).toBe(true);
    expect(both.olderTurns).toBe(1);
  });

  it("adds nothing twice when a page arrives a second time", () => {
    const held = lastTurnsOf(session, { turns: 2 });
    const older = lastTurnsOf(session, {
      before: held.messages[0]?.id,
      turns: 2,
    });
    const once = applyOlder(held, older);
    const twice = applyOlder(once, older);
    expect(twice.messages.map((message) => message.id)).toEqual(
      once.messages.map((message) => message.id),
    );
    // A page reaching past what is held adds only its part above it.
    const overlapping = applyOlder(
      held,
      lastTurnsOf(session, { before: held.messages[2]?.id, turns: 2 }),
    );
    expect(overlapping.messages.map((message) => message.id)).toEqual(
      session.slice(4).map((message) => message.id),
    );
  });

  it("reaches back to the turn holding a message a reader left off at", () => {
    // A reply's message: its turn comes whole, from the message over it.
    const through = [session[3]!.id];
    const feed = lastTurnsOf(session, { through, turns: 2 });
    expect(feed.messages[0]?.id).toBe(session[2]?.id);
    expect(feed.olderTurns).toBe(1);
    // One already among the last turns, or gone since, asks for nothing more.
    for (const id of [session[8]!.id, StoreId.newMessageId()]) {
      expect(lastTurnsOf(session, { through: [id], turns: 2 })).toEqual(
        lastTurnsOf(session, { turns: 2 }),
      );
    }
  });

  it("counts only the session's own turns above, not those a task has from its chat", () => {
    const task = StoreId.newSessionId();
    const own = Array.from({ length: 3 }, (_, turn) => {
      const message = typed(`Task turn ${turn.toString()}`);
      message.metadata.sessionId = task;
      return message;
    });
    const feed = lastTurnsOf([...session, ...own], {
      sessionId: task,
      turns: 2,
    });
    expect(feed.hasOlder).toBe(true);
    expect(feed.olderTurns).toBe(1);
  });

  it("gives the whole of a short session and says nothing is above it", () => {
    const feed = lastTurnsOf(session);
    expect(feed.hasOlder).toBe(false);
    expect(feed.olderTurns).toBe(0);
    expect(feed.messages).toHaveLength(session.length);
  });
});

describe("lastPageOf", () => {
  const session = Array.from({ length: 25 }, (_, turn) => [
    typed(`Turn ${turn.toString()}`),
    stored("assistant", (id) => [text(id, `Reply ${turn.toString()}`)]),
  ]).flat();

  it("keeps what a reader is first sent of a feed that read pages above it", () => {
    const whole = lastTurnsOf(session, { turns: 25 });
    expect(lastPageOf(whole, sessionId)).toEqual(
      lastTurnsOf(session, { sessionId }),
    );
  });

  it("keeps the turns above that back to where a reader left off", () => {
    const whole = lastTurnsOf(session, { turns: 25 });
    const through = [session[10]!.id];
    expect(lastPageOf(whole, sessionId, through)).toEqual(
      lastTurnsOf(session, { sessionId, through }),
    );
    expect(lastPageOf(whole, sessionId, through).olderTurns).toBe(5);
  });

  it("gives back a feed of one page as it is", () => {
    const first = lastTurnsOf(session, { sessionId });
    expect(lastPageOf(first, sessionId)).toBe(first);
  });
});
