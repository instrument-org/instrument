import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { withResolvers } from "radashi";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import { handleTaskCdpClient } from "../logic/server/routes/cdp-task-bridge";
import { type WorkspaceActorRef } from "../machines/workspace";
import { type WorkspaceRPCContext } from "../rpc/base";
import { publisher } from "../rpc/publisher";
import { activity } from "../rpc/routes/activity";
import { chatRoutes } from "../rpc/routes/chat";
import { chats } from "../rpc/routes/chats";
import { debug } from "../rpc/routes/debug";
import { message as messageRoutes } from "../rpc/routes/message";
import { window as windowRoutes } from "../rpc/routes/window";
import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { deviceAskOfTaskAsk, type TaskAsk } from "../schemas/task-ask";
import { markChat } from "../test/helpers/chat-marks";
import { chatFor } from "../test/helpers/chat-record";
import { chatTaskFor } from "../test/helpers/chat-task";
import { removeChatsDir } from "../test/helpers/remove-chats-dir";
import { capabilityRunner } from "../test/helpers/run-capability";
import { writeMessage } from "../test/helpers/told-history";
import { browserTargetOf } from "../types";
import { insertActivity } from "./activity/store";
import { type AppConnectionStatus } from "./apps/connection";
import { startAppEvents } from "./apps/events";
import { AppSlugSchema } from "./apps/manifest";
import { createMemoryAppsConfig } from "./apps/memory-config";
import { writeApp } from "./apps/store";
import { brokenLinksIn } from "./broken-links";
import { getChatInfo, getChatInfos } from "./chat-info";
import { chatGone } from "./chat-gone";
import { ChatWrites } from "./chat-writes";
import { recordPrint, recordQuestion, recordSignIn } from "./chat/asks";
import { branchChat } from "./chat/branch-chat";
import { chatPlaces } from "./chat/chat-for-agent";
import { nameKey, namesBeside } from "./chat/chat-name";
import { chatPageTabs } from "./chat/chat-page-tabs";
import { listChatIds } from "./chat/chat-records";
import { noteOpenedTab } from "./chat/chat-tabs";
import { chatById, listChats, renameChat } from "./chat/chats";
import { listChildTasks, sessionRole } from "./chat/children";
import { answerPrintedFile, driveOwedAsks } from "./chat/drive-asks";
import { leftOpenOf } from "./chat/left-open";
import { liveChatList } from "./chat/live-chat-list";
import { undoChatChanges } from "./chat/organize";
import { notePersonUsedTab } from "./chat/person-used-tabs";
import { askedWorkOn } from "./chat/running-on";
import { closeTabsOverCap } from "./chat/tab-cap";
import {
  answerAsksLeftHere,
  watchAsksLeftOpen,
  watchedAsks,
} from "./chat/tasks-elsewhere";
import { startVideoJobs } from "./chat/video-jobs";
import { wakeChatForApp } from "./chat/wake";
import { enqueueWake } from "./chat/wake-queue";
import { reapWorkDir } from "./chat/work-dir-reap";
import { settleSentDrafts } from "./drafts/send";
import { handoffNotesPath } from "./chat-dir-utils";
import { readHandoffNotes } from "./handoff-notes";
import { listInvalidChatFolders } from "./invalid-chat-folders";
import { newMessage } from "./new-message";
import { chatDir } from "./record-folders";
import { chatRecords } from "./records/chat-records";
import {
  startRecordArrivals,
  stopRecordArrivals,
} from "./records/take-arrivals";
import { DEVICE_B } from "./records/test-records";
import { listWorkingFiles } from "./working-files";
import {
  closeRecordsCopies,
  settleRecordsCopies,
} from "./local-records/held-copies";
import { closeWorkspaceDb } from "./workspace-db";
import { setWorkspaceActorRef } from "./workspace-actor-ref";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

/**
 * A deleted chat keeps its folder, so each of these would still find it there
 * if it looked for itself. All of them ask the index (`record-folders.ts`)
 * instead, and none may tell a deleted chat from one whose folder is gone,
 * but for a tab on it, which shows the conversation with a way to put it back.
 * Three chats with the same in them: one kept, one deleted, one whose folder
 * went.
 */

