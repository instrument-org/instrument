import { generateText } from "ai";
import { ok } from "neverthrow";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { writtenIn } from "../../test/helpers/chat-task";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { ChatWrites } from "../chat-writes";
import { CHAT_LIST_FILE_NAME } from "../local-records/device-files";
import { runningDevicesFolder } from "../local-records/held-copies";
import { sessionOfChat } from "../record-folders";
import { DEVICE_FILE_NAME } from "../records/device-file";
import {
  loadSuggestNextMessage,
  setSuggestsNextMessage,
} from "../settings/suggest-next-message";
import { closeHeldStores } from "../synced-store/held-stores";
import { usePlaces } from "../../test/helpers/use-places";
import { workspacePlaces } from "../workspace-places";
import { writesSettled } from "../writes-under-way";
import { startChatListFile } from "./chat-list-file";
import {
  chatNextMessages,
  type NextMessages,
  nextMessagesOfRow,
  startNextMessageSuggestions,
  watchNextMessage,
} from "./next-message";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";

// The one call to a model, answered here; what goes into its request is not
// what these tests read.
vi.mock(import("ai"), async (importOriginal) => ({
  ...(await importOriginal()),
  generateText: vi.fn() as never,
}));
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchAISDKModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));
vi.mock(import("../prepare-model-messages"), async (importOriginal) => ({
  ...(await importOriginal()),
  prepareModelMessages: () => Promise.resolve(ok([])) as never,
}));
vi.mock(import("../turn-request"), () => ({
  turnRequest: () => Promise.resolve({ tools: {} } as never),
}));
vi.mock(import("../../agents/instrument"), () => ({
  instrumentAgent: { getTools: () => Promise.resolve([]) } as never,
}));
// No turn runs in these tests, so nothing of a chat's is at work.
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatActivity: () => Promise.resolve({ running: [] }),
}));

const services = createMockServices({
  models: NO_MODELS,
  workspace: recordingWorkspace(),
});
let root: string;
let stop: AbortController;
let stopSetting: () => void;
/** Wakes a wait on the file's next write. */
let wrote: (() => void) | undefined;

beforeAll(() => {
  startNextMessageSuggestions(services);
});

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "next-message-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  const setting = await loadSuggestNextMessage(path.join(root, "machine"));
  stopSetting = () => {
    setting.stop();
  };
  await setSuggestsNextMessage(true);
  stop = new AbortController();
  vi.mocked(generateText).mockResolvedValue({
    text: "> Yes, save it\n> Compare them",
  } as never);
});

afterEach(async () => {
  stop.abort();
  stopSetting();
  await writesSettled();
  await closeHeldStores();
  fs.rmSync(root, { force: true, recursive: true });
});

const file = () =>
  path.join(
    runningDevicesFolder().devicesDir,
    workspacePlaces().deviceId,
    CHAT_LIST_FILE_NAME,
  );

/** What the file's one row suggests; none before the file is written. */
function suggested(): NextMessages | undefined {
  if (!fs.existsSync(file())) {
    return undefined;
  }
  const { chats } = JSON.parse(fs.readFileSync(file(), "utf8")) as {
    chats: { nextMessages?: NextMessages }[];
  };
  return chats[0]?.nextMessages;
}

/** Answers once a write of the file leaves `done` true. */
async function untilWritten(done: () => boolean) {
  while (!done()) {
    await new Promise<void>((resolve) => {
      wrote = resolve;
    });
  }
}

/** Follows the list as a workspace with a phone does, writing only when told to at once. */
async function followed() {
  startChatListFile(services, {
    onWrite: () => wrote?.(),
    signal: stop.signal,
    turnEndWriteMs: 10,
    whenPhone: () => Promise.resolve(true),
    writeAfterMs: 60_000,
  });
  await untilWritten(() => fs.existsSync(file()));
}

/** A finished reply, after the person's message; answers with its id. */
async function agentSays(
  chatId: ChatId,
  sessionId: StoreId.Session,
  text: string,
) {
  const createdAt = new Date();
  const id = StoreId.newMessageId();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id,
      metadata: {
        aiGatewayModel: createMockAIGatewayModel(),
        createdAt,
        finishedAt: createdAt,
        finishReason: "stop",
        modelId: "mock-model-id",
        providerId: "openai-compatible",
        sessionId,
      },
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
      role: "assistant",
    },
    chatId,
  );
  if (saved.isErr()) {
    throw saved.error;
  }
  return id;
}

/** A chat with a reply it has settled on, which a window shows unless told not to. */
async function settledChat({ inWindow = true, says = "Here are two." } = {}) {
  const chatId = await chatFor(StoreId.newSessionId());
  await writtenIn(chatId);
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    throw new Error("The chat has no session");
  }
  const reply = await agentSays(chatId, sessionId, says);
  if (inWindow) {
    stop.signal.addEventListener("abort", watchNextMessage(chatId));
  }
  return {
    chatId,
    reply,
    sessionId,
    settles: () => {
      publisher.publish("chat.settled", { id: chatId, sessionId });
    },
  };
}

