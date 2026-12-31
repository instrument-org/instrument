import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { stripMarkdown } from "@instrument-org/shared/strip-markdown";
import { createSystemMessage } from "../../agents/shared";
import { publisher } from "../../rpc/publisher";
import {
  AbsolutePathSchema,
  RelativePathSchema,
  WorkspaceDirSchema,
} from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { chatTaskFor } from "../../test/helpers/chat-task";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { closeHeldStores } from "../synced-store/held-stores";
import { seedApp } from "../../test/helpers/seed-app";
import {
  ChatRecords,
  chatRecords,
  installChatRecords,
  writingChatRecords,
} from "../records/chat-records";
import { type Workspace } from "../workspace";
import {
  recordAsk,
  recordQuestion,
  recordSignIn,
  releaseQuestions,
} from "./asks";
import { openAsks } from "./open-asks";
import { refreshSignIn } from "./drive-asks";
import { SessionMessagePart } from "../../schemas/session/message-part";
import { recordChanged, recordRemoved } from "../record-changes";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { recordVisitedHosts } from "../browser-state";
import { chatDir, forgetChat, sessionOfChat } from "../record-folders";
import { chatGone } from "../chat-gone";
import {
  startRecordArrivals,
  stopRecordArrivals,
} from "../records/take-arrivals";
import { ensureChat, listChatIds } from "./chat-records";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { workspacePlaces } from "../workspace-places";
import { type ChatActivity } from "./activity";
import { appUseInChats } from "./app-use";
import {
  chatDigest,
  archiveChat,
  type Chat,
  listChats,
  markChatRead,
  markChatStopped,
  markChatUnread,
  startChatSettle,
  startChatUnreadOnSettle,
  renameChat,
  setChatStarred,
  setChatProject,
  settleChatTitle,
  unarchiveChat,
} from "./chats";
import { updateSessionTitle } from "../update-session-title";
import { liveChatRows, refreshChatRow } from "./live-chat-list";
import {
  type ChatListEvent,
  foldChatList,
  type HeldChatList,
} from "./chat-list-events";
import { CHAT_LIST_FILE_NAME } from "../local-records/device-files";
import { runningDevicesFolder } from "../local-records/held-copies";
import { startChatListFile } from "./chat-list-file";
import { bumpChatGeneration } from "../chat-generation";
import { closeWorkspaceDb } from "../workspace-db";
import { findMessages } from "../workspace-index";
import { createProject } from "./projects";
import { stuckFile } from "../../test/helpers/stuck-file";
import { CopierClient } from "../local-records/copier-client";
import { spawnCopier } from "../local-records/copier-process";
import { localRecordsLayout } from "../local-records/local-layout";
import {
  blobName,
  blobPath,
  readBlobPromptly,
  writeBlob,
} from "../records/blobs";
import { workspaceLayout } from "../workspace-layout";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { deletingServices } from "../../test/helpers/stopping-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";
import { PERSON_NOT_READ } from "../../test/helpers/person-allows";

const running = vi.hoisted(() => {
  const value: ChatActivity["running"] = [];
  return { value };
});
/** What happens as a chat's row is read, once its messages have been. */
const whileRead = vi.hoisted((): { value?: (chatId: ChatId) => void } => ({}));
const alive = vi.hoisted(() => ({ value: new Set<string>() }));
const pendingWakes = vi.hoisted(() => ({ value: new Set<string>() }));

vi.mock(import("@instrument-org/shared/strip-markdown"), { spy: true });
vi.mock(import("./wake-queue"), async (importOriginal) => ({
  ...(await importOriginal()),
  hasWakeOnItsWay: (chatId: string) => pendingWakes.value.has(chatId),
}));

// What the machine would say: which tasks are at work, and which sessions
// have a live agent. Neither exists in a test, so both are dials.
vi.mock(import("./activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatActivity: async (_workspace: unknown, chatId: ChatId) => {
    whileRead.value?.(chatId);
    return Promise.resolve({
      running: running.value.filter(
        (task) => task.chat === sessionOfChat(chatId),
      ),
    });
  },
}));
const workspace = recordingWorkspace({
  state: {
    sessionRefsByChatId: {
      get: () =>
        [...alive.value].map((sessionId) => ({
          getSnapshot: () => ({
            context: { sessionId, whenDone: [] },
            tags: new Set(["agent.alive"]),
          }),
        })),
    },
  },
});

// Task state and sessions are real files under the mock workspace, so a task
// id reused across runs would read the last run's chats.
let counter = 0;
/** Every root a case made, removed after it. */
const roots: string[] = [];
/**
 * A workspace of its own: chats, projects and the window's state all live
 * under the root, so each test gets one.
 */
const freshChat = async () => {
  const { chatId } = createMockChatConfig(
    ChatIdSchema.parse(`chats-${Date.now()}-${(counter += 1)}`),
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chats-root-"));
  roots.push(root);
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, ".machine")),
  });
  return chatId;
};

/** A task started in a chat: a session of that chat's. */
async function fileTask(sessionId: StoreId.Session, title = "Grocery list") {
  return chatTaskFor(await chatFor(sessionId), { title });
}

beforeAll(() => {
  startChatSettle(workspace);
  startChatUnreadOnSettle();
});

beforeEach(() => {
  running.value = [];
  alive.value = new Set();
  pendingWakes.value = new Set();
});

afterEach(async () => {
  await closeHeldStores();
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

const at = (minute: number) => new Date(Date.UTC(2026, 8, 16, 12, minute));

/** A reply that asked the user with `choose`, and the question it left open. */
async function agentAsks(
  _chatId: ChatId,
  sessionId: StoreId.Session,
  question = "Which one?",
  { held = false }: { held?: boolean } = {},
) {
  const messageId = StoreId.newMessageId();
  const part = {
    input: {
      questions: [
        {
          choices: [{ label: "Yes" }, { label: "No" }],
          header: "Pick",
          question,
        },
      ],
    },
    metadata: {
      ...partMetadata({ messageId, sessionId }),
      createdAt: at(5),
      endedAt: at(5),
    },
    output: { asked: true as const },
    state: "output-available" as const,
    toolCallId: "call_choose",
    type: "tool-choose" as const,
  };
  const message: SessionMessage.AssistantWithParts = {
    id: messageId,
    metadata: {
      createdAt: at(5),
      finishedAt: at(5),
      finishReason: "stop",
      modelId: "glm-5.3-flash",
      providerId: "openai-compatible",
      sessionId,
    },
    parts: [part],
    role: "assistant",
  };
  const chatId = await chatFor(sessionId);
  const saved = await ChatWrites.saveMessageWithParts(message, chatId);
  expect(saved.isOk()).toBe(true);
  // What the call's own run records.
  await recordQuestion(
    {
      chatId,
      messageId,
      partId: part.metadata.id,
      sessionId,
      signal: undefined,
    },
    part.input.questions,
    { held },
  );
}

/** A finished reply, with words and whatever tool calls it made. */
async function agentSays(
  _chatId: ChatId,
  sessionId: StoreId.Session,
  text: string,
  {
    apps = [],
    commands = [],
    error,
    failed = false,
    failedApps = [],
    hosts = [],
    finished = true,
    finishedMinute,
    handOffs,
    inChat,
    minute = 0,
    model,
    providerConfigId,
  }: {
    /** The apps a shell call of the step reached, as its facts record them. */
    apps?: string[];
    /** The apps whose every call in the step failed. */
    failedApps?: string[];
    /** The sites the step's browser reached. */
    hosts?: string[];
    commands?: string[];
    /** The error the step ended in, when it ended in one. */
    error?: SessionMessage.Assistant["metadata"]["error"];
    /** Whether the step ended in an error rather than its stop. */
    failed?: boolean;
    finished?: boolean;
    /** When the step finished, when later than it began. */
    finishedMinute?: number;
    /** The tasks its commands started. */
    handOffs?: StoreId.Session[];
    /** The chat's own session, for a reply of one of its tasks. */
    inChat?: StoreId.Session;
    minute?: number;
    /** The model the step ran on, where a test tells two apart. */
    model?: Parameters<typeof createMockAIGatewayModel>[0];
    /** The connection the step ran on. */
    providerConfigId?: string;
  } = {},
) {
  const messageId = StoreId.newMessageId();
  const ids = { messageId, sessionId };
  const message: SessionMessage.AssistantWithParts = {
    id: messageId,
    metadata: {
      createdAt: at(minute),
      ...(providerConfigId && {
        aiGatewayModel: createMockAIGatewayModel({
          provider: "chatgpt-account",
          providerConfigId,
          ...model,
        }),
      }),
      ...(error && { error }),
      finishReason: failed || error ? "error" : "stop",
      ...(finished ? { finishedAt: at(finishedMinute ?? minute) } : {}),
      modelId: "glm-5.3-flash",
      providerId: "openai-compatible",
      sessionId,
    },
    parts: [
      ...commands.map((command) => ({
        input: { command, explanation: "Running a command", yieldMs: 1000 },
        metadata: { ...partMetadata(ids), endedAt: new Date() },
        output: {
          command,
          commands: [command],
          durationMs: 0,
          exitCode: 0,
          ...(handOffs && {
            handOffs: handOffs.map((id) => ({
              kind: "created" as const,
              sessionId: id,
            })),
          }),
          omittedBytes: 0,
          output: "",
        },
        state: "output-available" as const,
        toolCallId: `call_${StoreId.newPartId()}`,
        type: "tool-bash" as const,
      })),
      ...(apps.length + failedApps.length + hosts.length > 0
        ? [
            {
              data: {
                apps: [...apps, ...failedApps].map((app) => ({
                  app,
                  calls: 1,
                  failed: failedApps.includes(app) ? 1 : 0,
                  ms: 10,
                  tool: "search",
                })),
                counts: [],
                files: [],
                hosts,
                settled: true,
                step: StoreId.newPartId(),
              },
              metadata: partMetadata(ids),
              type: "data-stepFacts" as const,
            },
          ]
        : []),
      ...(text
        ? [{ metadata: partMetadata(ids), text, type: "text" as const }]
        : []),
    ],
    role: "assistant",
  };
  const saved = await ChatWrites.saveMessageWithParts(
    message,
    await chatFor(inChat ?? sessionId),
  );
  expect(saved.isOk()).toBe(true);
  return messageId;
}

/** Pages the session reached, recorded as `window show` and the browser record them. */
async function visited(sessionId: StoreId.Session, ...urls: string[]) {
  const chatId = await chatFor(sessionId);
  const recorded = await recordVisitedHosts({ chatId, sessionId, urls });
  expect(recorded.isOk()).toBe(true);
}

/** A note the app writes as a user message, which the user never typed. */
async function noteSays(
  sessionId: StoreId.Session,
  minute: number,
  ...parts: ((
    metadata: ReturnType<typeof partMetadata>,
  ) => SessionMessage.UserWithParts["parts"][number])[]
) {
  const messageId = StoreId.newMessageId();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: { createdAt: at(minute), sessionId },
      parts: parts.map((part) => part(partMetadata({ messageId, sessionId }))),
      role: "user",
    },
    await chatFor(sessionId),
  );
  expect(saved.isOk()).toBe(true);
}

function partMetadata(ids: {
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}) {
  return { createdAt: new Date(), id: StoreId.newPartId(), ...ids };
}

/** A chat: a chat's folder and its one session. */
async function session(_chatId: ChatId, title: string, minute = 0) {
  const id = StoreId.newSessionId();
  const chatId = await chatFor(id, undefined, { createdAt: at(minute) });
  await ChatWrites.startSession(chatId, { createdAt: at(minute), id });
  await ChatWrites.setting(chatId, id, {
    field: "title",
    value: { auto: true, text: title },
  });
  return id;
}