interface Made {
  id: ChatId;
  lastMessage: StoreId.Message;
  session: StoreId.Session;
  task: StoreId.Session;
  title: string;
}

const APP = "jam-swap";
const PRINTED = path.join(fs.realpathSync(os.tmpdir()), "labels.pdf");
const model = AIGatewayModelURI.Schema.parse(
  "openai/gpt-5?provider=openai&providerConfigId=test",
);
const workspaceRef = {
  getSnapshot: () => ({
    context: { chatsBeingTrashed: [], sessionRefsByChatId: new Map() },
  }),
  send: () => undefined,
} as unknown as WorkspaceActorRef;

let rootDir: string;
let kept: Made;
let deleted: Made;
let gone: Made;
let context: WorkspaceRPCContext;

beforeAll(async () => {
  rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "deleted-chat-readers-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    // The window: each chat's group has one page an agent of it opened.
    answerTabAsk: ({ action, chatId }) =>
      Promise.resolve(
        action.kind === "list" && chatId !== undefined
          ? {
              pages: [{ id: tabOf(chatId), title: "", url: "https://a.test/" }],
              requestId: "list",
              windows: [{ groups: [groupOfChats()] }],
            }
          : { requestId: action.kind },
      ),
    apps: createMemoryAppsConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    workFoldersDir: AbsolutePathSchema.parse(path.join(rootDir, "work", "w")),
    workspaceDbFile: AbsolutePathSchema.parse(
      path.join(rootDir, "workspace.db"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(rootDir, "machine"),
    ),
  });
  setWorkspaceActorRef(workspaceRef);
  startAppEvents(workspaceRef);
  context = { workspaceConfig: getWorkspaceConfig(), workspaceRef };
  await writeApp({
    guide: "",
    manifest: {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://jam-swap.example.com/mcp",
    },
    name: "Jam Swap",
    slug: AppSlugSchema.parse(APP),
  });
  await setAppStatus("needs-sign-in");

  kept = await makeChat("Label the damson jam");
  deleted = await makeChat("Label the quince jam");
  gone = await makeChat("Label the medlar jam");
  // Another computer deletes it, and its mark arrives here.
  const leftTheLists = withResolvers<void>();
  publisher.subscribe("record.changed", ({ id, kind }) => {
    if (id === deleted.id && kind === "removed") {
      leftTheLists.resolve();
    }
  });
  await markChat(chatDir(deleted.id), "delete");
  await startRecordArrivals({
    chatsDir: getWorkspaceConfig().chatsDir,
    device: getWorkspaceConfig().deviceId,
  });
  await leftTheLists.promise;
  stopRecordArrivals();
  fs.rmSync(chatDir(gone.id), { force: true, recursive: true });
  await chatGone(gone.id);
}, 60_000);

afterAll(async () => {
  // Files still being sent open the database again.
  await settleRecordsCopies();
  closeRecordsCopies();
  closeWorkspaceDb();
  await removeChatsDir(rootDir);
});

const tabs = new Map<ChatId, StoreId.Tab>();

/** The page tab open beside a chat. */
function tabOf(chatId: ChatId): StoreId.Tab {
  const tab = tabs.get(chatId) ?? StoreId.newTabId();
  tabs.set(chatId, tab);
  return tab;
}

/** A tab group with a tab on each chat. */
function groupOfChats() {
  return {
    focused: 0,
    group: { id: "group:chats" },
    sides: [
      {
        tabs: [kept, deleted, gone].map(({ id }) => ({
          address: `instrument://chat/${id}`,
          id: `chat-tab-of-${id}`,
          kind: "chat" as const,
          title: "",
        })),
      },
    ],
    title: "Labels",
  };
}

async function setAppStatus(status: AppConnectionStatus) {
  await getWorkspaceConfig().apps.connections.set(APP, {
    status,
    updatedAt: Date.now(),
  });
}

