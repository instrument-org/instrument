import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { forgetChatFolders, sessionOfChat } from "../record-folders";
import { ChatRecords, installChatRecords } from "../records/chat-records";
import { type DeviceId } from "../records/device-id";
import { createRandom } from "../records/seeded-random";
import { DEVICE_A, DEVICE_B, DEVICE_C } from "../records/test-records";
import { workspacePlaces } from "../workspace-places";
import {
  type AskActions,
  answerAsksHere,
  GIVE_UP_MS,
  TAKE_MS,
} from "./tasks-elsewhere";
import { earlierRun, MOVE_WAIT_MS, runRecords } from "./moved-turn";
import {
  askTurnAgain,
  askBegunTurnsToStop,
  askTurnElsewhere,
  askTurnStopElsewhere,
  moveTurn,
  startMovedTurnNow,
  turnElsewhere,
} from "./turns-elsewhere";
import { usePlaces } from "../../test/helpers/use-places";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const workspace = recordingWorkspace();

/**
 * A message moved from one computer to another while the first may already
 * have it. Each device here has its own folder of the chat's records, and
 * one device's files reach another only where a test carries them, so the
 * tests decide what each has read. Only the clock is faked.
 */

/** The person's own device, and the computers the message goes to first and second. */
const ME = DEVICE_A;
const FIRST = DEVICE_B;
const SECOND = DEVICE_C;
const DEVICES = [ME, FIRST, SECOND];

// The actions here hand the model on without reading it.
const RUNNABLE = {} as unknown as AIGatewayModel.Type;

/** What each computer's `status.json` says, awake where it is not here. */
const away = new Map<DeviceId, "asleep" | "awake" | "closed">();

vi.mock(import("../computers"), async (importOriginal) => ({
  ...(await importOriginal()),
  listComputers: () =>
    Promise.resolve(
      DEVICES.map((device) => {
        const kind = away.get(device) ?? "awake";
        return {
          device,
          here: false,
          launchedAt: new Date(0),
          name: device,
          installs: [],
          platform: "darwin",
          runsSchedules: true,
          state: kind === "awake" ? { kind } : { kind, since: new Date() },
          stopsTurns: true,
          takesTasks: true,
          takesTurns: true,
        };
      }),
    ),
}));

// No agent runs in this process but the turns `running` says.
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: () => running.has(workspacePlaces().deviceId),
}));

let root: string;
let records: Map<DeviceId, ChatRecords>;
/** The turns at work, by the device each runs on. */
let running: Set<DeviceId>;
/** Every turn started, in order. */
let started: DeviceId[];
/** Whether two devices were ever at work at once. */
let overlapped: boolean;

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z"), toFake: ["Date"] });
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "switch-")));
  running = new Set();
  away.clear();
  started = [];
  overlapped = false;
  records = new Map();
  for (const device of DEVICES) {
    records.set(device, await opened(device));
  }
});

afterEach(async () => {
  installChatRecords(undefined);
  await Promise.all([...records.values()].map((each) => each.dispose()));
  await fs.rm(root, { force: true, recursive: true });
  vi.useRealTimers();
});

async function opened(device: DeviceId) {
  await fs.mkdir(path.join(root, device, "chats"), { recursive: true });
  return new ChatRecords({
    app: "0.0.0-test",
    device,
    dirOf: (chatId) => path.join(root, device, "chats", chatId),
    fsync: false,
  });
}

/** Lets time pass on every device's clock. */
function pass(ms: number) {
  vi.setSystemTime(Date.now() + ms);
}

/** Does something as one of the devices, a moment after whatever came before. */
async function on<T>(device: DeviceId, act: () => Promise<T>): Promise<T> {
  pass(10);
  installChatRecords(records.get(device));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, device, "chats")),
    deviceId: device,
    rootDir: WorkspaceDirSchema.parse(path.join(root, device)),
  });
  forgetChatFolders();
  return await act();
}

/** Carries what a device has written to another one. */
async function carry(from: DeviceId, to: DeviceId, { chatId }: Sent) {
  const source = path.join(root, from, "chats", chatId);
  const target = path.join(root, to, "chats", chatId);
  if (!existsSync(source)) {
    return;
  }
  await fs.mkdir(target, { recursive: true });
  for (const name of await fs.readdir(source)) {
    if (name.includes(from)) {
      await fs.copyFile(path.join(source, name), path.join(target, name));
    }
  }
  await records.get(to)?.catchUp(chatId);
}