async function userSays(
  _chatId: ChatId,
  sessionId: StoreId.Session,
  text: string,
  minute = 0,
  sent: {
    attachments?: string[];
    viewing?: SessionMessageDataPart.ViewContextDataPart;
  } = {},
) {
  const messageId = StoreId.newMessageId();
  const parts: SessionMessage.UserWithParts["parts"] = [
    { metadata: partMetadata({ messageId, sessionId }), text, type: "text" },
  ];
  if (sent.viewing) {
    parts.push({
      data: sent.viewing,
      metadata: partMetadata({ messageId, sessionId }),
      type: "data-viewContext",
    });
  }
  if (sent.attachments) {
    parts.push({
      data: {
        files: sent.attachments.map((filePath) => ({
          filename: path.basename(filePath),
          filePath: RelativePathSchema.parse(filePath),
          mimeType: "application/octet-stream",
          modifiedAt: 0,
          size: 1,
        })),
      },
      metadata: partMetadata({ messageId, sessionId }),
      type: "data-attachments",
    });
  }
  const message: SessionMessage.UserWithParts = {
    id: messageId,
    metadata: { createdAt: at(minute), sessionId },
    parts,
    role: "user",
  };
  const saved = await ChatWrites.saveMessageWithParts(
    message,
    await chatFor(sessionId),
  );
  expect(saved.isOk()).toBe(true);
  return messageId;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A usage-limit refusal, with the body it came with. */
const spent = (responseBody?: object) =>
  ({
    classification: "usage-limit",
    kind: "api-call",
    message: "Usage limit reached.",
    name: "AI_APICallError",
    ...(responseBody && { responseBody: JSON.stringify(responseBody) }),
    statusCode: 429,
    url: "http://127.0.0.1/ai-gateway/providers/x/responses",
  }) satisfies SessionMessage.Assistant["metadata"]["error"];

describe("listChats", () => {
  it("reads no chat's sessions again once its row is digested", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make a list", 1);
    await listChats(workspace);
    const sessions = vi.spyOn(ChatReads, "sessions");

    await listChats(workspace);

    expect(sessions).not.toHaveBeenCalled();
  });

  it("leaves out a chat deleted while it is read, and lists the rest", async () => {
    const chatId = await freshChat();
    const kept = await session(chatId, "Pens");
    await userSays(chatId, kept, "count the pens", 1);
    const going = await session(chatId, "Pencils");
    await userSays(chatId, going, "count the pencils", 2);
    const goingChat = await chatFor(going);
    whileRead.value = (id) => {
      if (id === goingChat) {
        fs.rmSync(chatDir(goingChat), { recursive: true });
        forgetChat(goingChat);
        chatDir(goingChat);
      }
    };
    onTestFinished(() => {
      delete whileRead.value;
    });

    const asks = (await listChats(workspace)).map((chat) => chat.firstAsk);
    expect(asks).toContain("count the pens");
    expect(asks).not.toContain("count the pencils");
  });

  it("keeps the user's timestamp through replies and harness notifications", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(0).getTime(),
    );
    await userSays(chatId, sessionId, "make a list", 1);
    await agentSays(chatId, sessionId, "Checking the pantry", { minute: 2 });
    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(1).getTime(),
    );

    const messageId = StoreId.newMessageId();
    const saved = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        role: "user",
        metadata: { createdAt: at(3), sessionId },
        parts: [
          {
            type: "data-taskEvent",
            data: {
              events: [
                {
                  sessionId: StoreId.newSessionId(),
                  status: "done",
                  title: "Check the pantry",
                },
              ],
            },
            metadata: partMetadata({ messageId, sessionId }),
          },
        ],
      },
      await chatFor(sessionId),
    );
    expect(saved.isOk()).toBe(true);
    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(1).getTime(),
    );

    await userSays(chatId, sessionId, "", 4, { attachments: ["pantry.txt"] });
    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(4).getTime(),
    );
    await userSays(chatId, sessionId, "include milk", 5);
    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(5).getTime(),
    );

    const asksId = StoreId.newMessageId();
    const asked = await ChatWrites.saveMessageWithParts(
      {
        id: asksId,
        role: "user",
        metadata: { createdAt: at(6), sessionId },
        parts: [
          {
            type: "data-asks",
            data: {
              asks: [
                {
                  file: { name: "list.md", path: "list.md" },
                  instruction: "add eggs",
                  target: "line 3",
                },
              ],
            },
            metadata: partMetadata({ messageId: asksId, sessionId }),
          },
        ],
      },
      await chatFor(sessionId),
    );
    expect(asked.isOk()).toBe(true);
    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(6).getTime(),
    );
  });

  it("counts each typed message and one reply per answer, however many steps it took", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make a list", 1);
    await agentSays(chatId, sessionId, "Checking the pantry", { minute: 2 });
    await agentSays(chatId, sessionId, "Here is the list", { minute: 3 });

    const messageId = StoreId.newMessageId();
    const woke = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        role: "user",
        metadata: { createdAt: at(4), sessionId },
        parts: [
          {
            type: "data-taskEvent",
            data: {
              events: [
                {
                  sessionId: StoreId.newSessionId(),
                  status: "done",
                  title: "Check the pantry",
                },
              ],
            },
            metadata: partMetadata({ messageId, sessionId }),
          },
        ],
      },
      await chatFor(sessionId),
    );
    expect(woke.isOk()).toBe(true);
    await agentSays(chatId, sessionId, "The pantry check is done", {
      minute: 5,
    });
    await userSays(chatId, sessionId, "include milk", 6);

    expect((await listChats(workspace))[0]?.messageCount).toBe(4);
  });

  // What the person did on a card or a page reaches the agent as a note the
  // app wrote, so none of it is a message they sent.
  it.each<{
    note: string;
    parts: Parameters<typeof noteSays>[2][];
  }>([
    {
      note: "a task's news that says how the tab group changed too",
      parts: [
        (metadata) => ({
          data: {
            changes: [
              {
                change: "closed",
                tab: {
                  address: "https://shop.example",
                  id: "tab-1",
                  kind: "website",
                  title: "Shop",
                },
              },
            ],
          },
          metadata,
          type: "data-layoutChanges",
        }),
        (metadata) => ({
          data: {
            events: [
              {
                sessionId: StoreId.newSessionId(),
                status: "done",
                title: "Check the pantry",
              },
            ],
          },
          metadata,
          type: "data-taskEvent",
        }),
      ],
    },
    {
      note: "a permission's answer",
      parts: [
        (metadata) => ({
          data: { answer: "allowed", kind: "app", target: "notion" },
          metadata,
          type: "data-permissionAnswer",
        }),
      ],
    },
    {
      note: "a page taken over",
      parts: [
        (metadata) => ({
          data: {
            page: { title: "Shop", url: "https://shop.example" },
            stage: "taken",
            tab: "tab-1",
          },
          metadata,
          type: "data-pageTakeover",
        }),
      ],
    },
    {
      note: "a sign-in",
      parts: [
        (metadata) => ({
          data: { waitedFor: "image" },
          metadata,
          type: "data-signedIn",
        }),
      ],
    },
  ])("keeps the user's timestamp through $note", async ({ parts }) => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make a list", 1);

    await noteSays(sessionId, 3, ...parts);

    expect((await listChats(workspace))[0]?.lastUserMessageAt).toBe(
      at(1).getTime(),
    );
  });

  it("lists the chats oldest first, with their first asks, counts and latest lines", async () => {
    const chatId = await freshChat();
    const groceries = await session(chatId, "Groceries for the week", 1);
    await userSays(chatId, groceries, "make me a grocery list", 1);
    await agentSays(chatId, groceries, "Starting the list.\nMore below.", {
      minute: 2,
    });
    await agentSays(chatId, groceries, "", { minute: 3 });
    const trip = await session(chatId, "Trip to Lisbon", 4);
    await userSays(chatId, trip, "plan a trip to lisbon", 4);

    const chats = await listChats(workspace);

    expect(
      chats.map((chat) => ({
        createdAt: chat.createdAt,
        latest: chat.latest,
        firstAsk: chat.firstAsk,
        status: chat.status,
        title: chat.title,
        unread: chat.unread,
      })),
    ).toEqual([
      {
        createdAt: at(1).getTime(),
        latest: {
          at: at(2).getTime(),
          kind: "reply",
          text: "Starting the list.",
        },
        firstAsk: "make me a grocery list",
        status: "idle",
        title: "Groceries for the week",
        unread: false,
      },
      {
        createdAt: at(4).getTime(),
        latest: undefined,
        firstAsk: "plan a trip to lisbon",
        status: "idle",
        title: "Trip to Lisbon",
        unread: false,
      },
    ]);
  });

  it("lets the ask stand for a chat the agent has not named yet", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Untitled chat 3");
    await userSays(chatId, sessionId, "plan a trip to lisbon\nin october", 1);

    const [chat] = await listChats(workspace);
    expect(chat?.title).toBe("plan a trip to lisbon");
  });

  it("holds a long ask standing for the title to a title's length", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Untitled chat 5");
    await userSays(
      chatId,
      sessionId,
      "plan a trip to lisbon in october with a day in sintra and a night of fado",
      1,
    );

    const [chat] = await listChats(workspace);
    expect(chat?.title).toBe("plan a trip to lisbon in october with…");
  });

  it("lists a chat whose first message has not been saved yet", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Untitled chat 4", 2);

    const [chat] = await listChats(workspace);
    expect(chat?.sessionId).toBe(sessionId);
    expect(chat?.createdAt).toBe(at(2).getTime());
  });

  it("names a chat by the words it was started with until its first message is saved", async () => {
    const chatId = await ensureChat(StoreId.newSessionId(), "water the beans");

    const chats = await listChats(workspace);
    expect(chats.find((chat) => chat.id === chatId)?.title).toBe(
      "water the beans",
    );
  });

  it("lists a chat started with only an ask marked on a file", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Make page 1 red");
    const messageId = StoreId.newMessageId();
    const file = { name: "digest.docx", path: "/Users/me/digest.docx" };
    const saved = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt: at(1), sessionId },
        parts: [
          {
            data: {
              asks: [
                {
                  excerpt: "Digest",
                  file,
                  instruction: "make this red",
                  target: "page 1",
                },
              ],
            },
            metadata: partMetadata({ messageId, sessionId }),
            type: "data-asks",
          },
        ],
        role: "user",
      },
      await chatFor(sessionId),
    );
    expect(saved.isOk()).toBe(true);

    const [chat] = await listChats(workspace);
    expect(chat?.sessionId).toBe(sessionId);
  });

  it("reads what was said since the last list, and a part rewritten in place", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const [asked] = await listChats(workspace);
    expect(asked?.latest).toBeUndefined();

    await agentSays(chatId, sessionId, "Here is the list.", { minute: 2 });
    const [replied] = await listChats(workspace);
    expect(replied?.latest?.text).toBe("Here is the list.");

    const read = await ChatReads.transcript({
      sessionId,
      chatId: await chatFor(sessionId),
    });
    const reply = read
      ._unsafeUnwrap()
      .find((message) => message.role === "assistant");
    const part = reply?.parts.find((entry) => entry.type === "text");
    if (!part) {
      throw new Error("no reply text");
    }
    await ChatWrites.savePart(
      { ...part, text: "Here is the new list." },
      await chatFor(sessionId),
    );
    const [rewritten] = await listChats(workspace);
    expect(rewritten?.latest?.text).toBe("Here is the new list.");
  });

  it("marks any chat unread and read again, whatever it holds", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);

    await markChatUnread(await chatFor(sessionId), { byUser: true });
    const [marked] = await listChats(workspace);
    expect(marked).toMatchObject({ unread: true, unreadByUser: true });

    await markChatRead(await chatFor(sessionId));
    const [read] = await listChats(workspace);
    expect(read).toMatchObject({ unread: false, unreadByUser: false });
  });

  it("marks a chat unread once it settles, and not while something of it still works", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const child = StoreId.newSessionId();
    running.value = [
      {
        chat: sessionId,
        sessionId: child,
        title: "Bake",
        updatedAt: Date.now(),
      },
    ];

    publisher.publish("session.done", {
      id: await chatFor(sessionId),
      sessionId,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [working] = await listChats(workspace);
    expect(working?.unread).toBe(false);

    running.value = [];
    publisher.publish("session.done", {
      id: await chatFor(sessionId),
      sessionId,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [settled] = await listChats(workspace);
    expect(settled).toMatchObject({ unread: true, unreadByUser: false });
  });

  it("leaves a chat read when its turn ends with a wake on its way", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    pendingWakes.value.add(await chatFor(sessionId));

    publisher.publish("session.done", {
      id: await chatFor(sessionId),
      sessionId,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    pendingWakes.value.clear();
    const [waking] = await listChats(workspace);
    expect(waking?.unread).toBe(false);
  });

  it("leaves a chat read when the person stopped its turn", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);

    publisher.publish("session.done", {
      id: await chatFor(sessionId),
      notice: { by: "person", wakesChat: false },
      sessionId,
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    const [stopped] = await listChats(workspace);
    expect(stopped?.unread).toBe(false);
  });

  it("keeps a mark the user set theirs when the chat settles under it", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);

    await markChatUnread(await chatFor(sessionId), { byUser: true });
    await markChatUnread(await chatFor(sessionId), { byUser: false });
    const [chat] = await listChats(workspace);
    expect(chat).toMatchObject({ unread: true, unreadByUser: true });
  });

  it("says a chat failed while its last turn ended in an error, until it answers", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "hru");
    await userSays(chatId, sessionId, "hru", 1);
    await agentSays(chatId, sessionId, "", { failed: true, minute: 2 });
    const [failed] = await listChats(workspace);
    expect(failed?.status).toBe("failed");

    await agentSays(chatId, sessionId, "Doing well!", { minute: 3 });
    const [answered] = await listChats(workspace);
    expect(answered?.status).toBe("idle");
  });

  describe("a chat stopped at a usage limit", () => {
    const stoppedChat = async (
      providerConfigId: string,
      responseBody?: object,
      model?: Parameters<typeof createMockAIGatewayModel>[0],
    ) => {
      const sessionId = await session(chatId, "hru");
      await userSays(chatId, sessionId, "hru", 1);
      await agentSays(chatId, sessionId, "", {
        error: spent(responseBody),
        minute: 2,
        model,
        providerConfigId,
      });
      return sessionId;
    };
    const statusOf = async (sessionId: StoreId.Session) =>
      (await listChats(workspace)).find((chat) => chat.sessionId === sessionId);

    let chatId: ChatId;
    beforeEach(async () => {
      chatId = await freshChat();
      vi.useFakeTimers({ toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it("is limited, not failed, and stops being limited a week on when no reset was named", async () => {
      const stopped = await stoppedChat("config-untimed");
      vi.setSystemTime(at(3));
      expect(await statusOf(stopped)).toMatchObject({
        status: "limited",
        stoppedFor: "usage",
      });
      vi.setSystemTime(at(2).getTime() + 7 * DAY_MS);
      const aged = await statusOf(stopped);
      expect(aged?.status).toBe("idle");
      expect(aged?.usageBack).toBeUndefined();
    });

    it("stops being limited once the reset the provider named has passed", async () => {
      const stopped = await stoppedChat("config-timed", {
        error: { resets_in_seconds: 3600, type: "usage_limit_reached" },
      });
      vi.setSystemTime(at(2).getTime() + 3_599_000);
      expect((await statusOf(stopped))?.status).toBe("limited");
      vi.setSystemTime(at(2).getTime() + 3_600_000);
      expect((await statusOf(stopped))?.status).toBe("idle");
    });

    it("has its usage back once another chat on the same connection answers", async () => {
      const stopped = await stoppedChat("config-shared");
      const other = await stoppedChat("config-other");
      const sessionId = await session(chatId, "later");
      await userSays(chatId, sessionId, "later", 3);
      await agentSays(chatId, sessionId, "Done.", {
        minute: 4,
        providerConfigId: "config-shared",
      });
      vi.setSystemTime(at(5));
      expect(await statusOf(stopped)).toMatchObject({
        status: "idle",
        usageBack: true,
      });
      expect((await statusOf(other))?.status).toBe("limited");
    });

    // `limit` is what the refusal of a turn on Opus 5.5 named.
    it.each([
      { answers: "claude-sonnet-5.5", limit: "seven_day_opus", lifts: false },
      { answers: "claude-opus-5.6", limit: "seven_day_opus", lifts: true },
      { answers: "claude-sonnet-5.5", limit: "seven_day", lifts: true },
      { answers: "claude-sonnet-5.5", limit: undefined, lifts: false },
      { answers: "claude-opus-5.5", limit: undefined, lifts: true },
      {
        answers: "gpt-5.6-mini",
        limit: undefined,
        lifts: true,
        provider: "chatgpt-account" as const,
      },
    ])(
      "at $limit, has its usage back once $answers answers: $lifts",
      async ({
        answers,
        lifts,
        limit,
        provider = "claude-account" as const,
      }) => {
        const providerConfigId = `config-${limit}-${answers}`;
        const stopped = await stoppedChat(
          providerConfigId,
          { error: { limit, type: "claude_account_usage_limit_exceeded" } },
          { canonicalId: "claude-opus-5.5", provider },
        );
        const sessionId = await session(chatId, "later");
        await userSays(chatId, sessionId, "later", 3);
        await agentSays(chatId, sessionId, "Done.", {
          minute: 4,
          model: { canonicalId: answers, provider },
          providerConfigId,
        });
        vi.setSystemTime(at(5));
        const chat = await statusOf(stopped);
        expect([chat?.status, chat?.usageBack]).toEqual(
          lifts ? ["idle", true] : ["limited", undefined],
        );
      },
    );

    it("stays limited when the answer on that connection began before the refusal", async () => {
      const stopped = await stoppedChat("config-in-flight");
      const sessionId = await session(chatId, "earlier");
      await userSays(chatId, sessionId, "earlier", 1);
      await agentSays(chatId, sessionId, "Done.", {
        finishedMinute: 4,
        minute: 1,
        providerConfigId: "config-in-flight",
      });
      vi.setSystemTime(at(5));
      expect((await statusOf(stopped))?.status).toBe("limited");
    });

    it("stops being limited once the reset Instrument named has passed", async () => {
      const stopped = await stoppedChat("config-instrument", {
        error: {
          code: "usage-limit-exceeded",
          resetsAt: new Date(at(2).getTime() + 3_600_000).toISOString(),
        },
      });
      vi.setSystemTime(at(2).getTime() + 3_599_000);
      expect((await statusOf(stopped))?.status).toBe("limited");
      vi.setSystemTime(at(2).getTime() + 3_600_000);
      expect((await statusOf(stopped))?.status).toBe("idle");
    });
  });

  it("says a chat Instrument refused for want of a plan stopped for its plan", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "hru");
    await userSays(chatId, sessionId, "hru", 1);
    await agentSays(chatId, sessionId, "", {
      error: {
        classification: "usage-limit",
        kind: "api-call",
        message: "Start your free trial or choose a plan.",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: { code: "subscription-required", reason: "trial-available" },
        }),
        statusCode: 402,
        url: "http://127.0.0.1/ai-gateway/providers/instrument/chat/completions",
      },
      minute: 2,
    });

    const [chat] = await listChats(workspace);
    expect(chat).toMatchObject({ status: "limited", stoppedFor: "plan" });
  });

  it("says a chat Instrument refused for a failed payment stopped for its payment", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "hru");
    await userSays(chatId, sessionId, "hru", 1);
    await agentSays(chatId, sessionId, "", {
      error: {
        classification: "usage-limit",
        kind: "api-call",
        message: "Your last payment did not go through.",
        name: "AI_APICallError",
        responseBody: JSON.stringify({
          error: { code: "subscription-required", reason: "payment-failed" },
        }),
        statusCode: 402,
        url: "http://127.0.0.1/ai-gateway/providers/instrument/chat/completions",
      },
      minute: 2,
    });

    const [chat] = await listChats(workspace);
    expect(chat).toMatchObject({ status: "limited", stoppedFor: "payment" });
  });

  it("leaves a failed turn behind once the user sends again", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "hru");
    await userSays(chatId, sessionId, "hru", 1);
    await agentSays(chatId, sessionId, "", { failed: true, minute: 2 });
    await userSays(chatId, sessionId, "hello?", 3);

    const [chat] = await listChats(workspace);
    expect(chat?.status).not.toBe("failed");
  });

  // A reply cut off by its request timing out never got out, which nobody
  // asked for; one the app closed on is told apart from an error; one cut off
  // by a stop someone asked for is no error, and nor is one cut off before
  // the reason was kept.
  it.each([
    { reason: "timeout", status: "failed" },
    {
      appClosed: true,
      reason: "quit",
      status: "failed",
      stoppedFor: "closing",
    },
    {
      appClosed: true,
      reason: "unknown",
      restarted: true,
      status: "failed",
      stoppedFor: "restarted",
    },
    { reason: "manual", status: "idle" },
    { reason: undefined, status: "idle" },
  ] as const)(
    "reads a reply cut off for $reason as $status",
    async ({ reason, status, ...rest }) => {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Documents", 1);
      await userSays(chatId, sessionId, "what's in my Documents?", 1);
      const replyId = StoreId.newMessageId();
      const reply = await ChatWrites.saveMessageWithParts(
        {
          id: replyId,
          metadata: {
            createdAt: at(2),
            error: {
              kind: "aborted",
              message: "Aborted",
              ...(reason ? { reason } : {}),
              ...("appClosed" in rest && { appClosed: rest.appClosed }),
              ...("restarted" in rest && { restarted: rest.restarted }),
            },
            finishReason: "aborted",
            finishedAt: at(2),
            modelId: "glm-5.3-flash",
            providerId: "openai-compatible",
            sessionId,
          },
          parts: [],
          role: "assistant",
        },
        await chatFor(sessionId),
      );
      expect(reply.isOk()).toBe(true);

      const [chat] = await listChats(workspace);
      expect(chat?.status).toBe(status);
      expect(chat?.stoppedFor).toBe(
        "stoppedFor" in rest ? rest.stoppedFor : undefined,
      );

      await userSays(chatId, sessionId, "never mind", 3);
      const [after] = await listChats(workspace);
      expect(after?.status).toBe("idle");
    },
  );

  it("carries the project a chat is filed under, and files it under none for an id that is not one", async () => {
    const chatId = await freshChat();
    const home = await createProject({ name: "Home" });
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list");
    const id = await chatFor(sessionId);

    await setChatProject(id, home.id);
    expect((await listChats(workspace))[0]?.project).toBe(home.id);

    await setChatProject(id, "top_nothing");
    expect((await listChats(workspace))[0]?.project).toBeUndefined();
  });

  it("puts a chat away and brings it back, without moving its stamp", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries", 1);
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Here it is.", { minute: 2 });
    const [before] = await listChats(workspace);
    expect(before?.archived).toBe(false);

    await archiveChat(await chatFor(sessionId));
    const [archived] = await listChats(workspace);
    expect(archived?.archived).toBe(true);
    expect(archived?.updatedAt).toBe(before?.updatedAt);

    await unarchiveChat(await chatFor(sessionId));
    const [back] = await listChats(workspace);
    expect(back?.archived).toBe(false);
  });

  it("stars a chat and takes the star off, without moving its stamp", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries", 1);
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Here it is.", { minute: 2 });
    const [before] = await listChats(workspace);
    expect(before?.starred).toBe(false);

    await setChatStarred(await chatFor(sessionId), true);
    const [starred] = await listChats(workspace);
    expect(starred?.starred).toBe(true);
    expect(starred?.updatedAt).toBe(before?.updatedAt);

    await setChatStarred(await chatFor(sessionId), false);
    const [back] = await listChats(workspace);
    expect(back?.starred).toBe(false);
  });

  it("takes the name the user typed, without moving its stamp", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries", 1);
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Here it is.", { minute: 2 });
    const [before] = await listChats(workspace);

    await renameChat(await chatFor(sessionId), "Weekly shop");
    const [renamed] = await listChats(workspace);
    expect(renamed?.title).toBe("Weekly shop");
    expect(renamed?.updatedAt).toBe(before?.updatedAt);
    const stored = await ChatReads.session({
      chatId: await chatFor(sessionId),
      sessionId,
    });
    expect(stored._unsafeUnwrap().titleSettledAt).toBeInstanceOf(Date);
  });

  it("tells the name the app gave from the one the user typed", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Untitled chat", 1);
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const id = await chatFor(sessionId);

    await updateSessionTitle({ chatId: id, sessionId, title: "Grocery list" });
    await settleChatTitle(id);
    const [named] = await listChats(workspace);
    expect([named?.title, named?.titleByApp]).toEqual(["Grocery list", true]);

    await renameChat(id, "Weekly shop");
    const [renamed] = await listChats(workspace);
    expect([renamed?.title, renamed?.titleByApp]).toEqual([
      "Weekly shop",
      false,
    ]);
  });

  it("keeps a mark that lands while the app names the chat", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Untitled chat", 1);
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const id = await chatFor(sessionId);
    // The person stars and archives the chat between the namer's read and
    // its write.
    const read = ChatReads.session;
    vi.spyOn(ChatReads, "session").mockImplementationOnce((which) =>
      read(which).map(async (row) => {
        await setChatStarred(id, true);
        await archiveChat(id);
        return row;
      }),
    );

    await updateSessionTitle({ chatId: id, sessionId, title: "Grocery list" });

    const [named] = await listChats(workspace);
    expect([named?.title, named?.starred, named?.archived]).toEqual([
      "Grocery list",
      true,
      true,
    ]);
  });

  it("cuts a typed name to the length its folder is named under", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries", 1);
    await userSays(chatId, sessionId, "make me a grocery list", 1);

    await renameChat(
      await chatFor(sessionId),
      "A very long name for a grocery list that runs on and on past what a folder name may hold",
    );
    const [renamed] = await listChats(workspace);
    expect(renamed?.title).toBe(
      "A very long name for a grocery list that runs on and on past what a folder name",
    );
  });

  it("is working while a task filed from it runs, and says its step", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Starting the list.", { minute: 2 });
    const child = await fileTask(sessionId);
    running.value = [
      {
        chat: sessionId,
        step: "Checking the pantry",
        sessionId: child,
        title: "Grocery list",
        updatedAt: at(3).getTime(),
      },
    ];

    const [chat] = await listChats(workspace);

    expect(chat?.status).toBe("working");
    expect(chat?.latest).toEqual({
      at: at(2).getTime(),
      kind: "step",
      text: "Checking the pantry",
    });
    expect(chat?.runningTasks).toEqual([
      { id: child, step: "Checking the pantry", title: "Grocery list" },
    ]);
  });

  it("says how many of the tasks boxed together are done while one works", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "price these three shops", 1);
    const [done, failed, going] = [
      await fileTask(sessionId, "Corner shop"),
      await fileTask(sessionId, "Market"),
      await fileTask(sessionId, "Bakery"),
    ];
    await agentSays(chatId, sessionId, "", {
      commands: ["instrument task new"],
      handOffs: [done, failed, going],
      minute: 2,
    });
    await agentSays(chatId, done, "Milk is $3.", {
      inChat: sessionId,
      minute: 3,
    });
    await agentSays(chatId, failed, "", {
      failed: true,
      error: {
        kind: "unknown",
        message: "The model stopped answering",
      },
      inChat: sessionId,
      minute: 3,
    });
    running.value = [
      {
        chat: sessionId,
        step: "Reading the price list",
        sessionId: going,
        title: "Bakery",
        updatedAt: at(4).getTime(),
      },
    ];

    const [chat] = await listChats(workspace);

    expect(chat?.latest).toMatchObject({ kind: "step", text: "1 of 3 done" });
  });

  it("is working while its own agent is alive, saying what it is doing", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "", {
      commands: ["task list"],
      minute: 2,
    });
    alive.value = new Set([sessionId]);

    const [chat] = await listChats(workspace);

    expect(chat?.status).toBe("working");
    expect(chat?.latest?.kind).toBe("step");
    expect(chat?.latest?.text).toBe("Running a command");
  });

  // A message reaches its session as it is written, and the turn it starts
  // is the session's from then until it ends. How new the message is says
  // nothing: one no turn took up, as a Stop before it began leaves, is not
  // work.
  it("works while its session has a turn, however old its message, and not on a message none took up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries", 1);
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "Starting the list.", { minute: 2 });
      await userSays(chatId, sessionId, "add eggs", 3);
      vi.setSystemTime(at(3).getTime() + 5000);

      const [untaken] = await listChats(workspace);
      expect(untaken?.status).toBe("idle");

      vi.setSystemTime(at(3).getTime() + 60_000);
      alive.value = new Set([sessionId]);
      const [taken] = await listChats(workspace);
      expect(taken?.status).toBe("working");
    } finally {
      vi.useRealTimers();
    }
  });

  // A note a stop leaves is written into the chat while its own turn may
  // still be going, and starts nothing: the turn's step is still its step.
  describe("since when a chat stands where it does", () => {
    const taskFinished = (sessionId: StoreId.Session, task: StoreId.Session) =>
      noteSays(sessionId, 30, (metadata) => ({
        data: {
          events: [
            {
              activeMs: 0,
              cachedTokens: 0,
              handle: "t1",
              sessionId: task,
              status: "done",
              title: "Grocery list",
              tokens: 0,
            },
          ],
        },
        metadata,
        type: "data-taskEvent",
      }));
    const since = async () => {
      const [chat] = await listChats(workspace);
      return [chat?.status, chat?.statusSince] as const;
    };

    it("counts a turn, the task it left at work and the turn its finish starts as one stretch", async () => {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries");
      await userSays(chatId, sessionId, "hello", 1);
      await agentSays(chatId, sessionId, "Hi.", { minute: 2 });
      await userSays(chatId, sessionId, "make me a grocery list", 10);
      alive.value = new Set([sessionId]);
      expect(await since()).toEqual(["working", at(10).getTime()]);

      await agentSays(chatId, sessionId, "Starting it.", { minute: 11 });
      const task = await fileTask(sessionId);
      await taskFinished(sessionId, task);
      expect(await since()).toEqual(["working", at(10).getTime()]);

      await agentSays(chatId, sessionId, "Done.", {
        finishedMinute: 33,
        minute: 31,
      });
      alive.value = new Set();
      expect(await since()).toEqual(["idle", at(33).getTime()]);
    });

    it("begins at Try again, not at the message it tries again", async () => {
      const sessionId = await session(await freshChat(), "Groceries");
      const chatId = await chatFor(sessionId);
      const asked = await userSays(chatId, sessionId, "make me a list", 1);
      await agentSays(chatId, sessionId, "", { failed: true, minute: 2 });
      const pressedAt = Date.now();
      const began = await ChatWrites.turnBegan(chatId, sessionId, {
        after: asked,
      });
      expect(began.isOk()).toBe(true);
      alive.value = new Set([sessionId]);
      const [status, beganAt] = await since();
      expect(status).toBe("working");
      expect(beganAt).toBeGreaterThanOrEqual(pressedAt);
    });

    it("has none while only a wake is on its way", async () => {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries");
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "Done.", { minute: 2 });
      pendingWakes.value = new Set([await chatFor(sessionId)]);
      expect(await since()).toEqual(["working", undefined]);
    });

    it("is when the turn that failed ended", async () => {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries");
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "", {
        failed: true,
        finishedMinute: 7,
        minute: 2,
      });
      expect(await since()).toEqual(["failed", at(7).getTime()]);
    });

    it("is when the question it waits on was asked", async () => {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries");
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentAsks(chatId, sessionId);
      const [chat] = await listChats(workspace);
      expect(chat?.status).toBe("waiting");
      expect(chat?.statusSince).toBeGreaterThan(at(1).getTime());
      expect(chat?.statusSince).toBe(chat?.latest?.at);
    });
  });

  it("names its turn's step past a note a stopped task leaves mid-turn", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Counts", 1);
    await userSays(chatId, sessionId, "count to a million", 1);
    await agentSays(chatId, sessionId, "", {
      commands: ["task list"],
      finished: false,
      minute: 2,
    });
    await noteSays(sessionId, 3, (metadata) => ({
      data: {
        events: [
          {
            ended: "Stopped while counting",
            handle: "t1",
            sessionId: StoreId.newSessionId(),
            status: "done",
            stoppedBy: "person",
            title: "Count the lines",
          },
        ],
      },
      metadata,
      type: "data-taskEvent",
    }));
    alive.value = new Set([sessionId]);

    const [chat] = await listChats(workspace);

    expect(chat?.status).toBe("working");
    expect(chat?.latest).toMatchObject({
      kind: "step",
      text: "Running a command",
    });
  });

  it("is working while a task filed from it has finished and its wake waits to be written", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Starting the list.", { minute: 2 });
    await fileTask(sessionId);
    pendingWakes.value = new Set([await chatFor(sessionId)]);

    const [chat] = await listChats(workspace);

    expect(chat?.status).toBe("working");
  });

  it("is waiting on the question its last turn asked", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentAsks(chatId, sessionId);

    const [chat] = await listChats(workspace);

    expect(chat?.status).toBe("waiting");
    expect(chat?.latest).toEqual({
      at: expect.any(Number),
      kind: "question",
      text: "Which one?",
    });
  });

  it("waits on no question while the turn that asked it is held", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Planets");
    await userSays(chatId, sessionId, "ask me my favorite planet", 1);
    await agentAsks(chatId, sessionId, "Which planet?", { held: true });

    expect((await listChats(workspace))[0]?.status).not.toBe("waiting");

    await releaseQuestions(await chatFor(sessionId), sessionId);

    expect((await listChats(workspace))[0]?.status).toBe("waiting");
  });

  it("waits only on the newest question once a later turn asks again", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Planets");
    await userSays(chatId, sessionId, "ask me my favorite planet", 1);
    await agentAsks(chatId, sessionId, "Which planet?");
    // A note no one typed wakes the chat, which asks again.
    const noteId = StoreId.newMessageId();
    const woke = await ChatWrites.saveMessageWithParts(
      {
        id: noteId,
        metadata: { createdAt: at(6), sessionId },
        parts: [
          {
            data: { answer: "allowed", kind: "folder", target: "/Users/me" },
            metadata: partMetadata({ messageId: noteId, sessionId }),
            type: "data-permissionAnswer",
          },
        ],
        role: "user",
      },
      await chatFor(sessionId),
    );
    expect(woke.isOk()).toBe(true);
    await agentAsks(chatId, sessionId, "Which planet, again?");

    const [chat] = await listChats(workspace);

    expect(chat?.latest).toEqual({
      at: expect.any(Number),
      kind: "question",
      text: "Which planet, again?",
    });
    expect(
      (await openAsks(await chatFor(sessionId))).map((ask) =>
        ask.kind === "question" ? ask.question : ask.kind,
      ),
    ).toEqual(["Which planet, again?"]);
  });

  it("waits on a sign-in card until its app is answered, and not once the user writes past it", async () => {
    const chatId = await freshChat();
    await seedApp("apple-reminders", {
      name: "Reminders",
      setup: {
        auth: { kind: "none" },
        package: "apple-reminders",
        runtime: "bundled",
        type: "mcp-local",
      },
    });
    const apps = createMemoryAppsConfig();
    const { connections } = apps;
    await connections.change("apple-reminders", () => ({
      status: "needs-approval",
      updatedAt: 1,
    }));
    const sessionId = await session(chatId, "Dentist");
    await userSays(chatId, sessionId, "remind me to call the dentist", 1);
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const saved = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: at(5),
          finishedAt: at(5),
          finishReason: "stop",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId,
        },
        parts: [
          {
            input: { reason: "To add it.", slugs: ["apple-reminders"] },
            metadata: {
              ...partMetadata({ messageId, sessionId }),
              id: partId,
              createdAt: at(5),
              endedAt: at(5),
            },
            output: {
              apps: [
                {
                  kind: "run",
                  name: "Reminders",
                  slug: "apple-reminders",
                  state: "asked",
                },
              ],
            },
            state: "output-available",
            toolCallId: "call_connect",
            type: "tool-connect_app",
          },
        ],
        role: "assistant",
      },
      await chatFor(sessionId),
    );
    expect(saved.isOk()).toBe(true);
    // What the call's own run records.
    const reminders = [{ name: "Reminders", slug: "apple-reminders" }];
    await recordSignIn(
      apps,
      {
        chatId: await chatFor(sessionId),
        messageId,
        partId,
        sessionId,
        signal: undefined,
      },
      reminders,
      undefined,
    );

    const [asked] = await listChats(workspace);
    expect(asked?.status).toBe("waiting");
    expect(asked?.latest).toEqual({
      at: expect.any(Number),
      kind: "question",
      text: "Waiting for you to connect Reminders",
    });

    // What the app's event does once the person allows it.
    await connections.change("apple-reminders", () => ({
      status: "connected",
      updatedAt: 2,
    }));
    await refreshSignIn(
      await chatFor(sessionId),
      partId,
      { event: "connected", name: "Reminders", slug: "apple-reminders" },
      createMockServices({
        models: NO_MODELS,
        apps,
        preferences: PERSON_NOT_READ,
        workspace: {} as Workspace,
      }),
    );
    expect((await listChats(workspace))[0]?.status).toBe("idle");

    // Asked again, then written past.
    await connections.change("apple-reminders", () => ({
      status: "needs-approval",
      updatedAt: 1,
    }));
    await recordSignIn(
      apps,
      {
        chatId: await chatFor(sessionId),
        messageId,
        partId,
        sessionId,
        signal: undefined,
      },
      reminders,
      undefined,
      { id: StoreId.newPartId() },
    );
    expect((await listChats(workspace))[0]?.status).toBe("waiting");
    await userSays(chatId, sessionId, "never mind", 7);
    recordChanged(chatId, "state");
    expect((await listChats(workspace))[0]?.status).toBe("idle");
  });

  it("stops waiting on a sign-in card once the user stops the chat", async () => {
    const chatId = await freshChat();
    await seedApp("apple-reminders", {
      name: "Reminders",
      setup: {
        auth: { kind: "none" },
        package: "apple-reminders",
        runtime: "bundled",
        type: "mcp-local",
      },
    });
    const sessionId = await session(chatId, "Dentist");
    await userSays(chatId, sessionId, "remind me to call the dentist", 1);
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt: at(5),
          finishedAt: at(5),
          finishReason: "stop",
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId,
        },
        parts: [
          {
            input: { reason: "To add it.", slugs: ["apple-reminders"] },
            metadata: {
              ...partMetadata({ messageId, sessionId }),
              id: partId,
              createdAt: at(5),
              endedAt: at(5),
            },
            output: {
              apps: [
                {
                  kind: "run",
                  name: "Reminders",
                  slug: "apple-reminders",
                  state: "asked",
                },
              ],
            },
            state: "output-available",
            toolCallId: "call_connect",
            type: "tool-connect_app",
          },
        ],
        role: "assistant",
      },
      await chatFor(sessionId),
    );
    await recordSignIn(
      createMemoryAppsConfig(),
      {
        chatId: await chatFor(sessionId),
        messageId,
        partId,
        sessionId,
        signal: undefined,
      },
      [{ name: "Reminders", slug: "apple-reminders" }],
      undefined,
    );
    expect((await listChats(workspace))[0]?.status).toBe("waiting");

    const stopped = await ChatWrites.stopped(
      await chatFor(sessionId),
      sessionId,
      "person",
      new Date(),
    );
    expect(stopped.isOk()).toBe(true);
    recordChanged(chatId, "state");
    expect((await listChats(workspace))[0]?.status).not.toBe("waiting");
  });

  it("waits on an open card, even while the turn that raised it winds down", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Pantry");
      await userSays(chatId, sessionId, "read my pantry list", 1);
      await agentSays(chatId, sessionId, "", {
        commands: ["cat ~/Pantry/list.txt"],
        finished: false,
        minute: 2,
      });
      vi.setSystemTime(at(3));
      await recordAsk(
        { chatId: await chatFor(sessionId), sessionId, signal: undefined },
        "folder",
        path.join(os.homedir(), "Pantry"),
      );
      alive.value = new Set([sessionId]);

      const [winding] = await listChats(workspace);
      expect(winding?.status).toBe("waiting");
      expect(winding?.latest).toEqual({
        at: at(3).getTime(),
        kind: "question",
        text: "Waiting for your OK to use “Pantry”",
      });

      alive.value = new Set();
      const [ended] = await listChats(workspace);
      expect(ended?.status).toBe("waiting");

      // The user sent something else rather than answer: the turn that
      // starts is what the chat is on until it ends.
      await userSays(chatId, sessionId, "never mind, check the fridge", 4);
      alive.value = new Set([sessionId]);
      const [spokenPast] = await listChats(workspace);
      expect(spokenPast?.status).toBe("working");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says the app closed on its tasks after a relaunch, and waits only on a card still open", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries", 1);
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "A task is on it.", {
        commands: ["instrument task new 'Count the lines'"],
        minute: 2,
      });
      await noteSays(sessionId, 3, (metadata) => ({
        data: {
          events: [
            {
              ended: "The app closed while counting",
              handle: "t1",
              sessionId: StoreId.newSessionId(),
              status: "done",
              stoppedBy: "app",
              title: "Count the lines",
            },
          ],
        },
        metadata,
        type: "data-taskEvent",
      }));

      vi.setSystemTime(at(3).getTime() + 5000);
      const [relaunched] = await listChats(workspace);
      expect(relaunched).toMatchObject({
        status: "failed",
        stoppedFor: "closing",
        working: false,
      });

      // A card raised before the quit still waits on the user: the note is
      // not the user speaking past it.
      vi.setSystemTime(at(2).getTime() + 30_000);
      await recordAsk(
        { chatId: await chatFor(sessionId), sessionId, signal: undefined },
        "folder",
        path.join(os.homedir(), "Pantry"),
      );
      vi.setSystemTime(at(3).getTime() + 5000);
      const [carded] = await listChats(workspace);
      expect(carded?.status).toBe("waiting");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says chats restarted on its tasks where the note says the app stayed open", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries", 1);
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "A task is on it.", {
        commands: ["instrument task new 'Count the lines'"],
        minute: 2,
      });
      await noteSays(sessionId, 3, (metadata) => ({
        data: {
          events: [
            {
              ended: "Instrument ran into a problem while counting",
              handle: "t1",
              restarted: true,
              sessionId: StoreId.newSessionId(),
              status: "done",
              stoppedBy: "app",
              title: "Count the lines",
            },
          ],
        },
        metadata,
        type: "data-taskEvent",
      }));

      vi.setSystemTime(at(3).getTime() + 5000);
      const [restarted] = await listChats(workspace);
      expect(restarted?.stoppedFor).toBe("restarted");
    } finally {
      vi.useRealTimers();
    }
  });

  it("works while a background job's wake is on its way and through the turn it starts, then settles", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Documents", 1);
    await userSays(chatId, sessionId, "what's in my Documents folder?", 1);
    await agentSays(chatId, sessionId, "Still listing it.", {
      commands: ["ls ~/Documents"],
      minute: 2,
    });
    await noteSays(sessionId, 3, (metadata) => ({
      data: {
        events: [
          {
            command: "ls ~/Documents",
            durationMs: 40_000,
            exitCode: 0,
            id: "bg_1",
            logFilePath: ".instrument/processes/bg_1.log",
            status: "exited",
          },
        ],
      },
      metadata,
      type: "data-jobEvent",
    }));

    // Written, and on its way to the session.
    pendingWakes.value = new Set([await chatFor(sessionId)]);
    const [woken] = await listChats(workspace);
    expect(woken?.status).toBe("working");

    pendingWakes.value = new Set();
    alive.value = new Set([sessionId]);
    const [answering] = await listChats(workspace);
    expect(answering?.status).toBe("working");

    await agentSays(chatId, sessionId, "Your Documents folder holds Taxes.", {
      minute: 4,
    });
    alive.value = new Set();
    const [settled] = await listChats(workspace);
    expect(settled?.status).toBe("idle");
  });

  // The person's Stop is what says so, however the turn ended: before it
  // began, as here, with the message no turn took up; mid-call; or
  // mid-reply. A note a task's stop leaves starts no turn, so it is not
  // something happening after the Stop.
  it("says the person stopped its turn from their Stop until a turn starts after it", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Documents", 1);
    await userSays(chatId, sessionId, "what's in my Documents?", 1);
    await markChatStopped(await chatFor(sessionId), at(2));

    const [beforeStart] = await listChats(workspace);
    expect(beforeStart?.status).toBe("stopped");

    await noteSays(sessionId, 3, (metadata) => ({
      data: {
        events: [
          {
            ended: "Stopped while waiting",
            handle: "t1",
            sessionId: StoreId.newSessionId(),
            status: "done",
            stoppedBy: "person",
            title: "Sleep 150 seconds",
          },
        ],
      },
      metadata,
      type: "data-taskEvent",
    }));
    const [pastNote] = await listChats(workspace);
    expect(pastNote?.status).toBe("stopped");

    // Take over stops the chat and leaves a note that starts no turn, and so
    // does closing the page it was on.
    for (const stage of ["taken", "closed"] as const) {
      await noteSays(sessionId, 3, (metadata) => ({
        data: {
          page: { title: "Shop", url: "https://shop.example" },
          stage,
          tab: "tab-1",
        },
        metadata,
        type: "data-pageTakeover",
      }));
      const [pastTakeover] = await listChats(workspace);
      expect(pastTakeover?.status).toBe("stopped");
    }

    // The next turn starting is what ends it.
    await userSays(chatId, sessionId, "try Desktop instead", 4);
    alive.value = new Set([sessionId]);
    const [next] = await listChats(workspace);
    expect(next?.status).toBe("working");

    // A reply cut off with no Stop of the person's behind it is not theirs.
    alive.value = new Set();
    const replyId = StoreId.newMessageId();
    const reply = await ChatWrites.saveMessageWithParts(
      {
        id: replyId,
        metadata: {
          createdAt: at(5),
          error: { kind: "aborted", message: "Aborted" },
          finishReason: "aborted",
          finishedAt: at(5),
          modelId: "glm-5.3-flash",
          providerId: "openai-compatible",
          sessionId,
        },
        parts: [
          {
            metadata: partMetadata({ messageId: replyId, sessionId }),
            text: "Your Desktop holds",
            type: "text",
          },
        ],
        role: "assistant",
      },
      await chatFor(sessionId),
    );
    expect(reply.isOk()).toBe(true);
    const [cutOff] = await listChats(workspace);
    expect(cutOff?.status).not.toBe("stopped");
  });

  it("says nothing of the person's Stop once Try again starts a turn on the same message", async () => {
    const sessionId = await session(await freshChat(), "Seedlings", 1);
    const chatId = await chatFor(sessionId);
    await userSays(chatId, sessionId, "when do I pot these on?", 1);
    await markChatStopped(chatId, at(2));
    expect((await listChats(workspace))[0]?.status).toBe("stopped");

    const messages = await ChatReads.transcript({ chatId, sessionId });
    const [asked] = messages._unsafeUnwrap();
    if (!asked) {
      throw new Error("the message was not written");
    }
    const began = await ChatWrites.turnBegan(chatId, sessionId, {
      after: asked.id,
    });
    const ended = await ChatWrites.turnEnded(chatId, sessionId, "finished");
    expect([began.isOk(), ended.isOk()]).toEqual([true, true]);
    expect((await listChats(workspace))[0]?.status).toBe("idle");
  });

  it("reads a reply that is only the files it handed over by what it wrote", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Compare");
    await userSays(chatId, sessionId, "compare the two quotes", 1);
    await agentSays(
      chatId,
      sessionId,
      "```files\n/Users/sam/Instrument/quotes/compared.html\n```",
      { minute: 2 },
    );

    const [chat] = await listChats(workspace);
    expect(chat?.latest).toEqual({
      at: at(2).getTime(),
      kind: "reply",
      text: "Wrote compared.html",
    });

    await agentSays(
      chatId,
      sessionId,
      "```files\n/Users/sam/Instrument/quotes/a.md\n/Users/sam/Instrument/quotes/b.png\n/Users/sam/Instrument/quotes/c.html\n```",
      { minute: 3 },
    );
    const [updated] = await listChats(workspace);
    expect(updated?.latest?.text).toBe("Wrote 3 files: a.md, b.png, c.html");
  });

  it("reads what the chat made and used out of its replies", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(
      chatId,
      sessionId,
      "Here it is.\n\n```files\n/Users/sam/Instrument/groceries/list.md\n```",
      {
        // A script's call, which the command's words never name.
        // Its API and its tools are the one app.
        apps: ["notion.api", "notion"],
        commands: ["python3 notion.py"],
        minute: 2,
      },
    );
    await visited(sessionId, "https://www.instacart.com/store");
    await agentSays(
      chatId,
      sessionId,
      "Updated.\n\n```files\n/Users/sam/Instrument/groceries/list.md\n/Users/sam/Instrument/groceries/prices.csv\n```",
      { minute: 3 },
    );
    await visited(
      sessionId,
      "https://www.costco.com/",
      "https://www.target.com/",
    );

    const [chat] = await listChats(workspace);

    expect(chat?.holds).toEqual({
      apps: ["notion"],
      files: [
        "/Users/sam/Instrument/groceries/prices.csv",
        "/Users/sam/Instrument/groceries/list.md",
      ],
      sites: ["www.instacart.com", "www.costco.com", "www.target.com"],
    });
  });

  it("tells which apps a chat and its tasks used, leaving out failed calls and earlier use", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Here it is.", {
      apps: ["notion.api", "notion"],
      failedApps: ["slack"],
      hosts: ["instacart.com"],
      minute: 2,
    });
    const task = await fileTask(sessionId);
    await agentSays(chatId, task, "Found them.", {
      apps: ["apple-reminders"],
      inChat: sessionId,
      minute: 3,
    });
    const used = async (since: number) =>
      (await appUseInChats(workspace, since)).map((use) =>
        "app" in use ? use.app : use.host,
      );

    expect((await used(0)).toSorted()).toEqual([
      "apple-reminders",
      "instacart.com",
      "notion",
    ]);
    expect(await used(Date.now() + 60_000)).toEqual([]);
  });

  it("holds the files chipped on a message, and not the folder or file merely open as it was sent", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Recipes");
    await userSays(chatId, sessionId, "tidy these", 1, {
      viewing: {
        attached: [
          {
            items: [
              { kind: "file", path: "/Users/sam/Recipes/soup.md" },
              { kind: "folder", path: "/Users/sam/Recipes/Old" },
            ],
            kind: "paths",
          },
        ],
        folder: {
          display: "~/Recipes",
          mount: "/Users/sam/Recipes",
          selected: ["soup.md", "Old/", "bread.md"],
        },
        screen: "computer",
        url: "/files?path=&root=~%2FRecipes",
      },
    });

    const [chat] = await listChats(workspace);

    expect(chat?.holds.files).toEqual([
      "/Users/sam/Recipes/Old/",
      "/Users/sam/Recipes/soup.md",
    ]);
  });

  it("holds what the user sent behind what the chat made, and none of the tabs merely open", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "price out this cart", 1, {
      attachments: ["attachments/receipt.png"],
      viewing: {
        chosen: [
          {
            kind: "folder",
            mount: "/Users/sam/Recipes",
            name: "Recipes",
            path: "/Users/someone/Recipes",
          },
          // Outside every folder the chat reaches, so it has no path to hold.
          { kind: "file", name: "notes.txt", path: "/Volumes/Stick/notes.txt" },
        ],
        page: {
          title: "Cart",
          url: "https://www.instacart.com/store/cart",
        },
        screen: "browser",
        tabs: [
          { at: "https://www.amazon.com/", id: "t1", title: "Amazon" },
          {
            at: "https://www.instacart.com/store/cart",
            id: "t2",
            title: "Cart",
          },
        ],
        url: "https://www.instacart.com/store/cart",
      },
    });
    await agentSays(
      chatId,
      sessionId,
      "Priced.\n\n```files\n/Users/sam/Instrument/groceries/prices.csv\n```",
      { minute: 2 },
    );
    await visited(sessionId, "https://www.costco.com/");
    await userSays(
      chatId,
      sessionId,
      "and this one, then file it in [Linear](instrument://app/linear)",
      3,
      {
        viewing: {
          file: {
            mount: "/Users/sam/Instrument/groceries/prices.csv",
            name: "prices.csv",
            path: "/Users/someone/Documents/Instrument/groceries/prices.csv",
          },
          screen: "file",
          url: "file:///Users/someone/Documents/Instrument/groceries/prices.csv",
        },
      },
    );

    const [chat] = await listChats(workspace);

    expect(chat?.holds).toEqual({
      apps: ["linear"],
      files: [
        "attachments/receipt.png",
        "/Users/sam/Recipes/",
        "/Users/sam/Instrument/groceries/prices.csv",
      ],
      sites: ["www.instacart.com", "www.costco.com"],
    });
  });

  it("holds a page chipped beside the one in view", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "compare these", 1, {
      viewing: {
        attached: [
          { kind: "page", title: "Cart", url: "https://www.amazon.com/cart" },
          {
            kind: "page",
            title: "Store",
            url: "https://www.instacart.com/store",
          },
        ],
        page: { title: "Store", url: "https://www.instacart.com/store" },
        screen: "browser",
        url: "https://www.instacart.com/store",
      },
    });

    const [chat] = await listChats(workspace);

    expect(chat?.holds.sites).toEqual(["www.instacart.com", "www.amazon.com"]);
  });
});