/** A chat with one of everything the readers read. */
async function makeChat(title: string): Promise<Made> {
  const session = StoreId.newSessionId();
  const id = await chatFor(session);
  await renameChat(id, title);
  (
    await ChatWrites.saveMessage(
      {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: new Date(),
          fromDraft: draftOf(id),
          sessionId: session,
        },
        role: "user",
      },
      id,
    )
  )._unsafeUnwrap();
  await writeMessage(id, session, "user", [
    { text: "Print the labels, then ask which shelf.", type: "text" },
    {
      data: {
        focused: 0,
        group: { id: "group:1" },
        sides: [
          {
            tabs: [
              {
                address: "https://a.test/",
                id: tabOf(id),
                kind: "website",
                title: "Labels",
              },
            ],
          },
        ],
      },
      type: "data-groupLayout",
    },
  ]);
  const task = await chatTaskFor(id, { title: "Count the lids" });
  const partId = StoreId.newPartId();
  const lastMessage = await writeMessage(id, session, "assistant", [
    { text: "The labels are at the printer.", type: "text" },
  ]);

  // What another computer asked of this one, what this one took, and what
  // this one asked of the other.
  const from = getWorkspaceConfig().deviceId;
  const here = chatRecords().device;
  const forkedAt = lastMessage;
  await askTask(id, session, {
    ask: "asked",
    device: here,
    forkedAt,
    from: DEVICE_B,
  });
  await askTask(id, session, {
    ask: "asking",
    device: DEVICE_B,
    forkedAt,
    from,
  });
  const turn = StoreId.newSessionId();
  const asked = await ChatWrites.deviceAsk(id, session, {
    at: new Date(),
    device: here,
    from: DEVICE_B,
    id: turn,
    kind: "turn",
    turn: { message: lastMessage },
  });
  asked._unsafeUnwrap();
  (
    await ChatWrites.deviceAnswer(id, session, { ask: turn, result: "taken" })
  )._unsafeUnwrap();

  // Cards of this computer's still up.
  const asker = { chatId: id, sessionId: session, signal: undefined };
  await recordPrint(asker, {
    file: PRINTED,
    pageCount: 1,
    settings: { copies: 1, printer: "Pantry" },
  });
  await recordSignIn(
    { ...asker, messageId: lastMessage, partId },
    [{ name: "Jam Swap", slug: APP }],
    undefined,
  );
  await recordQuestion(
    { ...asker, messageId: lastMessage, partId: StoreId.newPartId() },
    [
      {
        choices: [{ label: "Top" }, { label: "Bottom" }],
        header: "Shelf",
        question: "Which shelf?",
      },
    ],
    { held: true },
  );

  await noteOpenedTab(id, browserTargetOf(tabOf(id)), session);
  const notes = handoffNotesPath(chatDir(id), session, from);
  fs.mkdirSync(path.dirname(notes), { recursive: true });
  fs.writeFileSync(notes, "The lids are in the shed.");
  fs.mkdirSync(workFolder(id), { recursive: true });
  fs.writeFileSync(path.join(workFolder(id), "labels.csv"), "damson,12");
  insertActivity({
    chatId: id,
    kind: "decision",
    purpose: "chat-title",
    startedAt: Date.now(),
    status: "finished",
  });
  return { id, lastMessage, session, task, title };
}

async function askTask(
  chatId: ChatId,
  session: StoreId.Session,
  fields: Pick<TaskAsk, "ask" | "device" | "forkedAt" | "from">,
) {
  const asked = await ChatWrites.deviceAsk(
    chatId,
    session,
    deviceAskOfTaskAsk({
      ...fields,
      at: new Date(),
      brief: "Sterilize the jars.",
      handle: "t2",
      id: StoreId.newSessionId(),
      status: "pending",
      title: "Sterilize the jars",
    }),
  );
  asked._unsafeUnwrap();
}

/** The draft a chat's first message was sent from. */
function draftOf(id: ChatId) {
  return `draft-of-${id}`;
}

function workFolder(id: ChatId) {
  return path.join(getWorkspaceConfig().workFoldersDir, id);
}

function scopeOf({ id, session }: Made) {
  return { chatId: id, role: "chat" as const, sessionId: session };
}