type Settled = Awaited<ReturnType<typeof settledChat>>;

it("writes the suggestions into the chat's row as they land, naming the reply", async () => {
  const { reply, settles } = await settledChat();
  await followed();
  expect(suggested()).toBeUndefined();

  settles();
  await untilWritten(() => suggested() !== undefined);

  expect(suggested()).toEqual({
    after: reply,
    messages: ["Yes, save it", "Compare them"],
  });
});

it("suggests for a chat no window shows once a phone uses the workspace", async () => {
  const { reply, settles } = await settledChat({ inWindow: false });
  const phone = path.join(runningDevicesFolder().devicesDir, "dev_P40NE111");
  fs.mkdirSync(phone, { recursive: true });
  fs.writeFileSync(
    path.join(phone, DEVICE_FILE_NAME),
    JSON.stringify({ name: "A phone", platform: "ios" }),
  );
  await followed();

  settles();
  await untilWritten(() => suggested() !== undefined);

  expect(suggested()?.after).toBe(reply);
});

it("asks nothing for a chat neither a window nor a phone shows", async () => {
  const { settles } = await settledChat({ inWindow: false });
  const said = vi.spyOn(console, "info").mockReturnValue();
  vi.mocked(generateText).mockClear();

  settles();
  await vi.waitFor(() => {
    expect(said).toHaveBeenCalledWith(
      expect.stringContaining("shows no suggestions: no window"),
    );
  });

  expect(generateText).not.toHaveBeenCalled();
  said.mockRestore();
});

it("asks nothing while the reply's prompt card waits for its Send", async () => {
  const { settles } = await settledChat({
    says: "Here it is.\n\n```message\n---\nmessage: prompt\n---\nPlan the garden.\n```",
  });
  const said = vi.spyOn(console, "info").mockReturnValue();
  vi.mocked(generateText).mockClear();

  settles();
  await vi.waitFor(() => {
    expect(said).toHaveBeenCalledWith(
      expect.stringContaining("shows no suggestions: a prompt card"),
    );
  });

  expect(generateText).not.toHaveBeenCalled();
  said.mockRestore();
});

it("takes them out once the person writes again", async () => {
  const { chatId, sessionId, settles } = await settledChat();
  await followed();
  settles();
  await untilWritten(() => suggested() !== undefined);

  await writtenIn(chatId);
  // A turn's end brings the write, again until the list has read the message.
  await vi.waitFor(() => {
    publisher.publish("session.done", { id: chatId, sessionId });
    expect(suggested()).toBeUndefined();
  });
});

// Nothing of the chat's works here meanwhile, as when another computer runs
// the turn and its records arrive.
it.each([
  {
    name: "a message from the person",
    write: ({ chatId }: Settled) => writtenIn(chatId),
  },
  {
    name: "another reply",
    write: ({ chatId, sessionId }: Settled) =>
      agentSays(chatId, sessionId, "The other computer's."),
  },
])("gives a window none after $name", async ({ write }) => {
  const chat = await settledChat();
  await followed();
  chat.settles();
  await untilWritten(() => suggested() !== undefined);
  const { workspace } = services;
  expect(await chatNextMessages(workspace, chat.chatId)).toHaveLength(2);

  await write(chat);
  expect(await chatNextMessages(workspace, chat.chatId)).toEqual([]);
});

it("gives a chat at work none", async () => {
  const { chatId, reply, settles } = await settledChat();
  await followed();
  settles();
  await untilWritten(() => suggested() !== undefined);

  const row = { id: chatId, lastUserMessageAt: 0 };
  expect(nextMessagesOfRow({ ...row, working: false })?.after).toBe(reply);
  expect(nextMessagesOfRow({ ...row, working: true })).toBeUndefined();
});

it("takes them out when the person turns suggestions off", async () => {
  const { settles } = await settledChat();
  await followed();
  settles();
  await untilWritten(() => suggested() !== undefined);

  await setSuggestsNextMessage(false);

  await untilWritten(() => suggested() === undefined);
  expect(suggested()).toBeUndefined();
});

it("takes out what an earlier launch suggested, on the first write", async () => {
  const { chatId, reply } = await settledChat();
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(
    file(),
    JSON.stringify({
      chats: [{ id: chatId, nextMessages: { after: reply, messages: ["Go"] } }],
      format: 1,
    }),
  );
  expect(suggested()).toBeDefined();

  startChatListFile(services, {
    onWrite: () => wrote?.(),
    signal: stop.signal,
    whenPhone: () => Promise.resolve(true),
  });

  await untilWritten(() => suggested() === undefined);
  expect(suggested()).toBeUndefined();
});