describe("liveChatRows", () => {
  /**
   * The live list, followed as a window folds it: `next` answers with the
   * list after its next event, or none if nothing comes within `wait` ms,
   * and `events` with every event sent so far. `firstWait` is how long the
   * first answer may take, which reads every row from disk. The list stops
   * with its test, so one that fails leaves none open to the next.
   */
  async function open(firstWait = 10_000) {
    const controller = new AbortController();
    onTestFinished(() => {
      controller.abort();
    });
    const answers: Chat[][] = [];
    const events: ChatListEvent<Chat>[] = [];
    let held: HeldChatList<Chat> | undefined;
    let wake: (() => void) | undefined;
    // Ends with the abort's error, as a live route does when its request goes.
    void (async () => {
      for await (const event of liveChatRows(workspace, controller.signal)) {
        events.push(event);
        held = foldChatList(held, event);
        if (!held) {
          throw new Error("A patch did not go on from the list held");
        }
        answers.push(held.rows);
        wake?.();
      }
    })().catch(() => undefined);
    const next = async (wait = 200) => {
      if (answers.length === 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wait);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
      return answers.shift();
    };
    return {
      events,
      first: await next(firstWait),
      next,
      stop: () => {
        controller.abort();
      },
    };
  }

  it("sends a change to one chat as a patch carrying that row alone", async () => {
    const chatId = await freshChat();
    const groceries = await session(chatId, "Groceries", 1);
    await userSays(chatId, groceries, "make me a grocery list", 1);
    const taxes = await session(chatId, "Taxes", 2);
    await userSays(chatId, taxes, "file my taxes", 2);
    const { events, next, stop } = await open();

    await setChatStarred(await chatFor(taxes), true);
    await next();

    expect(events.map((event) => event.kind)).toEqual(["snapshot", "patch"]);
    const [snapshot, patch] = events;
    expect(patch).toMatchObject({
      epoch: snapshot?.epoch,
      from: snapshot?.rev,
      removed: [],
      rev: (snapshot?.rev ?? 0) + 1,
    });
    expect(
      patch?.kind === "patch" &&
        patch.upserts.map((row) => [row.sessionId, row.starred]),
    ).toEqual([[taxes, true]]);
    stop();
  });

  // What one change sends has to stay the size of the row it moved, however
  // many chats the workspace has: the whole list on every change was tens of
  // megabytes a turn in a workspace of a few hundred. Fifty chats' whole list
  // is about 23 KB, so it is enough to tell a patch from the list.
  it.each([50])(
    "sends a star in a workspace of %i chats in under 8 KB",
    async (count) => {
      const chatId = await freshChat();
      const sessions: StoreId.Session[] = [];
      for (let index = 0; index < count; index++) {
        const sessionId = await session(chatId, `Chat ${index}`, index % 60);
        await userSays(
          chatId,
          sessionId,
          `make me list number ${index}`,
          index % 60,
        );
        sessions.push(sessionId);
      }
      // Reading every row first can take seconds on a busy machine.
      const { events, first, next, stop } = await open(20_000);
      expect(first).toHaveLength(count);

      const starred = sessions[Math.floor(count / 2)];
      if (!starred) {
        throw new Error("No chat to star");
      }
      await setChatStarred(await chatFor(starred), true);
      await next(20_000);

      const patch = events.at(-1);
      expect(patch?.kind).toBe("patch");
      expect(JSON.stringify(patch).length).toBeLessThan(8 * 1024);
      stop();
    },
    60_000,
  );

  it("drops a deleted chat's row, though the index forgot the chat before anything heard", async () => {
    const chatId = await freshChat();
    const kept = await session(chatId, "Groceries", 1);
    await userSays(chatId, kept, "make me a grocery list", 1);
    const deleted = await session(chatId, "Taxes", 2);
    await userSays(chatId, deleted, "file my taxes", 2);
    const { first, next, stop } = await open();
    expect(first?.map((chat) => chat.sessionId)).toEqual([kept, deleted]);

    const gone = await chatFor(deleted);
    forgetChat(gone);
    recordRemoved(gone);

    expect((await next())?.map((chat) => chat.sessionId)).toEqual([kept]);
    stop();
  });

  it("drops a chat whose folder was deleted behind the app's back, and says so once", async () => {
    const chatId = await freshChat();
    const kept = await session(chatId, "Groceries", 1);
    await userSays(chatId, kept, "make me a grocery list", 1);
    const deleted = await session(chatId, "Taxes", 2);
    await userSays(chatId, deleted, "file my taxes", 2);
    const places = workspacePlaces();
    const arrivals = await startRecordArrivals({
      chatsDir: places.chatsDir,
      device: places.deviceId,
      services: deletingServices(),
    });
    const removed: string[] = [];
    const unsubscribe = publisher.subscribe("record.changed", (change) => {
      if (change.kind === "removed") {
        removed.push(change.id);
      }
    });
    const { first, next, stop } = await open();
    try {
      expect(first?.map((chat) => chat.sessionId)).toEqual([kept, deleted]);

      const gone = await chatFor(deleted);
      fs.rmSync(chatDir(gone), { force: true, recursive: true });
      await arrivals.look();

      expect((await next())?.map((chat) => chat.sessionId)).toEqual([kept]);
      expect(listChatIds()).not.toContain(gone);
      await arrivals.look();
      await chatGone(gone);
      expect(removed).toEqual([gone]);
    } finally {
      stop();
      unsubscribe();
      stopRecordArrivals();
    }
  });

  // A usage limit ends by time alone, which writes nothing, so the list
  // keeps a timer for the nearest end among its limited rows.
  describe("with a chat stopped at a usage limit", () => {
    const stoppedChat = async (responseBody?: object) => {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "hru");
      await userSays(chatId, sessionId, "hru", 1);
      await agentSays(chatId, sessionId, "", {
        error: spent(responseBody),
        minute: 2,
        providerConfigId: `config-${StoreId.newSessionId()}`,
      });
      return sessionId;
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      {
        body: {
          error: { resets_in_seconds: 3600, type: "usage_limit_reached" },
        },
        endsAt: at(2).getTime() + 3_600_000,
        name: "at the reset the provider named",
      },
      {
        body: undefined,
        endsAt: at(2).getTime() + 7 * DAY_MS,
        name: "a week on when no reset was named",
      },
    ])("sends the row idle $name", async ({ body, endsAt }) => {
      const sessionId = await stoppedChat(body);
      vi.setSystemTime(endsAt - 1000);
      const { events, first, next, stop } = await open();
      expect(first?.[0]).toMatchObject({
        status: "limited",
        stoppedFor: "usage",
      });

      await vi.advanceTimersByTimeAsync(999);
      expect(events).toHaveLength(1);

      const answer = next();
      await vi.advanceTimersByTimeAsync(1);
      expect(await answer).toMatchObject([{ sessionId, status: "idle" }]);
      expect(events.at(-1)).toMatchObject({ kind: "patch", removed: [] });
      stop();
    });

    it("clears its timer when no one follows the list", async () => {
      await stoppedChat();
      vi.setSystemTime(at(3));
      const { stop } = await open();
      expect(vi.getTimerCount()).toBe(1);

      stop();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it("says a chat is idle once its turn ends, which writes nothing", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "Here it is.", { minute: 2 });
    alive.value = new Set([sessionId]);
    const { first, next, stop } = await open();
    expect(first?.[0]?.status).toBe("working");

    alive.value = new Set();
    recordChanged(await chatFor(sessionId), "agent");

    expect((await next())?.[0]?.status).toBe("idle");
    stop();
  });

  // The quit leaves the chat a note naming the tasks it cut off, written as a
  // user message that starts no turn. A relaunch right after it must not read
  // it as a turn starting: nothing would run it.
  it("says the app closed on a chat's tasks on its first answer after a relaunch", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const chatId = await freshChat();
      const sessionId = await session(chatId, "Groceries", 1);
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "A task is on it.", { minute: 2 });
      const noteId = StoreId.newMessageId();
      const saved = await ChatWrites.saveMessageWithParts(
        {
          id: noteId,
          metadata: { createdAt: at(3), sessionId },
          parts: [
            {
              data: {
                events: [
                  {
                    ended: "The app closed while counting",
                    handle: "t1",
                    sessionId: StoreId.newSessionId(),
                    status: "done",
                    stoppedBy: "app",
                    title: "Count the lines",
                  },
                ],
              },
              metadata: partMetadata({ messageId: noteId, sessionId }),
              type: "data-taskEvent",
            },
          ],
          role: "user",
        },
        await chatFor(sessionId),
      );
      expect(saved.isOk()).toBe(true);

      vi.setSystemTime(at(3).getTime() + 5000);
      const { first, stop } = await open();
      stop();
      expect(first?.[0]).toMatchObject({
        status: "failed",
        stoppedFor: "closing",
        working: false,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("moves a row's apps when the workspace's apps change", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(
      chatId,
      sessionId,
      "file it in [Linear](instrument://app/linear)",
      1,
    );
    const { first, next, stop } = await open();
    // No apps yet: nothing is known, so nothing is filtered.
    expect(first?.[0]?.holds.apps).toEqual(["linear"]);

    await seedApp("drafts", {
      name: "Drafts",
      setup: {
        auth: { kind: "none" },
        package: "@agiletortoise/drafts-mcp-server",
        runtime: "node",
        type: "mcp-local",
      },
    });
    publisher.publish("app.updated", null);

    expect((await next())?.[0]?.holds.apps).toEqual([]);
    stop();
  });

  it("reads a rename and a star into the row", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const { next, stop } = await open();

    await renameChat(await chatFor(sessionId), "Weekly shop");
    expect((await next())?.[0]?.title).toBe("Weekly shop");
    await setChatStarred(await chatFor(sessionId), true);
    expect((await next())?.[0]?.starred).toBe(true);
    stop();
  });

  // A window paints the project from the click and keeps the paint until its
  // list reaches the revision the request answers with. A project removed
  // before the request lands files the chat under none, which writes nothing,
  // so the answer is the revision the list already stands at.
  it("answers a request for a row with the revision the row stands at, and sends nothing for one that changed nothing", async () => {
    expect(await refreshChatRow(ChatIdSchema.parse("chats-no-list"))).toBe(
      null,
    );
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const id = await chatFor(sessionId);
    const { events, next, stop } = await open();
    const [snapshot] = events;

    await setChatProject(id, "top_removed");
    recordChanged(id, "settings");
    expect(await refreshChatRow(id)).toEqual({
      epoch: snapshot?.epoch,
      rev: snapshot?.rev,
    });
    expect(await refreshChatRow(ChatIdSchema.parse("chats-not-there"))).toEqual(
      { epoch: snapshot?.epoch, rev: snapshot?.rev },
    );
    expect(await next()).toBeUndefined();

    await setChatStarred(id, true);
    const starredAt = await refreshChatRow(id);
    expect((await next())?.[0]?.starred).toBe(true);
    expect(starredAt).toEqual({
      epoch: snapshot?.epoch,
      rev: events.at(-1)?.rev,
    });
    expect(events).toHaveLength(2);
    stop();
  });

  it("reads a filed task's step into its chat's row, and sends nothing for a change no row shows", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    const child = await fileTask(sessionId);
    const { next, stop } = await open();

    recordChanged(await chatFor(sessionId), "settings");
    expect(await next()).toBeUndefined();

    running.value = [
      {
        chat: sessionId,
        step: "Checking the pantry",
        sessionId: child,
        title: "Grocery list",
        updatedAt: at(3).getTime(),
      },
    ];
    recordChanged(await chatFor(sessionId), "messages");
    expect((await next())?.[0]?.runningTasks).toEqual([
      { id: child, step: "Checking the pantry", title: "Grocery list" },
    ]);
    stop();
  });

  it("names the step a call still arriving says, over the written one", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "", {
      commands: ["task list"],
      finished: false,
      minute: 2,
    });
    alive.value = new Set([sessionId]);

    const messageId = StoreId.newMessageId();
    const live = chatRecords().live(await chatFor(sessionId), sessionId);
    live.setMessage({
      id: messageId,
      metadata: {
        createdAt: at(3),
        finishReason: "unknown",
        modelId: "glm-5.3-flash",
        providerId: "openai-compatible",
        sessionId,
      },
      role: "assistant",
    });
    live.setPart(
      SessionMessagePart.coerce({
        input: { activity: "Reading the list", command: "cat li" },
        metadata: {
          createdAt: at(3),
          id: StoreId.newPartId(),
          messageId,
          sessionId,
        },
        state: "input-streaming",
        toolCallId: "call-1",
        type: "tool-bash",
      }),
    );

    try {
      const [chat] = await listChats(workspace);

      expect(chat?.latest).toMatchObject({
        kind: "step",
        text: "Reading the list",
      });
    } finally {
      await live.clear();
    }
  });

  /** The chat's running turn, begun in memory as a reply starting at `minute`. */
  async function replyArriving(sessionId: StoreId.Session, minute: number) {
    const messageId = StoreId.newMessageId();
    const live = chatRecords().live(await chatFor(sessionId), sessionId);
    live.setMessage({
      id: messageId,
      metadata: {
        createdAt: at(minute),
        finishReason: "unknown",
        modelId: "glm-5.3-flash",
        providerId: "openai-compatible",
        sessionId,
      },
      role: "assistant",
    });
    const partId = StoreId.newPartId();
    const metadata = {
      createdAt: at(minute),
      id: partId,
      messageId,
      sessionId,
    };
    return {
      live,
      partId,
      says: (text: string) => {
        live.setPart(
          SessionMessagePart.coerce({ metadata, text, type: "text" }),
        );
      },
      types: (activity: string) => {
        live.setPart(
          SessionMessagePart.coerce({
            input: { activity, command: "cat li" },
            metadata: { ...metadata, id: StoreId.newPartId() },
            state: "input-streaming",
            toolCallId: "call-1",
            type: "tool-bash",
          }),
        );
      },
    };
  }

  it("sends nothing for a reply streaming in, which a working row does not show", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    await agentSays(chatId, sessionId, "On it.", { minute: 2 });
    alive.value = new Set([sessionId]);
    const { first, next, stop } = await open();
    expect(first?.[0]?.latest).toMatchObject({ kind: "reply", text: "On it." });

    const reply = await replyArriving(sessionId, 3);
    try {
      reply.says("Here is");
      await new Promise((resolve) => setTimeout(resolve, 150));
      reply.says("Here is your list");
      expect(await next(800)).toBeUndefined();
    } finally {
      stop();
      await reply.live.clear();
    }
  });

  it("moves a row to the step a call still arriving names", async () => {
    const chatId = await freshChat();
    const sessionId = await session(chatId, "Groceries");
    await userSays(chatId, sessionId, "make me a grocery list", 1);
    alive.value = new Set([sessionId]);
    const { next, stop } = await open();

    const reply = await replyArriving(sessionId, 2);
    try {
      reply.types("Reading the list");
      expect((await next(800))?.[0]?.latest).toMatchObject({
        kind: "step",
        text: "Reading the list",
      });
    } finally {
      stop();
      await reply.live.clear();
    }
  });

  it("puts what was said where a search finds it, until the chat is gone", async () => {
    const chatId = await freshChat();
    const places = workspacePlaces();
    usePlaces({
      workspaceDbFile: AbsolutePathSchema.parse(
        path.join(places.rootDir, "machine", "workspace.db"),
      ),
    });
    const said = (words: string) =>
      findMessages(words, { chatIds: new Set(listChatIds()), limit: 5 }).length;
    try {
      const sessionId = await session(chatId, "Groceries");
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "Get **heirloom** tomatoes.", {
        minute: 2,
      });
      await ChatWrites.saveMessageWithParts(
        createSystemMessage({
          agentName: "instrument",
          now: new Date(),
          sessionId,
          text: "Connected apps: a florist",
        }),
        await chatFor(sessionId),
      );
      const [chat] = await listChats(workspace);
      expect(
        ["grocery list", "heirloom tomatoes", "florist"].map(said),
      ).toEqual([1, 1, 0]);

      await chatGone(chat!.id);
      expect(
        findMessages("grocery list", {
          chatIds: new Set([chat!.id]),
          limit: 5,
        }),
      ).toEqual([]);

      // One that goes while its digest is being read is not put back.
      const goingSession = await session(chatId, "Errands");
      const going = await chatFor(goingSession);
      await agentSays(going, goingSession, "The parcel is here.", {
        minute: 3,
      });
      const turns = ChatReads.turns.bind(ChatReads);
      const read = vi.spyOn(ChatReads, "turns").mockImplementation((of) =>
        turns(of).map(async (answer) => {
          await chatGone(going);
          return answer;
        }),
      );
      await chatDigest(workspace, going, goingSession);
      expect(read).toHaveBeenCalled();
      read.mockRestore();
      expect(
        findMessages("parcel", { chatIds: new Set([going]), limit: 5 }),
      ).toEqual([]);
    } finally {
      closeWorkspaceDb();
    }
  });

  // A digest is derived for every record a turn writes, on the one thread that
  // serves every chat.
  it("takes the marks off no more words the longer a chat gets", async () => {
    const chatId = await freshChat();
    usePlaces({
      workspaceDbFile: AbsolutePathSchema.parse(
        path.join(workspacePlaces().rootDir, "machine", "workspace.db"),
      ),
    });
    try {
      const sessionId = await session(chatId, "Groceries");
      const chat = await chatFor(sessionId);
      const strips = async () => {
        vi.mocked(stripMarkdown).mockClear();
        await chatDigest(workspace, chat, sessionId);
        return vi.mocked(stripMarkdown).mock.calls.length;
      };
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await strips();

      const [first, ...later] = ["plums", "pears", "quinces", "medlars"];
      const oneReply = async (fruit = "") => {
        await agentSays(chatId, sessionId, `Add **ripe** ${fruit}.`);
        const onReply = await strips();
        await agentSays(chatId, sessionId, "", { commands: ["ls"] });
        return { onReply, onStep: await strips() };
      };
      const short = await oneReply(first);
      for (const fruit of later) {
        expect(await oneReply(fruit)).toEqual(short);
      }

      expect(
        ["grocery list", "ripe plums", "ripe medlars"].map(
          (words) =>
            findMessages(words, { chatIds: new Set([chat]), limit: 5 }).length,
        ),
      ).toEqual([1, 1, 1]);
    } finally {
      closeWorkspaceDb();
    }
  });

  // A crash mid-reply leaves the files as they were, so a digest kept under
  // their stamp is served at the next launch; one read from memory would show
  // words that were never written.
  it("keeps no digest of a reply still arriving", async () => {
    const chatId = await freshChat();
    const places = workspacePlaces();
    usePlaces({
      workspaceDbFile: AbsolutePathSchema.parse(
        path.join(places.rootDir, "machine", "workspace.db"),
      ),
    });
    try {
      const sessionId = await session(chatId, "Groceries");
      await userSays(chatId, sessionId, "make me a grocery list", 1);
      await agentSays(chatId, sessionId, "On it.", { minute: 2 });
      const reply = await replyArriving(sessionId, 3);
      reply.says("Half a reply");

      await listChats(workspace);
      // Gone from memory without a write, as a crash leaves it, and the
      // digest kept in memory dropped as a new launch has none: the digest
      // read next comes from the index, under the same stamp.
      reply.live.forget(reply.partId);
      bumpChatGeneration(chatId, sessionId);
      const [chat] = await listChats(workspace);

      expect(chat?.latest).toMatchObject({ kind: "reply", text: "On it." });
    } finally {
      closeWorkspaceDb();
    }
  });
});