/** What a reader says of a chat, what it threw included, with the chat's own names left out. */
async function answerAbout(
  { id, lastMessage, session, task, title }: Made,
  answer: () => unknown,
): Promise<string> {
  let said: string;
  try {
    said = JSON.stringify(await answer()) ?? "nothing";
  } catch (error) {
    said = `threw ${String(error)}`;
  }
  for (const own of [id, lastMessage, session, tabOf(id), task, title]) {
    said = said.replaceAll(own, "its own");
  }
  return said;
}

/** Whether a window hears an ask of its tabs made in the chat. */
async function asksHeardInWindow(id: ChatId): Promise<string[]> {
  const stop = new AbortController();
  const heard: string[] = [];
  const events = await call(windowRoutes.events.tab, undefined, {
    context,
    signal: stop.signal,
  });
  const listening = (async () => {
    for await (const { requestId } of events) {
      heard.push(requestId);
      if (requestId === "last") {
        return;
      }
    }
  })();
  // Hears nothing until it is read from.
  await new Promise(setImmediate);
  const action = { kind: "list" } as const;
  publisher.publish("window.tab", { action, id, requestId: "asked" });
  publisher.publish("window.tab", { action, id: kept.id, requestId: "last" });
  await listening;
  stop.abort();
  return heard;
}

/** The tabs a session's agent-browser is told it has. */
async function targetsOf({ id, session }: Made): Promise<unknown> {
  const heard: ((data: unknown) => void)[] = [];
  const answered = withResolvers<unknown>();
  // Stands in for the socket: the bridge listens on it and sends to it.
  const socket = {
    on: (event: string, listener: (data: unknown) => void) => {
      if (event === "message") {
        heard.push(listener);
      }
    },
    readyState: WebSocket.OPEN,
    send: (data: string) => {
      const frame = JSON.parse(data) as { id?: number };
      if (frame.id === 1) {
        answered.resolve(frame);
      }
    },
  } as unknown as WebSocket;
  handleTaskCdpClient(
    socket,
    { chatId: id, sessionId: session },
    { ...getWorkspaceConfig(), captureException: answered.reject },
    workspaceRef,
  );
  const ask = JSON.stringify({ id: 1, method: "Target.getTargets" });
  for (const listener of heard) {
    listener(Buffer.from(ask));
  }
  return answered.promise;
}

/** A video the app closed on once it was made, for the chat to be told of. */
function madeVideoOf({ id, session }: Made) {
  const part = StoreId.newPartId();
  const made = { connection: "Grok", name: "Grok Video" };
  return [
    part,
    {
      askedAt: Date.now(),
      chatId: id,
      label: "The shelves",
      model: made,
      modelId: "grok-video",
      operation: { requestId: "job-1" },
      outcome: { id: part, model: made, path: "shelves.mp4", status: "made" },
      path: { resolved: "/work/shelves", shown: "shelves" },
      providerConfigId: "grok",
      providerType: "x-ai",
      sessionId: session,
    },
  ];
}