/** A message the person writes on the device at hand. */
async function writes(chatId: ChatId, text: string, attached?: string) {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  const sessionId = sessionIn(chatId);
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId,
          },
          text,
          type: "text",
        },
        ...(attached === undefined
          ? []
          : [
              {
                data: {
                  files: [
                    {
                      filename: "notes.txt",
                      filePath: AbsolutePathSchema.parse(attached),
                      mimeType: "text/plain",
                      modifiedAt: 0,
                      size: 1,
                    },
                  ],
                },
                metadata: {
                  createdAt,
                  id: StoreId.newPartId(),
                  messageId: id,
                  sessionId,
                },
                type: "data-attachments" as const,
              },
            ]),
      ],
      role: "user",
    },
    chatId,
  );
  if (saved.isErr()) throw saved.error;
  return id;
}

/** A person's message, asked of the first computer. */
async function sent() {
  return await on(ME, async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    const message = await writes(chatId, "Summarize the notes.");
    const ask = await askTurnElsewhere({ chatId, device: FIRST, message });
    return { ask, chatId, message, sessionId };
  });
}

type Sent = Awaited<ReturnType<typeof sent>>;

/** A step of the reply of the turn a device runs, or the end of it. */
async function replies(
  chatId: ChatId,
  finishReason: "stop" | "tool-calls" | "aborted",
) {
  const createdAt = new Date();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt,
        finishReason,
        finishedAt: createdAt,
        modelId: "model",
        providerId: "anthropic",
        sessionId: sessionIn(chatId),
      },
      parts: [],
      role: "assistant",
    },
    chatId,
  );
  if (saved.isErr()) throw saved.error;
}

function sessionIn(chatId: ChatId): StoreId.Session {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) throw new Error("The chat has no session");
  return sessionId;
}

/** What a computer does for the asks it takes: a turn that has written one step. */
function actionsOn(
  device: DeviceId,
  { model }: { model: boolean },
): AskActions {
  return {
    failTurn: () => Promise.resolve(),
    runTurn: async (chatId, message, _model, { ask }) => {
      StoreId.noteMessageRead(message.id);
      started.push(device);
      running.add(device);
      overlapped ||= running.size > 1;
      const saved = await ChatWrites.saveMessageWithParts(
        {
          id: StoreId.newMessageId(),
          metadata: {
            createdAt: new Date(),
            sessionId: message.metadata.sessionId,
            turnAsk: ask,
          },
          parts: [],
          role: "user",
        },
        chatId,
      );
      if (saved.isErr()) throw saved.error;
      pass(10);
      await replies(chatId, "tool-calls");
    },
    startTask: () => Promise.resolve(),
    stop: async (chatId, sessionId) => {
      running.delete(device);
      pass(10);
      const saved = await ChatWrites.stopped(
        chatId,
        sessionId,
        "person",
        new Date(),
      );
      if (saved.isErr()) throw saved.error;
    },
    stoppable: () => Promise.resolve(running.has(device)),
    turnModel: () => Promise.resolve(model ? RUNNABLE : undefined),
  };
}

/** A computer reads the chat and answers what is asked of it. */
async function look(device: DeviceId, { chatId }: Sent, { model = true } = {}) {
  await on(device, async () => {
    if (sessionOfChat(chatId)) {
      await answerAsksHere(workspace, chatId, actionsOn(device, { model }));
    }
  });
}

/** The person moves the message to the second computer. */
async function moves({ chatId }: Sent, device: DeviceId = SECOND) {
  const moved = await on(ME, () =>
    moveTurn({ chatId, device, stopHere: () => Promise.resolve(), workspace }),
  );
  expect(moved).toBe(true);
}

/** What a computer's `status.json` says, as each device last had it. */
function says(device: DeviceId, state: "asleep" | "awake" | "closed") {
  away.set(device, state);
}

/** What the second computer's turn is told of the computer before it. */
async function toldOnSecond({ chatId, sessionId }: Sent) {
  return await on(SECOND, async () => {
    const run = await runRecords(chatId, sessionId);
    const ask = run?.states.findLast(
      ({ ask: { device, kind } }) => device === SECOND && kind === "turn",
    );
    return run && ask && earlierRun(ask.ask.id, run);
  });
}