describe("startChatListFile", () => {
  /** Puts a phone's `device.json` in the local copy, as the copier takes it in once the iPhone app wrote it. */
  const phoneArrives = () => {
    const phoneDir = path.join(
      runningDevicesFolder().devicesDir,
      "dev_P40NE111",
    );
    fs.mkdirSync(phoneDir, { recursive: true });
    fs.writeFileSync(
      path.join(phoneDir, "device.json"),
      JSON.stringify({ name: "iPhone", platform: "ios" }),
    );
  };

  /**
   * The file's writes, waited on rather than a clock: under load the reads
   * before a write can take longer than any wait sized for an idle machine.
   */
  const fileWrites = () => {
    let wake: (() => void) | undefined;
    return {
      onWrite: () => wake?.(),
      /** Answers once a write leaves `done` true. */
      until: async (done: () => boolean) => {
        while (!done()) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      },
    };
  };

  it("writes nothing until a phone has used the workspace, then writes at once", async () => {
    const chatId = await freshChat();
    const groceries = await session(chatId, "Groceries", 1);
    await userSays(chatId, groceries, "make me a grocery list", 1);
    const places = workspacePlaces();
    const file = path.join(
      runningDevicesFolder().devicesDir,
      places.deviceId,
      CHAT_LIST_FILE_NAME,
    );
    const controller = new AbortController();
    let phoneFound: (found: boolean) => void = () => undefined;
    const phone = new Promise<boolean>((resolve) => {
      phoneFound = resolve;
    });
    const writes = fileWrites();
    startChatListFile(createMockServices({ models: NO_MODELS, workspace }), {
      onWrite: writes.onWrite,
      signal: controller.signal,
      turnEndWriteMs: 10,
      whenPhone: () => phone,
      writeAfterMs: 60_000,
    });
    try {
      await listChats(workspace);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(fs.existsSync(file)).toBe(false);

      phoneFound(true);
      await writes.until(() => fs.existsSync(file));
    } finally {
      controller.abort();
    }
  });

  it("writes this device's chat list once it is read, and again once a row changes", async () => {
    const chatId = await freshChat();
    phoneArrives();
    const groceries = await session(chatId, "Groceries", 1);
    await userSays(chatId, groceries, "make me a grocery list", 1);
    const places = workspacePlaces();
    const file = path.join(
      runningDevicesFolder().devicesDir,
      places.deviceId,
      CHAT_LIST_FILE_NAME,
    );
    const read = () =>
      JSON.parse(fs.readFileSync(file, "utf8")) as {
        chats: Record<string, unknown>[];
        device: string;
        format: number;
      };
    const controller = new AbortController();
    const writes = fileWrites();
    startChatListFile(createMockServices({ models: NO_MODELS, workspace }), {
      onWrite: writes.onWrite,
      signal: controller.signal,
      writeAfterMs: 10,
    });
    try {
      await writes.until(() => fs.existsSync(file));
      const written = read();
      expect(written.format).toBe(1);
      expect(written.device).toBe(places.deviceId);
      expect(written.chats.map((chat) => chat.title)).toEqual(["Groceries"]);
      // What only a running process knows, and the opening message, stay out.
      expect(Object.keys(written.chats[0] ?? {})).not.toContain("firstAsk");
      expect(Object.keys(written.chats[0] ?? {})).not.toContain("working");

      const [chat] = await listChats(workspace);
      if (!chat) {
        throw new Error("The chat is not listed");
      }
      await setChatStarred(chat.id, true);
      await writes.until(() => read().chats[0]?.starred === true);
    } finally {
      controller.abort();
    }
  });

  it("writes a moment after a turn ends, without waiting out the wait between writes", async () => {
    const chatId = await freshChat();
    phoneArrives();
    const groceries = await session(chatId, "Groceries", 1);
    await userSays(chatId, groceries, "make me a grocery list", 1);
    const places = workspacePlaces();
    const file = path.join(
      runningDevicesFolder().devicesDir,
      places.deviceId,
      CHAT_LIST_FILE_NAME,
    );
    const starred = () =>
      (
        JSON.parse(fs.readFileSync(file, "utf8")) as {
          chats: { starred: boolean }[];
        }
      ).chats[0]?.starred;
    const controller = new AbortController();
    const writes = fileWrites();
    startChatListFile(createMockServices({ models: NO_MODELS, workspace }), {
      onWrite: writes.onWrite,
      signal: controller.signal,
      turnEndWriteMs: 10,
      writeAfterMs: 60_000,
    });
    try {
      await writes.until(() => fs.existsSync(file));
      const [chat] = await listChats(workspace);
      if (!chat) {
        throw new Error("The chat is not listed");
      }
      await setChatStarred(chat.id, true);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(starred()).toBe(false);

      publisher.publish("session.done", { id: chat.id, sessionId: groceries });
      await writes.until(() => starred() === true);
    } finally {
      controller.abort();
    }
  });
});

