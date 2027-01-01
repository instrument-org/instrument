import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { deviceAskOfTaskAsk } from "../../schemas/task-ask";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { usePlaces } from "../../test/helpers/use-places";
import { ChatReads } from "../chat-reads";
import { setChatModel } from "../chat-settings";
import { ChatWrites } from "../chat-writes";
import { forgetChatFolders } from "../record-folders";
import { type DeviceId } from "../records/device-id";
import { chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { workspacePlaces } from "../workspace-places";
import { askActionsFor } from "./ask-actions";
import {
  newsOfAsks,
  unwatchAsks,
  watchAsksLeftOpen,
  watchedAsks,
} from "./tasks-elsewhere";
import { startChatWake } from "./wake";
import {
  chatById,
  chatIsWorking,
  lookAtTasksOut,
  startChatSettle,
} from "./chats";

/** How the computer the tasks are asked of says it stands. */
const other = vi.hoisted(() => ({
  /** `DEVICE_B` where a test names no other. */
  device: undefined as DeviceId | undefined,
  launchedAt: new Date(0),
  state: "awake" as "asleep" | "awake" | "closed",
}));

/** What hears another device's files arriving, which `startChatWake` sets. */
const arrivals = vi.hoisted(() => ({
  hear: (_chatId: ChatId): void => undefined,
}));

vi.mock(import("../records/take-arrivals"), async (importOriginal) => ({
  ...(await importOriginal()),
  onChatArrival: (listener) => {
    arrivals.hear = listener;
    return () => undefined;
  },
}));

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  // The wake hands the model on without reading it.
  fetchModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));

vi.mock(import("../computers"), async (importOriginal) => ({
  ...(await importOriginal()),
  otherDeviceUsesWorkspace: () => Promise.resolve(true),
  listComputers: () =>
    Promise.resolve([
      {
        device: other.device ?? DEVICE_B,
        here: false,
        launchedAt: other.launchedAt,
        name: "Other",
        installs: [],
        platform: "darwin",
        runsSchedules: true,
        state:
          other.state === "awake"
            ? { kind: other.state }
            : { kind: other.state, since: new Date() },
        stopsTurns: true,
        takesTasks: true,
        takesTurns: true,
      },
    ]),
}));

/**
 * The chats a message was sent to, which starts a turn, and whether each had
 * settled by then. No turn runs in this workspace, so each settles after.
 */
const turnsStarted: { chatId: ChatId; settled: boolean }[] = [];
const workspace = recordingWorkspace({
  onCall: (call) => {
    if (call.type === "addMessage") {
      turnsStarted.push({
        chatId: call.value.id,
        settled: settled.includes(call.value.id),
      });
    }
  },
});
const settled: ChatId[] = [];
let rootDir: string;

beforeAll(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "tasks-out-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  startChatSettle(workspace);
  publisher.subscribe("chat.settled", ({ id }) => {
    settled.push(id);
  });
});

beforeEach(() => {
  other.device = undefined;
  other.launchedAt = new Date(0);
  other.state = "awake";
});