/** The computers whose replies the chat has, each where its run is. */
async function writersOf({ chatId, sessionId }: Sent, reader: DeviceId) {
  return await on(reader, async () => {
    const history = (
      await ChatReads.history({ chatId, sessionId })
    )._unsafeUnwrap();
    const writers = (await ChatReads.writers({ chatId }))._unsafeUnwrap();
    return history.messages.map(({ id }) => writers.get(id));
  });
}

/** The first computer takes the message and starts on it, and the person's device hears. */
async function startedOnFirst() {
  const chat = await sent();
  await carry(ME, FIRST, chat);
  await look(FIRST, chat);
  await carry(FIRST, ME, chat);
  return chat;
}

const standing = ({ chatId }: Sent) =>
  on(ME, () => turnElsewhere(workspace, chatId));

describe("a message moved to a second computer", () => {
  it("runs there once the first says it stopped, never both at once", async () => {
    const chat = await startedOnFirst();
    await moves(chat);
    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      movedFrom: FIRST,
      status: "switching",
    });

    await carry(ME, SECOND, chat);
    await carry(FIRST, SECOND, chat);
    await look(SECOND, chat);
    expect(started).toEqual([FIRST]);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);
    await carry(FIRST, SECOND, chat);
    await look(SECOND, chat);

    expect(started).toEqual([FIRST, SECOND]);
    expect(overlapped).toBe(false);
    expect(await toldOnSecond(chat)).toEqual({
      device: FIRST,
      standing: "stopped",
    });
    await carry(FIRST, ME, chat);
    await carry(SECOND, ME, chat);
    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      status: "running",
    });
  });

  it("runs there after thirty seconds with no word from the first", async () => {
    const chat = await startedOnFirst();
    await moves(chat);
    await carry(ME, SECOND, chat);
    await carry(FIRST, SECOND, chat);

    pass(MOVE_WAIT_MS - 1000);
    await look(SECOND, chat);
    expect(started).toEqual([FIRST]);
    pass(1000);
    await look(SECOND, chat);

    expect(started).toEqual([FIRST, SECOND]);
    expect(await toldOnSecond(chat)).toEqual({
      device: FIRST,
      standing: "atWork",
    });
  });

  it.each(["asleep", "closed"] as const)(
    "runs there at once when the first is %s",
    async (state) => {
      const chat = await startedOnFirst();
      says(FIRST, state);
      await moves(chat);
      await carry(ME, SECOND, chat);
      await carry(FIRST, SECOND, chat);

      await look(SECOND, chat);

      expect(started).toEqual([FIRST, SECOND]);
    },
  );

  it("runs there at once when the first had not taken it", async () => {
    const chat = await sent();
    await moves(chat);
    await carry(ME, SECOND, chat);

    await look(SECOND, chat);

    expect(started).toEqual([SECOND]);
    expect(await toldOnSecond(chat)).toBeUndefined();
  });

  it("leaves a message with a file from outside the Instrument folder where it runs", async () => {
    const outside = path.join(root, "elsewhere", "notes.txt");
    const chatId = await on(ME, async () => {
      const made = await chatFor(StoreId.newSessionId());
      await writes(made, "Summarize this.", outside);
      return made;
    });
    running.add(ME);
    const stopHere = vi.fn(() => Promise.resolve());

    const moved = await on(ME, () =>
      moveTurn({ chatId, device: SECOND, stopHere, workspace }),
    );

    expect(moved).toBe(false);
    expect(stopHere).not.toHaveBeenCalled();
  });

  it("moves a turn the person's own computer began by itself", async () => {
    const chat = await on(ME, async () => {
      const sessionId = StoreId.newSessionId();
      const chatId = await chatFor(sessionId);
      const message = await writes(chatId, "Summarize the notes.");
      pass(10);
      await replies(chatId, "tool-calls");
      return { ask: "", chatId, message, sessionId };
    });
    running.add(ME);
    await on(ME, () =>
      moveTurn({
        chatId: chat.chatId,
        device: SECOND,
        stopHere: () =>
          actionsOn(ME, { model: true }).stop(
            chat.chatId,
            chat.sessionId,
            "person",
          ),
        workspace,
      }),
    );
    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      movedFrom: ME,
      status: "waiting",
    });
    await carry(ME, SECOND, chat);
    await look(SECOND, chat);

    expect(started).toEqual([SECOND]);
    expect(await toldOnSecond(chat)).toEqual({
      device: ME,
      standing: "stopped",
    });
    await carry(SECOND, ME, chat);
    expect(await standing(chat)).toMatchObject({ status: "running" });
  });

  it("says it is switching while the first writes on in a turn it began by itself", async () => {
    const chat = await on(FIRST, async () => {
      const sessionId = StoreId.newSessionId();
      const chatId = await chatFor(sessionId);
      const message = await writes(chatId, "Summarize the notes.");
      pass(10);
      await replies(chatId, "tool-calls");
      return { ask: "", chatId, message, sessionId };
    });
    await carry(FIRST, ME, chat);
    await on(ME, () =>
      askTurnElsewhere({
        after: "stop",
        chatId: chat.chatId,
        device: SECOND,
        message: chat.message,
      }),
    );
    pass(2000);
    await on(FIRST, () => replies(chat.chatId, "tool-calls"));
    await carry(FIRST, ME, chat);

    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      movedFrom: FIRST,
      status: "switching",
    });
  });

  it("is running there while only the first's late stop has arrived", async () => {
    const chat = await startedOnFirst();
    await moves(chat);
    pass(MOVE_WAIT_MS);
    await carry(ME, SECOND, chat);
    await on(SECOND, async () => {
      const asks = (await ChatReads.deviceAsks(chat))._unsafeUnwrap();
      const own = asks.findLast(({ ask }) => ask.device === SECOND);
      await ChatWrites.deviceAnswer(chat.chatId, chat.sessionId, {
        ask: own?.ask.id ?? "",
        result: "taken",
      });
    });
    await carry(SECOND, ME, chat);
    await carry(ME, FIRST, chat);
    await look(FIRST, chat);
    await carry(FIRST, ME, chat);

    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      status: "running",
    });
  });

  it("runs there at once when the person says not to wait", async () => {
    const chat = await startedOnFirst();
    await moves(chat);
    await on(ME, () => startMovedTurnNow(chat.chatId));
    await carry(ME, SECOND, chat);
    await carry(FIRST, SECOND, chat);

    await look(SECOND, chat);

    expect(started).toEqual([FIRST, SECOND]);
  });

  it("is not run there when the first finished before it could stop, until asked again", async () => {
    const chat = await startedOnFirst();
    await moves(chat);
    await on(FIRST, () => replies(chat.chatId, "stop"));
    running.delete(FIRST);
    await carry(ME, FIRST, chat);
    await look(FIRST, chat);
    await carry(FIRST, SECOND, chat);
    await carry(FIRST, ME, chat);
    await carry(ME, SECOND, chat);
    await look(SECOND, chat);
    await carry(SECOND, ME, chat);

    expect(started).toEqual([FIRST]);
    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      movedFrom: FIRST,
      reason: "finished",
      status: "refused",
    });

    await on(ME, () => askTurnAgain({ chatId: chat.chatId }));
    await carry(ME, SECOND, chat);
    await look(SECOND, chat);
    expect(started).toEqual([FIRST, SECOND]);
  });

  it("goes on from where the person's device relaunched", async () => {
    const chat = await startedOnFirst();
    await moves(chat);
    await records.get(ME)?.dispose();
    records.set(ME, await opened(ME));

    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      status: "switching",
    });
  });
});