describe("a deleted chat", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["chat/chat-records", () => Promise.resolve(listChatIds())],
    ["chat/chats", listChats],
    [
      "chat/live-chat-list",
      async () => {
        const stop = new AbortController();
        for await (const rows of liveChatList(stop.signal)) {
          stop.abort();
          return rows;
        }
        return [];
      },
    ],
    [
      "chat-info",
      () => getChatInfos({ direction: "desc", sortBy: "updatedAt" }),
    ],
    ["working-files", () => listWorkingFiles()],
    [
      "capabilities/chats",
      () => capabilityRunner("chats", "list")(["--all"], scopeOf(kept)),
    ],
    ["chat/running-on", () => askedWorkOn(chatRecords().device)],
    [
      "chat/tasks-elsewhere",
      async () => {
        await watchAsksLeftOpen();
        return watchedAsks();
      },
    ],
  ])("is not in the list %s gives", async (_reader, list) => {
    const listed = JSON.stringify(await list());

    expect(listed).toContain(kept.id);
    expect(listed).not.toContain(deleted.id);
  });

  /** What each reader says of one chat, by its id. */
  const byId: [string, (chat: Made) => unknown][] = [
    ["chat/chats", ({ id }) => chatById(id)],
    ["chat-info", ({ id }) => getChatInfo(id)],
    ["rpc/routes/chats", ({ id }) => call(chats.byId, { id }, { context })],
    [
      "rpc/routes/activity",
      ({ id }) =>
        call(
          activity.list,
          {
            filter: { origin: [`chat:${id}`] },
            limit: 1,
            offset: 0,
            sort: { column: "startedAt", direction: "desc" },
          },
          { context },
        ).then(([row]) => row?.chatTitle),
    ],
    [
      "capabilities/chats",
      ({ id }) =>
        capabilityRunner("chats", "rename")(
          [id, "Label the jam"],
          scopeOf(kept),
        ),
    ],
    [
      "capabilities/window",
      async ({ id }) => {
        const list = capabilityRunner("window", "list");
        const said = JSON.stringify(await list(["--all"], scopeOf(kept)));
        const line = said
          .split("\\n")
          .find((each) => each.includes(`chat-tab-of-${id}`));
        expect(line).toBeDefined();
        return line;
      },
    ],
    [
      "chat/branch-chat",
      ({ id, lastMessage }) => branchChat({ chatId: id, upTo: lastMessage }),
    ],
    ["chat/chat-for-agent", ({ id }) => chatPlaces(id)],
    [
      "broken-links",
      ({ id }) =>
        brokenLinksIn({
          chatId: kept.id,
          text: `[The jam](instrument://chat/${id})`,
        }),
    ],
    [
      "chat/organize",
      async ({ id, title }) =>
        undoChatChanges([
          {
            after: (await chatById(id))?.title ?? title,
            before: title,
            chat: id,
            field: "title",
          },
        ]).then(({ undone }) => undone),
    ],
    ["chat/children (role)", ({ id, session }) => sessionRole(id, session)],
    ["chat/left-open", ({ id }) => leftOpenOf(id)],
    ["chat/tab-cap", ({ id }) => closeTabsOverCap(id)],
    [
      "chat/chat-tabs",
      ({ id, session }) =>
        noteOpenedTab(id, browserTargetOf(tabOf(id)), session),
    ],
    ["chat/chat-page-tabs", ({ id }) => chatPageTabs(id)],
    ["handoff-notes", ({ id, session }) => readHandoffNotes(id, session)],
    [
      "new-message",
      ({ id, session }) =>
        newMessage({
          chatId: id,
          modelURI: model,
          prompt: "And the lids?",
          sessionId: session,
        }),
    ],
    [
      "rpc/routes/debug",
      ({ id, session }) =>
        call(
          debug.runBash,
          { chatId: id, command: "cat labels.csv", sessionId: session },
          { context },
        ).then(({ stdout }) => stdout),
    ],
    [
      "rpc/routes/chat/export",
      ({ id }) => call(chatRoutes.markdown, { id }, { context }),
    ],
    ["rpc/routes/window", ({ id }) => asksHeardInWindow(id)],
    ["logic/server/routes/cdp-task-bridge", targetsOf],
  ];

  it.each(byId)("is as one whose folder is gone to %s", async (_, ask) => {
    const answers: string[] = [];
    for (const chat of [kept, deleted, gone]) {
      answers.push(await answerAbout(chat, () => ask(chat)));
    }

    expect(answers[1]).toBe(answers[2]);
    expect(answers[0]).not.toBe(answers[2]);
  });

  it("has its conversation, tasks and state read by a tab on it", async () => {
    const { id, session, task } = deleted;

    const messages = await call(
      messageRoutes.list,
      { id, sessionId: session },
      { context },
    );
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "user",
      "assistant",
    ]);
    expect((await listChildTasks(id)).map((each) => each.id)).toEqual([task]);
    await expect(
      call(chatRoutes.state, { id }, { context }),
    ).resolves.toMatchObject({ ratedReplies: {} });
  });

  /** The names and bytes of all a chat has: its records and its work folder. */
  function filesOf({ id }: Made): string {
    return [path.join(getWorkspaceConfig().chatsDir, id), workFolder(id)]
      .flatMap((dir) =>
        fs.readdirSync(dir, { recursive: true, withFileTypes: true }),
      )
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .toSorted()
      .map((file) => `${file} ${fs.readFileSync(file, "utf8")}`)
      .join("\n");
  }

  it.each<[string, () => Promise<unknown>]>([
    [
      "chat/wake",
      () =>
        toBoth(({ id }) =>
          wakeChatForApp(
            [{ event: "connected", name: "Jam Swap", slug: APP }],
            workspaceRef,
            id,
            { quiet: true },
          ),
        ),
    ],
    [
      "chat/wake-queue",
      // Not waited for: with no model to start a turn with, it goes on trying.
      () =>
        toBoth(({ id }) => {
          void enqueueWake({
            chatId: id,
            debounceMs: 0,
            part: { data: { events: [] }, type: "data-taskEvent" },
            workspaceRef,
          });
          return Promise.resolve();
        }),
    ],
    [
      "chat/person-used-tabs",
      () =>
        toBoth(({ id }) => {
          notePersonUsedTab(browserTargetOf(tabOf(id)), () => id);
          return Promise.resolve();
        }),
    ],
    ["chat/drive-asks (at launch)", () => driveOwedAsks(workspaceRef)],
    [
      "chat/drive-asks (a file printed)",
      () => answerPrintedFile(AbsolutePathSchema.parse(PRINTED), workspaceRef),
    ],
    [
      "apps/events",
      async () => {
        await setAppStatus("declined");
        publisher.publish("app.event", {
          event: "declined",
          name: "Jam Swap",
          slug: APP,
        });
      },
    ],
    [
      "chat/video-jobs",
      async () => {
        await fs.promises.writeFile(
          path.join(rootDir, "machine", "video-jobs.json"),
          JSON.stringify(Object.fromEntries([deleted, kept].map(madeVideoOf))),
        );
        await startVideoJobs({ checkMs: () => 0, tries: 1, wakeMs: 0 });
      },
    ],
    [
      "chat/tasks-elsewhere",
      () =>
        answerAsksLeftHere({
          failTurn: () => Promise.resolve(),
          runTurn: () => Promise.resolve(),
          startTask: (chatId, _session, { id }) =>
            chatTaskFor(chatId, { sessionId: id }),
          stop: () => Promise.resolve(),
          stoppable: () => Promise.resolve(false),
          turnModel: () => Promise.resolve(undefined),
        }),
    ],
  ])("is left as it is by %s", async (_reader, act) => {
    const before = { deleted: filesOf(deleted), kept: filesOf(kept) };

    await act();

    await vi.waitFor(() => expect(filesOf(kept)).not.toBe(before.kept));
    expect(filesOf(deleted)).toBe(before.deleted);
  });

  /** The deleted one first, so what it wrote would be there by the time the kept one's is. */
  function toBoth(act: (chat: Made) => Promise<unknown>) {
    return Promise.all([deleted, kept].map(act));
  }

  it("leaves its name for another chat to take", async () => {
    const { taken } = await namesBeside(gone.id);

    expect(taken).toContain(nameKey(kept.title));
    expect(taken).not.toContain(nameKey(deleted.title));
  });

  it("is no folder the app cannot read", async () => {
    expect(await listInvalidChatFolders()).toEqual([]);
  });

  it("still says a draft sent into it was sent", async () => {
    const settled = await settleSentDrafts({
      chatsDir: getWorkspaceConfig().chatsDir,
      deviceId: getWorkspaceConfig().deviceId,
      drafts: [
        {
          chatId: deleted.id,
          id: draftOf(deleted.id),
          isOnItsWay: true,
          updatedAt: Date.now(),
        },
      ],
    });

    expect(settled.finished).toEqual([draftOf(deleted.id)]);
  });

  it("keeps its work folder when the app clears empty ones", () => {
    for (const { id } of [deleted, kept]) {
      fs.rmSync(path.join(workFolder(id), "labels.csv"));
      reapWorkDir(id, workspaceRef);
    }

    expect(fs.existsSync(workFolder(kept.id))).toBe(false);
    expect(fs.existsSync(workFolder(deleted.id))).toBe(true);
  });
});