afterAll(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

/** A chat that asked the other computer to run a task, its own turn over. */
async function chatWithTaskOut() {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await writtenIn(chatId);
  const forkedAt = (
    await ChatReads.messageIds({ chatId, sessionId })
  )._unsafeUnwrap()[0]!;
  const task = StoreId.newSessionId();
  const asked = {
    ask: `ask-${task}`,
    at: new Date(),
    brief: "Read the report.",
    device: other.device ?? DEVICE_B,
    forkedAt,
    from: workspacePlaces().deviceId,
    handle: "t1",
    id: task,
    status: "pending" as const,
    title: "Read the report",
  };
  (
    await ChatWrites.deviceAsk(chatId, sessionId, deviceAskOfTaskAsk(asked))
  )._unsafeUnwrap();
  const withdraw = async () => {
    (
      await ChatWrites.deviceAsk(
        chatId,
        sessionId,
        deviceAskOfTaskAsk({ ...asked, withdrawn: true }),
      )
    )._unsafeUnwrap();
  };
  return { ask: asked.ask, chatId, sessionId, task, withdraw };
}

async function begins(chatId: ChatId, task: StoreId.Session) {
  await chatTaskFor(chatId, { sessionId: task });
  (
    await ChatWrites.turnBegan(chatId, task, { after: StoreId.newMessageId() })
  )._unsafeUnwrap();
}

async function row(chatId: ChatId) {
  const chat = await chatById(workspace, chatId);
  return { status: chat?.status, working: chat?.working };
}

/** Waits for a chat with no task to settle, by when one checked before it would have. */
async function checked() {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await writtenIn(chatId);
  publisher.publish("session.done", { id: chatId, sessionId });
  await vi.waitFor(() => {
    expect(settled).toContain(chatId);
  });
}

it("works, unsettled, until the computer running its task goes to sleep", async () => {
  const { chatId, sessionId } = await chatWithTaskOut();

  publisher.publish("session.done", { id: chatId, sessionId });
  await checked();
  await lookAtTasksOut(workspace, chatId);
  await checked();
  expect(settled).not.toContain(chatId);
  // Nothing of it runs here, so closing the window has nothing to stop.
  expect(await row(chatId)).toEqual({ status: "working", working: false });

  other.state = "asleep";
  await lookAtTasksOut(workspace, chatId);
  await vi.waitFor(() => {
    expect(settled.filter((id) => id === chatId)).toHaveLength(1);
  });
  expect(await row(chatId)).toEqual({ status: "idle", working: false });
});

it.each(["finished", "card"] as const)(
  "works until its task's turn ends: %s",
  async (how) => {
    const { chatId, task } = await chatWithTaskOut();
    await begins(chatId, task);
    expect(await chatIsWorking(workspace, chatId)).toBe(true);

    (await ChatWrites.turnEnded(chatId, task, how))._unsafeUnwrap();
    expect(await chatIsWorking(workspace, chatId)).toBe(false);
  },
);

it("rests once the other computer's app has launched again since its task was heard of", async () => {
  const { chatId, task } = await chatWithTaskOut();
  await begins(chatId, task);
  expect(await chatIsWorking(workspace, chatId)).toBe(true);

  other.launchedAt = new Date(Date.now() + 60_000);
  expect(await chatIsWorking(workspace, chatId)).toBe(false);
});

it("rests once a task that never started is withdrawn", async () => {
  const { chatId, withdraw } = await chatWithTaskOut();
  expect(await chatIsWorking(workspace, chatId)).toBe(true);

  await withdraw();
  expect(await chatIsWorking(workspace, chatId)).toBe(false);
});

it("stays at work from its task's end until the wake that end brings starts a turn", async () => {
  const services = createMockServices({
    browser: createStubBrowserConfig(),
    models: NO_MODELS,
    tabHost: {},
    workspace,
  });
  startChatWake(services, { askActions: askActionsFor(services) });
  const { chatId, sessionId, task } = await chatWithTaskOut();
  (
    await setChatModel(
      NO_MODELS,
      chatId,
      AIGatewayModelURI.Schema.parse(
        "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
      ),
    )
  )._unsafeUnwrap();
  await begins(chatId, task);
  await watchAsksLeftOpen();
  publisher.publish("session.done", { id: chatId, sessionId });
  await checked();

  (await ChatWrites.turnEnded(chatId, task, "finished"))._unsafeUnwrap();
  arrivals.hear(chatId);
  expect(await chatIsWorking(workspace, chatId)).toBe(true);
  await vi.waitFor(() => {
    expect(turnsStarted).toEqual([{ chatId, settled: false }]);
  }, 10_000);
});

// The clock is what sees the other computer go to sleep, so a chat it stops
// checking while a task holds it at work would stay at work for good.
it("is checked by the clock while a task taken after it was withdrawn runs, a launch later too", async () => {
  // An answer counts only from the device asked, which is the one these
  // records write as.
  other.device = chatRecords().device;
  const { ask, chatId, sessionId, withdraw } = await chatWithTaskOut();
  await withdraw();
  await newsOfAsks(chatId);
  expect(watchedAsks()).not.toContain(chatId);

  (
    await ChatWrites.deviceAnswer(chatId, sessionId, { ask, result: "taken" })
  )._unsafeUnwrap();
  await newsOfAsks(chatId);
  expect(await chatIsWorking(workspace, chatId)).toBe(true);
  expect(watchedAsks()).toContain(chatId);

  // A launch begins with none watched.
  unwatchAsks(chatId);
  await watchAsksLeftOpen();
  expect(watchedAsks()).toContain(chatId);
});