/** A turn the first computer began from a message sent there, one step in, as the person's device reads it. */
async function begunOnFirst(): Promise<Sent> {
  const chat = await on(FIRST, async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    const message = await writes(chatId, "Order the shelves.");
    pass(10);
    await replies(chatId, "tool-calls");
    return { ask: "", chatId, message, sessionId };
  });
  running.add(FIRST);
  await carry(FIRST, ME, chat);
  return chat;
}

describe("a turn the first computer began by itself", () => {
  it("runs there until it ends, as the person's device reads it", async () => {
    const chat = await begunOnFirst();
    expect(await standing(chat)).toEqual({
      at: expect.any(Date),
      device: FIRST,
      message: chat.message,
      status: "running",
    });

    await on(FIRST, () => replies(chat.chatId, "stop"));
    await carry(FIRST, ME, chat);

    expect(await standing(chat)).toBeUndefined();
  });

  it.each(["asleep", "closed"] as const)(
    "leaves the chat free to go on here when that computer is %s",
    async (state) => {
      const chat = await begunOnFirst();
      says(FIRST, state);

      expect(await standing(chat)).toBeUndefined();
    },
  );

  it("still runs while a message asked of it waits and it writes on", async () => {
    const chat = await begunOnFirst();
    const message = await on(ME, async () => {
      const id = await writes(chat.chatId, "Only the oak ones.");
      await askTurnElsewhere({
        chatId: chat.chatId,
        device: FIRST,
        message: id,
      });
      return id;
    });
    await on(FIRST, () => replies(chat.chatId, "tool-calls"));
    await carry(FIRST, ME, chat);

    expect(await standing(chat)).toMatchObject({ message, status: "waiting" });
  });

  it("stops from here, this computer running one of its own beside it", async () => {
    const chat = await begunOnFirst();
    await on(ME, async () => {
      await writes(chat.chatId, "Is it ordered yet?");
      await replies(chat.chatId, "tool-calls");
    });
    running.add(ME);

    await on(ME, () => askTurnStopElsewhere(chat.chatId, "person"));
    await carry(ME, FIRST, chat);
    await look(FIRST, chat);

    expect(running).toEqual(new Set([ME]));
  });

  it("stops as that computer wakes, the chat having gone on and finished here", async () => {
    const chat = await begunOnFirst();
    says(FIRST, "asleep");
    const asked = await on(ME, () =>
      askBegunTurnsToStop(chat.chatId, { by: "person" }),
    );
    expect(asked).toHaveLength(1);
    await on(ME, async () => {
      await writes(chat.chatId, "Is it ordered yet?");
      await replies(chat.chatId, "stop");
    });
    pass(5 * 60 * 60 * 1000);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);

    expect(running).toEqual(new Set());
    // Asked once, however often the chat goes on here.
    expect(
      await on(ME, () => askBegunTurnsToStop(chat.chatId, { by: "person" })),
    ).toEqual([]);
  });
});

