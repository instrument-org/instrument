import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { ChatWrites } from "../chat-writes";
import { forgetChatFolders, sessionOfChat } from "../record-folders";
import { ChatRecords, installChatRecords } from "../records/chat-records";
import { type DeviceId } from "../records/device-id";
import { DEVICE_A, DEVICE_B, DEVICE_C } from "../records/test-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  type AskActions,
  answerAsksHere,
  GIVE_UP_MS,
  TAKE_MS,
} from "./tasks-elsewhere";
import {
  askTurnElsewhere,
  askTurnStopElsewhere,
  turnElsewhere,
} from "./turns-elsewhere";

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
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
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
  await fs.mkdir(target, { recursive: true });
  for (const name of await fs.readdir(source)) {
    if (name.includes(from)) {
      await fs.copyFile(path.join(source, name), path.join(target, name));
    }
  }
  await records.get(to)?.catchUp(chatId);
}

/** A message the person writes on the device at hand. */
async function writes(chatId: ChatId, text: string) {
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
  await on(device, () => answerAsksHere(chatId, actionsOn(device, { model })));
}

/** The first computer takes the message and starts on it, and the person's device hears. */
async function startedOnFirst() {
  const chat = await sent();
  await carry(ME, FIRST, chat);
  await look(FIRST, chat);
  await carry(FIRST, ME, chat);
  return chat;
}

const standing = ({ chatId }: Sent) => on(ME, () => turnElsewhere(chatId));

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