describe.skipIf(process.platform === "win32")(
  "with every record in the workspace folder stuck",
  { timeout: 60_000 },
  () => {
    it("lists chats, opens one and reads its image from this computer's copy, main never waiting", async () => {
      const placeholder = await freshChat();
      const places = workspacePlaces();
      const machineDir = places.workspaceMachineDir;
      // Where the app reads a chat from: this computer's copy of the records.
      usePlaces({
        chatsDir: AbsolutePathSchema.parse(
          localRecordsLayout(machineDir).chatsDir,
        ),
      });
      const sessionId = await session(placeholder, "Trip photos");
      const chatId = await chatFor(sessionId);
      await userSays(chatId, sessionId, "what is in this picture", 1);
      const local = chatDir(chatId);
      const image = blobName(Buffer.from("png"), "image/png");
      await writeBlob(local, image, Buffer.from("png"));
      const written = writingChatRecords();
      if (!written) {
        throw new Error("No records are in place");
      }
      await written.landed(chatId);
      const device = written.device;
      // As at a launch: records that have read no chat yet.
      const launched = new ChatRecords({
        app: "0.0.0-test",
        device,
        dirOf: chatDir,
        fsync: false,
      });
      installChatRecords(launched);
      onTestFinished(async () => {
        installChatRecords(written);
        await launched.dispose();
      });

      // The same chat in the workspace folder, each file one a read waits on
      // for good, as a stuck sync service leaves what it keeps in the cloud.
      const folderDataDir = workspaceLayout(places.rootDir).dataDir;
      const folderChat = path.join(
        folderDataDir,
        "chats",
        path.basename(local),
      );
      const stuck = [
        ...fs
          .readdirSync(local)
          .filter((name) => name.endsWith(".jsonl") || name.endsWith(".json")),
        path.join("blobs", image),
      ].map((name) => {
        const file = path.join(folderChat, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        return stuckFile(file);
      });
      fs.writeFileSync(path.join(folderDataDir, "workspace.json"), "{}");

      const copier = new CopierClient({
        connect: () =>
          spawnCopier({
            args: [
              "--import",
              "tsx",
              path.join(import.meta.dirname, "../local-records/copier-main.ts"),
            ],
            command: process.execPath,
            start: {
              device,
              folderDataDir,
              machineDir,
              workspaceDbFile: path.join(machineDir, "workspace.db"),
            },
          }),
        device,
        folderDataDir,
        machineDir,
        restartDelaysMs: [0],
      });
      // Main's own loop keeps time throughout.
      let latest = 0;
      let last = Date.now();
      const ticker = setInterval(() => {
        const now = Date.now();
        latest = Math.max(latest, now - last);
        last = now;
      }, 20);
      try {
        copier.start();
        await vi.waitFor(
          () => {
            expect(copier.status).toBeDefined();
          },
          { timeout: 20_000 },
        );

        expect((await listChats(workspace)).map((chat) => chat.id)).toEqual([
          chatId,
        ]);
        const history = await ChatReads.history({ chatId, sessionId });
        expect(
          history
            ._unsafeUnwrap()
            .messages.flatMap((message) =>
              message.parts.flatMap((part) =>
                part.type === "text" ? [part.text] : [],
              ),
            ),
        ).toEqual(["what is in this picture"]);
        expect((await readBlobPromptly(local, image, 1000)).toString()).toBe(
          "png",
        );
        expect(blobPath(local, image).startsWith(machineDir)).toBe(true);

        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(latest).toBeLessThan(200);
      } finally {
        clearInterval(ticker);
        copier.stop();
        for (const file of stuck) {
          file.release();
        }
      }
    });
  },
);