describe("a first computer that wakes half an hour after its message moved", () => {
  const ASLEEP_MS = 30 * 60 * 1000;

  it("never starts one it had not begun", async () => {
    const chat = await sent();
    await moves(chat);
    await carry(ME, SECOND, chat);
    await look(SECOND, chat);
    pass(ASLEEP_MS);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);
    await look(FIRST, chat);

    expect(started).toEqual([SECOND]);
  });

  it("stops partway, leaving the second's reply the chat's last and unstopped", async () => {
    const chat = await startedOnFirst();
    says(FIRST, "asleep");
    await moves(chat);
    await carry(ME, SECOND, chat);
    await carry(FIRST, SECOND, chat);
    await look(SECOND, chat);
    await on(SECOND, () => replies(chat.chatId, "stop"));
    running.delete(SECOND);
    pass(ASLEEP_MS);

    // A step it was on as it slept, then the stop once it reads it.
    await on(FIRST, () => replies(chat.chatId, "tool-calls"));
    await carry(ME, FIRST, chat);
    await look(FIRST, chat);

    expect(running).toEqual(new Set());
    for (const device of [ME, SECOND]) {
      await carry(FIRST, device, chat);
      await carry(SECOND, device, chat);
      expect(await writersOf(chat, device)).toEqual([
        ME,
        FIRST,
        FIRST,
        FIRST,
        SECOND,
        SECOND,
        SECOND,
      ]);
      const session = await on(device, async () =>
        (await ChatReads.session(chat))._unsafeUnwrap(),
      );
      expect(session.stoppedBy).toBeUndefined();
    }
    expect(await standing(chat)).toBeUndefined();
  });

  it("gives way to a newer ask that no stop came with", async () => {
    const chat = await startedOnFirst();
    await on(ME, () =>
      askTurnElsewhere({
        chatId: chat.chatId,
        device: SECOND,
        message: chat.message,
      }),
    );
    pass(ASLEEP_MS);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);

    expect(running).toEqual(new Set());
  });
});

/**
 * Every order of the files arriving and the computers looking, at random:
 * the second runs the message once, and nothing else is left at work. Seeds
 * are few by default; `SWITCH_SEEDS` runs more.
 */
it("settles on the second computer in any order of arrivals", async () => {
  const seeds = Number(process.env.SWITCH_SEEDS ?? 12);
  for (let seed = 1; seed <= seeds; seed++) {
    const random = createRandom(seed);
    started = [];
    running.clear();
    const chat = await sent();
    if (random.chance(0.7)) {
      await carry(ME, FIRST, chat);
      await look(FIRST, chat);
    }
    if (random.chance(0.5)) {
      await carry(FIRST, ME, chat);
    }
    await moves(chat);
    const steps = [
      () => carry(ME, FIRST, chat),
      () => carry(ME, SECOND, chat),
      () => carry(FIRST, SECOND, chat),
      () => carry(FIRST, ME, chat),
      () => look(FIRST, chat),
      () => look(SECOND, chat),
      () => Promise.resolve(pass(8000)),
    ];
    for (let step = 0; step < 14; step++) {
      await random.pick(steps)();
    }
    for (const step of [...steps, ...steps, ...steps]) {
      await step();
    }

    expect({ running: [...running], seed }).toEqual({
      running: [SECOND],
      seed,
    });
    expect(started.filter((device) => device === SECOND)).toHaveLength(1);
  }
});

describe("a message asked of a second computer after the first stopped partway", () => {
  async function stoppedPartway() {
    const chat = await startedOnFirst();
    await on(ME, () => askTurnStopElsewhere(chat.chatId, "person"));
    await carry(ME, FIRST, chat);
    await look(FIRST, chat);
    await carry(FIRST, ME, chat);
    await carry(FIRST, SECOND, chat);
    await on(ME, () =>
      askTurnElsewhere({
        chatId: chat.chatId,
        device: SECOND,
        message: chat.message,
      }),
    );
    return chat;
  }

  it("says it waits for that computer, though the first left part of a reply", async () => {
    const chat = await stoppedPartway();

    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      status: "waiting",
    });
  });

  it("says that computer refused it", async () => {
    const chat = await stoppedPartway();
    await carry(ME, SECOND, chat);
    await look(SECOND, chat, { model: false });
    await carry(SECOND, ME, chat);

    expect(await standing(chat)).toMatchObject({
      device: SECOND,
      reason: "no-model",
      status: "refused",
    });
  });
});

it("runs on the person's own computer when asked again, once it has the model it refused for", async () => {
  const chat = await startedOnFirst();
  await moves(chat, ME);
  await carry(ME, FIRST, chat);
  await look(FIRST, chat);
  await carry(FIRST, ME, chat);
  await look(ME, chat, { model: false });
  expect(await standing(chat)).toMatchObject({
    device: ME,
    reason: "no-model",
    status: "refused",
  });

  expect(await on(ME, () => askTurnAgain({ chatId: chat.chatId }))).toBe(true);
  await look(ME, chat);

  expect(started).toEqual([FIRST, ME]);
  expect(await standing(chat)).toBeUndefined();
});

describe("a stop the first computer reads late", () => {
  it("leaves a later turn of its own running", async () => {
    const chat = await startedOnFirst();
    await on(ME, () => askTurnStopElsewhere(chat.chatId, "person"));
    await on(FIRST, async () => {
      await replies(chat.chatId, "stop");
      await writes(chat.chatId, "And the receipts.");
      await replies(chat.chatId, "tool-calls");
    });
    pass(GIVE_UP_MS);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);

    expect(running).toEqual(new Set([FIRST]));
  });

  it.each([
    ["past the time it takes asks", TAKE_MS],
    ["past the time an ask is given up on", GIVE_UP_MS],
    ["hours later", 5 * 60 * 60 * 1000],
  ])("ends its turn %s", async (_, late) => {
    const chat = await startedOnFirst();
    await on(ME, () => askTurnStopElsewhere(chat.chatId, "person"));
    pass(late);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);

    expect(running).toEqual(new Set());
    await carry(FIRST, ME, chat);
    expect(await standing(chat)).toBeUndefined();
  });

  it("keeps a turn it took and never began from beginning", async () => {
    const chat = await sent();
    await carry(ME, FIRST, chat);
    // Taken, and the app quit before the turn began.
    await on(FIRST, async () => {
      const taken = await ChatWrites.deviceAnswer(chat.chatId, chat.sessionId, {
        ask: chat.ask,
        result: "taken",
      });
      if (taken.isErr()) throw taken.error;
    });
    await carry(FIRST, ME, chat);
    await on(ME, () => askTurnStopElsewhere(chat.chatId, "person"));
    pass(GIVE_UP_MS);

    await carry(ME, FIRST, chat);
    await look(FIRST, chat);
    await look(FIRST, chat);

    expect(started).toEqual([]);
    await carry(FIRST, ME, chat);
    expect(await standing(chat)).toBeUndefined();
  });
});
