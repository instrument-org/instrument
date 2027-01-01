import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { createMemoryAppsConfig } from "../apps/memory-config";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { chatAddressOf } from "@instrument-org/shared";
import { errAsync } from "neverthrow";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { actionLog } from "../actions/log";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { tabsAnswering } from "../../test/helpers/answer-tabs";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { beginChatChangeTracking, consumeChatChanges } from "../chat-changes";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { type ChatActivity } from "../chat/activity";
import {
  chatById,
  chatRecordTitle,
  listChats,
  markChatUnread,
} from "../chat/chats";
import { startsTurn } from "../chat/starts-turn";
import { takeMessageSlot, takeNewChatSlot } from "../chat/message-cap";
import { UNATTENDED_MESSAGE_CAP } from "../chat/unattended-messages";
import { chatModelURI, setChatModel } from "../chat-settings";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { recordAsk } from "../chat/asks";
import { openAsks } from "../chat/open-asks";
import { undoChatChanges } from "../chat/organize";
import { createProject } from "../chat/projects";
import { createLocalBashEnv } from "../create-bash-env";
import { newMessage } from "../new-message";
import { chatReach } from "../permissions/chat-rules";
import { TypedError } from "../errors";
import { chatDir, sessionOfChat } from "../record-folders";
import { recordChanged } from "../record-changes";
import { chatRecords } from "../records/chat-records";
import { logFileName } from "../records/file-names";
import { RECORD_FORMAT } from "../records/record";
import {
  assistantMessage,
  DEVICE_B,
  messageRecord,
  partRecord,
  textPart,
  toolPart,
  userMessage,
} from "../records/test-records";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../setup-changes";
import { type ChatMessageSent } from "../../schemas/chat-message-sent";
import { withChatMessagesSent } from "../shell-commands/chat-messages-sent";
import { withTurnContext } from "../turn-context";
import { shellPath } from "../shell-path";
import { localRecordsLayout } from "../local-records/local-layout";
import { writeDeviceFile } from "../records/device-file";
import { studioIs } from "../../test/helpers/other-computer";
import { readDismissals } from "../dismissals";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { type TabHost } from "../tab-host";
import { workspacePlaces } from "../workspace-places";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";
import { type ModelAccess } from "../model-access/model-access";
import { changeChatSchedule } from "../schedule/change-schedule";
import { NO_MODELS } from "../../test/helpers/no-models";

const apps = createMemoryAppsConfig();
const browser = createStubBrowserConfig();
let tabHost: TabHost;
let models: ModelAccess;

const running = vi.hoisted(() => {
  const value: ChatActivity["running"] = [];
  return { value };
});
/** What the workspace was asked; a stop ends the work it names. */
const sent = vi.hoisted(() => ({ value: [] as unknown[] }));
/** Each chat whose tabs were closed, and the app's tabs they were closed in. */
const closedTabs = vi.hoisted(() => ({
  value: [] as { chatId: ChatId; tabHost: Pick<TabHost, "tabs"> }[],
}));
/** How many tabs each chat's close closes. */
const tabsOf = vi.hoisted(() => ({ value: new Map<string, number>() }));

/** The computer whose turn of a chat is under way, where a test says one is. */
const turnElsewhere = vi.hoisted(() => ({
  value: undefined as string | undefined,
}));
vi.mock(import("../chat/open-elsewhere"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    openTurnsElsewhere: (...args) =>
      turnElsewhere.value === undefined
        ? actual.openTurnsElsewhere(...args)
        : Promise.resolve([
            { computer: { name: turnElsewhere.value } } as never,
          ]),
  };
});

// Which tasks are at work is the workspace's to say, so it is a dial here.
vi.mock(import("../chat/activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  isWorking: (_workspace: unknown, chatId: ChatId) =>
    running.value.some((task) => task.chat === sessionOfChat(chatId)),
  chatActivity: (_workspace: unknown, chatId: ChatId) =>
    Promise.resolve({
      running: running.value.filter(
        (task) => task.chat === sessionOfChat(chatId),
      ),
    }),
}));
// No session has a live agent here.
const workspace = recordingWorkspace({
  state: { sessionRefsByChatId: { get: () => [] } },
  onCall: (event) => {
    sent.value.push(event);
    if (event.type === "stopSessions") {
      running.value = running.value.filter(
        (task) => task.chat !== sessionOfChat(event.value.id),
      );
    }
  },
});
vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () =>
    Promise.resolve({ ok: true, value: createMockAIGatewayModel() }) as never,
}));
/** The runs asked for now, and whether one starts. */
const runNow = vi.hoisted(() => ({ asked: [] as string[], starts: true }));
vi.mock(import("../schedule/run-schedules"), async (importOriginal) => ({
  ...(await importOriginal()),
  runScheduledChatNow: (chatId) => {
    runNow.asked.push(chatId);
    return Promise.resolve(runNow.starts);
  },
}));
// Closing a chat's tabs asks the window, which a test has none of.
vi.mock(import("../chat/tab-cap"), async (importOriginal) => ({
  ...(await importOriginal()),
  closeChatTabs: ({ chatId, tabHost: closedIn }) => {
    closedTabs.value.push({ chatId, tabHost: closedIn });
    return {
      closed: Promise.resolve(tabsOf.value.get(chatId) ?? 0),
      done: Promise.resolve(),
    };
  },
}));

// The action log, a fresh one in each test's machine folder, on the test's
// clock: the app's keeps the folder and clock it first started with.
vi.mock(import("../actions/log"), async (importOriginal) => {
  const actual = await importOriginal();
  const places = await import("../workspace-places");
  const logs = new Map<string, InstanceType<typeof actual.ActionLog>>();
  return {
    ...actual,
    actionLog: () => {
      const dir = actual.actionsDir(
        places.workspacePlaces().workspaceMachineDir,
      );
      const log =
        logs.get(dir) ?? new actual.ActionLog(dir, { now: () => Date.now() });
      logs.set(dir, log);
      return log;
    },
  };
});

const at = (minute: number) => new Date(Date.UTC(2026, 8, 16, 12, minute));

let counter = 0;
const roots: string[] = [];
/** The chat whose agent runs the commands, and its session. */
let own: { chatId: ChatId; sessionId: StoreId.Session };

/** A chat with one message from the person, named by its folder. */
async function chat(name: string, title: string, minute: number) {
  // Each chat's stamps are its minute's, so the list's order and days hold.
  vi.useFakeTimers({ now: at(minute), toFake: ["Date"] });
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId, ChatIdSchema.parse(name), {
    createdAt: at(minute),
  });
  await ChatWrites.startSession(chatId, {
    createdAt: at(minute),
    id: sessionId,
  });
  await ChatWrites.setting(chatId, sessionId, {
    field: "title",
    value: { auto: true, text: title },
  });
  const messageId = StoreId.newMessageId();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      metadata: { createdAt: at(minute), sessionId },
      id: messageId,
      parts: [
        {
          metadata: {
            createdAt: at(minute),
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text: `about ${name}`,
          type: "text",
        },
      ],
      role: "user",
    },
    chatId,
  );
  expect(saved.isOk()).toBe(true);
  return { chatId, sessionId };
}

/** The agent's words in a chat, after the person's. */
async function reply(chatId: ChatId, text: string) {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    throw new Error(`no session of ${chatId}`);
  }
  const messageId = StoreId.newMessageId();
  const saved = await ChatWrites.saveMessageWithParts(
    {
      metadata: {
        createdAt: at(4),
        finishReason: "stop",
        finishedAt: at(4),
        modelId: "maker/model",
        providerId: "test",
        sessionId,
      },
      id: messageId,
      parts: [
        {
          metadata: {
            createdAt: at(4),
            id: StoreId.newPartId(),
            messageId,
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
  expect(saved.isOk()).toBe(true);
}

beforeEach(async () => {
  running.value = [];
  closedTabs.value = [];
  tabsOf.value = new Map();
  tabHost = {};
  models = NO_MODELS;
  sent.value = [];
  turnElsewhere.value = undefined;
  createMockChatConfig(
    ChatIdSchema.parse(`chats-command-${Date.now()}-${(counter += 1)}`),
  );
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chats-command-"));
  roots.push(root);
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, ".machine")),
  });
  await chat("lisbon", "Trip to Lisbon", 1);
  await chat("porto", "Untitled chat 2", 2);
  await chat("groceries", "Groceries for the week", 3);
  own = await chat("organizer", "Tidy up my chats", 9);
});

afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

/** Runs commands in the organizer's shell as one turn, and answers what the turn changed. */
async function turn(...commands: string[]) {
  const key = { id: own.chatId, sessionId: own.sessionId };
  beginSetupChangeTracking(key);
  beginChatChangeTracking(key);
  const bash = await createLocalBashEnv({
    ...own,
    role: "chat",
    services: createMockServices({
      models,
      ...NO_APP,
      preferences: PERSON_ALLOWS,
      apps,
      browser,
      tabHost,
      workspace,
    }),
  });
  const results = [];
  for (const command of commands) {
    results.push(await withTurnContext(key, () => bash.exec(command)));
  }
  const changes = consumeChatChanges(key);
  await consumeSetupChanges(apps, key);
  return { changes, results };
}

async function one(command: string) {
  const { changes, results } = await turn(command);
  const [result] = results;
  return {
    changes,
    exitCode: result?.exitCode,
    stderr: result?.stderr,
    stdout: result?.stdout,
  };
}

describe("instrument chats list", () => {
  it("lists the chats newest first, each by id, day, project and title", async () => {
    const travel = await createProject({ name: "Travel" });
    await one(`instrument chats project Travel lisbon`);
    expect(travel.name).toBe("Travel");
    expect((await one("instrument chats list")).stdout).toMatchInlineSnapshot(
      `
      "4 chats, liveliest first (id, began, last active, title, where it stands, latest line):
        organizer  2026-09-16  2026-09-16  Tidy up my chats  (this chat)
        groceries  2026-09-16  2026-09-16  Groceries for the week
        porto  2026-09-16  2026-09-16  about porto  (unnamed)
        lisbon  2026-09-16  2026-09-16  [Travel]  Trip to Lisbon
      No window is open on this computer, so none of them is open in a tab.
      "
    `,
    );
  });

  it("narrows to a project, to the archived, and to the unnamed", async () => {
    await createProject({ name: "Travel" });
    await turn(
      "instrument chats project travel lisbon porto",
      "instrument chats archive groceries",
    );
    expect((await one("instrument chats list --project Travel")).stdout)
      .toMatchInlineSnapshot(`
        "2 chats, liveliest first (id, began, last active, title, where it stands, latest line):
          porto  2026-09-16  2026-09-16  [Travel]  about porto  (unnamed)
          lisbon  2026-09-16  2026-09-16  [Travel]  Trip to Lisbon
        No window is open on this computer, so none of them is open in a tab.
        "
      `);
    expect((await one("instrument chats list --archived")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, liveliest first (id, began, last active, title, where it stands, latest line):
          groceries  2026-09-16  2026-09-16  Groceries for the week
        No window is open on this computer, so none of them is open in a tab.
        "
      `);
    expect((await one("instrument chats list --unnamed")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, liveliest first (id, began, last active, title, where it stands, latest line):
          porto  2026-09-16  2026-09-16  [Travel]  about porto  (unnamed)
        No window is open on this computer, so none of them is open in a tab.
        "
      `);
    expect((await one("instrument chats list --project none")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, liveliest first (id, began, last active, title, where it stands, latest line):
          organizer  2026-09-16  2026-09-16  Tidy up my chats  (this chat)
        No window is open on this computer, so none of them is open in a tab.
        "
      `);
  });

  it("says which are unread, waiting or working, with the line each row shows", async () => {
    const lisbon = ChatIdSchema.parse("lisbon");
    const groceries = ChatIdSchema.parse("groceries");
    await reply(lisbon, "The castle **first**, then Belém.\n\nBook ahead.");
    await markChatUnread(lisbon, { byUser: false });
    running.value = [
      {
        chat: sessionOfChat(groceries),
        sessionId: StoreId.newSessionId(),
        step: "Comparing prices",
        title: "Find the cheapest store",
        updatedAt: at(4).getTime(),
      },
    ];
    const porto = ChatIdSchema.parse("porto");
    const portoSession = sessionOfChat(porto);
    if (!portoSession) {
      throw new Error("no session of porto");
    }
    vi.setSystemTime(at(5));
    await recordAsk(
      {
        chatId: porto,
        reason: "The timetable needs your account.",
        sessionId: portoSession,
        title: "Log in to the railway",
        signal: undefined,
      },
      "page",
      "tab_1",
      { page: { title: "Railway", url: "https://rail.example.com/" } },
    );
    expect((await one("instrument chats list")).stdout).toMatchInlineSnapshot(`
      "4 chats, liveliest first (id, began, last active, title, where it stands, latest line):
        groceries  2026-09-16  2026-09-16  Groceries for the week  (working)  latest: Comparing prices
        lisbon  2026-09-16  2026-09-16  Trip to Lisbon  (unread)  latest: The castle first, then Belém.
        organizer  2026-09-16  2026-09-16  Tidy up my chats  (this chat)
        porto  2026-09-16  2026-09-16  about porto  (unnamed)  (waiting on the user)  latest: Log in to the railway
      No window is open on this computer, so none of them is open in a tab.
      "
    `);
    expect((await one("instrument chats list --unread")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, liveliest first (id, began, last active, title, where it stands, latest line):
          lisbon  2026-09-16  2026-09-16  Trip to Lisbon  (unread)  latest: The castle first, then Belém.
        No window is open on this computer, so none of them is open in a tab.
        "
      `);
    expect((await one("instrument chats list --working --waiting")).stdout)
      .toMatchInlineSnapshot(`
        "2 chats, liveliest first (id, began, last active, title, where it stands, latest line):
          groceries  2026-09-16  2026-09-16  Groceries for the week  (working)  latest: Comparing prices
          porto  2026-09-16  2026-09-16  about porto  (unnamed)  (waiting on the user)  latest: Log in to the railway
        No window is open on this computer, so none of them is open in a tab.
        "
      `);
    const listed = z
      .object({ chats: z.array(z.record(z.string(), z.unknown())) })
      .parse(
        JSON.parse((await one("instrument chats list --json")).stdout ?? ""),
      ).chats;
    expect(listed.find((each) => each["id"] === "lisbon"))
      .toMatchInlineSnapshot(`
        {
          "archived": false,
          "began": "2026-09-16",
          "id": "lisbon",
          "last_activity": "2026-09-16",
          "latest": "The castle first, then Belém.",
          "named": true,
          "on_screen": false,
          "open": false,
          "starred": false,
          "status": "idle",
          "title": "Trip to Lisbon",
          "unread": true,
          "working": false,
        }
      `);
    expect(listed.find((each) => each["id"] === "groceries"))
      .toMatchInlineSnapshot(`
        {
          "archived": false,
          "began": "2026-09-16",
          "id": "groceries",
          "last_activity": "2026-09-16",
          "latest": "Comparing prices",
          "named": true,
          "on_screen": false,
          "open": false,
          "starred": false,
          "status": "working",
          "title": "Groceries for the week",
          "unread": false,
          "working": true,
        }
      `);
  });

  it("puts the chats in front of the user first, and says when they last looked at the rest", async () => {
    // Each one in front of the user moved before every chat below it.
    await chat("attic", "Clear out the attic", 0);
    const tab = (name: string, isUp: boolean) => ({
      address: chatAddressOf(name),
      id: `tab_${name}`,
      isUp,
      kind: "chat" as const,
      title: name,
    });
    tabHost.tabs = tabsAnswering(({ action }) =>
      action.kind === "list"
        ? {
            windows: [
              {
                groups: [
                  {
                    focused: 0,
                    group: { id: "grp_shown" },
                    sides: [{ tabs: [tab("attic", true)] }],
                    title: "Clear out the attic",
                  },
                  {
                    focused: 0,
                    group: { id: "grp_behind" },
                    isShown: false,
                    sides: [{ tabs: [tab("porto", true)] }],
                    title: "about porto",
                  },
                ],
              },
            ],
          }
        : undefined,
    );
    // Looked at after groceries last moved, though it moved before it.
    vi.setSystemTime(at(20));
    actionLog().record({ id: "lisbon", kind: "chat", title: "Trip to Lisbon" });
    vi.setSystemTime(at(40));
    expect((await one("instrument chats list")).stdout).toMatchInlineSnapshot(`
      "5 chats, liveliest first (id, began, last active, title, where it stands, latest line):
        attic  2026-09-16  2026-09-16  Clear out the attic  (on screen)
        porto  2026-09-16  2026-09-16  about porto  (unnamed)  (open in a tab group)
        lisbon  2026-09-16  2026-09-16  Trip to Lisbon  (seen 20m ago)
        organizer  2026-09-16  2026-09-16  Tidy up my chats  (this chat)
        groceries  2026-09-16  2026-09-16  Groceries for the week
      One that says neither on screen nor open in a tab group is closed.
      "
    `);
  });

  it("shows the liveliest chats and counts the rest", async () => {
    for (let index = 0; index < 25; index += 1) {
      await chat(`old-${index}`, `Old chat ${index}`, 0);
    }
    const listed = (await one("instrument chats list")).stdout ?? "";
    const lines = listed.trimEnd().split("\n");
    expect([lines[0], ...lines.slice(26)]).toMatchInlineSnapshot(`
      [
        "25 of 29 chats, liveliest first (id, began, last active, title, where it stands, latest line):",
        "4 more; \`instrument chats list --all\` lists them.",
        "No window is open on this computer, so none of them is open in a tab.",
      ]
    `);
    expect(lines).toHaveLength(28);
    expect((await one("instrument chats list --all")).stdout).toContain(
      "29 chats, liveliest first",
    );
  });

  it("says when another computer runs a chat's turn, and when it was last heard from", async () => {
    // The person writes in Lisbon on their other computer, which starts a
    // turn there and writes the first part of its answer.
    const lisbon = ChatIdSchema.parse("lisbon");
    const sessionId = sessionOfChat(lisbon);
    if (sessionId === undefined) {
      throw new Error("no session of lisbon");
    }
    const dir = chatDir(lisbon);
    // This computer's log of the session, which the other one had read.
    const ownName = fs
      .readdirSync(dir)
      .find((name) => name.startsWith(`${sessionId}.`));
    const ownDevice = ownName?.split(".")[1];
    if (ownName === undefined || ownDevice === undefined) {
      throw new Error("no log of lisbon's session");
    }
    const ownLog = fs
      .readFileSync(path.join(dir, ownName), "utf8")
      .trimEnd()
      .split("\n");
    const lastSeq = z
      .object({ seq: z.number() })
      .parse(JSON.parse(ownLog.at(-1) ?? "")).seq;
    const asked = StoreId.newMessageId();
    const answer = StoreId.newMessageId();
    const records = [
      {
        app: "0.0.0-test",
        at: at(30),
        chat: lisbon,
        continues: { [ownDevice]: lastSeq },
        createdAt: at(1),
        device: DEVICE_B,
        format: RECORD_FORMAT,
        id: sessionId,
        seq: 0,
        t: "session",
      },
      messageRecord(1, userMessage(sessionId, asked, at(30))),
      partRecord(
        2,
        textPart(sessionId, asked, StoreId.newPartId(), "And Sintra?", at(30)),
      ),
      messageRecord(
        3,
        assistantMessage(sessionId, answer, at(31), {
          finishReason: "tool-calls",
        }),
      ),
      partRecord(
        4,
        toolPart({
          createdAt: at(32),
          id: StoreId.newPartId(),
          message: answer,
          session: sessionId,
          state: "input-available",
        }),
      ),
    ];
    fs.writeFileSync(
      path.join(dir, logFileName(sessionId, DEVICE_B)),
      records.map((record) => `${JSON.stringify(record)}\n`).join(""),
    );
    // What the copier does when another computer's lines land.
    const landed = async () => {
      await chatRecords().catchUp(lisbon);
      recordChanged(lisbon, "session");
    };
    await landed();
    const lisbonLine = async () =>
      (await one("instrument chats list")).stdout
        ?.split("\n")
        .slice(0, 2)
        .join("\n");

    vi.setSystemTime(at(35));
    expect(await lisbonLine()).toMatchInlineSnapshot(`
      "4 chats, liveliest first (id, began, last active, title, where it stands, latest line):
        lisbon  2026-09-16  2026-09-16  Trip to Lisbon  (working on another computer)"
    `);
    vi.setSystemTime(at(52));
    expect(await lisbonLine()).toMatchInlineSnapshot(`
      "4 chats, liveliest first (id, began, last active, title, where it stands, latest line):
        lisbon  2026-09-16  2026-09-16  Trip to Lisbon  (was working on another computer, last heard from 20m ago)"
    `);
    vi.setSystemTime(at(95));
    expect((await one("instrument chats list")).stdout).not.toContain(
      "another computer",
    );

    // The answer finishes there, which ends the turn whenever it is read.
    fs.appendFileSync(
      path.join(dir, logFileName(sessionId, DEVICE_B)),
      `${JSON.stringify(
        messageRecord(
          5,
          assistantMessage(sessionId, answer, at(31), { finishedAt: at(33) }),
        ),
      )}\n`,
    );
    await landed();
    vi.setSystemTime(at(35));
    expect((await one("instrument chats list")).stdout).not.toContain(
      "another computer",
    );
  });

  it("names the projects when asked for one that is not there", async () => {
    await createProject({ name: "Travel" });
    expect((await one("instrument chats list --project Trips")).stderr)
      .toMatchInlineSnapshot(`
      "instrument chats: no project named "Trips". The projects: Travel.
      "
    `);
  });
});

describe("instrument chats history", () => {
  /** A turn's reply with the line written for its work. */
  async function worked(name: string, words: string) {
    const chatId = ChatIdSchema.parse(name);
    await reply(chatId, "Done.");
    const sessionId = sessionOfChat(chatId);
    const [last] = (
      await ChatReads.messageIds({ chatId, sessionId: sessionId! })
    )
      ._unsafeUnwrap()
      .slice(-1);
    const saved = await ChatWrites.savePart(
      {
        data: { words },
        metadata: {
          createdAt: at(5),
          id: StoreId.newPartId(),
          messageId: last!,
          sessionId: sessionId!,
        },
        type: "data-workSummary",
      },
      chatId,
    );
    expect(saved.isOk()).toBe(true);
  }

  it("lists the other chats with a line per turn, narrowed by words in a work line or a message", async () => {
    await worked("groceries", "Added oat milk to the Tesco basket");
    await worked("lisbon", "Booked castle tickets on the Lisbon site");
    expect((await one("instrument chats history")).stdout)
      .toMatchInlineSnapshot(`
        "3 chats, newest first (id, began, last active, title, then its turns):

        lisbon  2026-09-16  2026-09-16  Trip to Lisbon
          2026-09-16  said: about lisbon  did: Booked castle tickets on the Lisbon site

        groceries  2026-09-16  2026-09-16  Groceries for the week
          2026-09-16  said: about groceries  did: Added oat milk to the Tesco basket

        porto  2026-09-16  2026-09-16  about porto
          2026-09-16  said: about porto

        This chat is not in the list. Everything said and done in it, what each command printed included, is in "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT".
        "
      `);
    expect((await one("instrument chats history tesco basket")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, newest first (id, began, last active, title, then its turns):

        groceries  2026-09-16  2026-09-16  Groceries for the week
          2026-09-16  said: about groceries  did: Added oat milk to the Tesco basket

        This chat is not in the list. Everything said and done in it, what each command printed included, is in "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT".
        "
      `);
    expect((await one("instrument chats history about lisbon")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, newest first (id, began, last active, title, then its turns):

        lisbon  2026-09-16  2026-09-16  Trip to Lisbon
          2026-09-16  said: about lisbon  did: Booked castle tickets on the Lisbon site

        This chat is not in the list. Everything said and done in it, what each command printed included, is in "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT".
        "
      `);
    expect((await one("instrument chats history oat castle")).stdout)
      .toMatchInlineSnapshot(`
        "No other chats match. This chat is not in the list. Everything said and done in it, what each command printed included, is in "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT".
        "
      `);
  });

  it("shows the newest up to its limit and says how many more match", async () => {
    expect((await one("instrument chats history --limit 1 about")).stdout)
      .toMatchInlineSnapshot(`
        "1 of 3 chats, newest first (id, began, last active, title, then its turns):

        groceries  2026-09-16  2026-09-16  Groceries for the week
          2026-09-16  said: about groceries

        2 more; --limit lists more.

        This chat is not in the list. Everything said and done in it, what each command printed included, is in "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT".
        "
      `);
  });

  it("shows a long chat's turns the words are in ahead of its newest", async () => {
    const groceries = ChatIdSchema.parse("groceries");
    const sessionId = sessionOfChat(groceries)!;
    await worked("groceries", "Compared bakery prices");
    for (let week = 1; week <= 13; week += 1) {
      const messageId = StoreId.newMessageId();
      const saved = await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: { createdAt: at(4), sessionId },
          parts: [
            {
              metadata: {
                createdAt: at(4),
                id: StoreId.newPartId(),
                messageId,
                sessionId,
              },
              text: `week ${week} list`,
              type: "text",
            },
          ],
          role: "user",
        },
        groceries,
      );
      expect(saved.isOk()).toBe(true);
      await worked("groceries", `Added week ${week} staples to the basket`);
    }
    expect((await one("instrument chats history bakery")).stdout)
      .toMatchInlineSnapshot(`
        "1 chat, newest first (id, began, last active, title, then its turns):

        groceries  2026-09-16  2026-09-16  Groceries for the week
          2026-09-16  said: about groceries  did: Compared bakery prices
          2026-09-16  said: week 3 list  did: Added week 3 staples to the basket
          2026-09-16  said: week 4 list  did: Added week 4 staples to the basket
          2026-09-16  said: week 5 list  did: Added week 5 staples to the basket
          2026-09-16  said: week 6 list  did: Added week 6 staples to the basket
          2026-09-16  said: week 7 list  did: Added week 7 staples to the basket
          2026-09-16  said: week 8 list  did: Added week 8 staples to the basket
          2026-09-16  said: week 9 list  did: Added week 9 staples to the basket
          2026-09-16  said: week 10 list  did: Added week 10 staples to the basket
          2026-09-16  said: week 11 list  did: Added week 11 staples to the basket
          2026-09-16  said: week 12 list  did: Added week 12 staples to the basket
          2026-09-16  said: week 13 list  did: Added week 13 staples to the basket
          (2 more turns)

        This chat is not in the list. Everything said and done in it, what each command printed included, is in "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT".
        "
      `);
  });

  it("reads again only the chat that changed", async () => {
    await one("instrument chats history");
    const read = vi.spyOn(ChatReads, "transcript");
    onTestFinished(() => read.mockRestore());
    await worked("lisbon", "Booked castle tickets");
    read.mockClear();
    const { stdout } = await one("instrument chats history castle");
    expect(stdout).toContain("did: Booked castle tickets");
    expect(read.mock.calls.map(([input]) => input.chatId)).toEqual(["lisbon"]);
  });

  it("runs in a task's shell too", async () => {
    const bash = await createLocalBashEnv({
      chatId: own.chatId,
      role: "task",
      services: createMockServices({
        models: NO_MODELS,
        ...NO_APP,
        browser,
        tabHost,
        apps,
        workspace,
      }),
      sessionId: StoreId.newSessionId(),
    });
    const listed = await bash.exec("instrument chats history lisbon");
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain("lisbon  2026-09-16");
  });
});

describe("instrument projects", () => {
  it("names each project in use", async () => {
    const travel = await createProject({ name: "Travel" });
    expect((await one("instrument projects")).stdout).toBe(
      `  Travel  ${travel.id}  folder ${shellPath(travel.folder ?? "")}/\n`,
    );
  });

  it("says so when there are none", async () => {
    expect((await one("instrument projects")).stdout).toMatchInlineSnapshot(`
      "There are no projects yet.
      "
    `);
  });
});

describe("instrument chats rename", () => {
  it("names a chat and records the title it had", async () => {
    const renamed = await one("instrument chats rename porto A week in Porto");
    expect(renamed.stdout).toMatchInlineSnapshot(`
      "Renamed porto: A week in Porto
      "
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("porto")))?.title,
    ).toBe("A week in Porto");
    expect(renamed.changes).toMatchInlineSnapshot(`
      [
        {
          "after": "A week in Porto",
          "before": "Untitled chat 2",
          "chat": "porto",
          "field": "title",
        },
      ]
    `);
  });

  it("refuses an id that is no chat's", async () => {
    const refused = await one("instrument chats rename nowhere A name");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument chats: no chat with the id nowhere. instrument chats list names them.
      "
    `);
    expect(refused.changes).toEqual([]);
  });
});

describe("instrument chats archive and unarchive", () => {
  it("puts chats away, closing their tabs, and brings them back", async () => {
    tabHost.tabs = tabsAnswering(() => undefined);
    const archived = await one("instrument chats archive lisbon porto nowhere");
    expect(archived.exitCode).toBe(1);
    expect(archived.stdout).toMatchInlineSnapshot(`
      "Archived lisbon: Trip to Lisbon
      Archived porto: about porto
      "
    `);
    expect(archived.stderr).toMatchInlineSnapshot(`
      "instrument chats: no chat with the id nowhere. instrument chats list names them.
      "
    `);
    expect(closedTabs.value).toEqual([
      { chatId: "lisbon", tabHost },
      { chatId: "porto", tabHost },
    ]);
    expect(archived.changes).toMatchInlineSnapshot(`
      [
        {
          "after": true,
          "before": false,
          "chat": "lisbon",
          "field": "archived",
        },
        {
          "after": true,
          "before": false,
          "chat": "porto",
          "field": "archived",
        },
      ]
    `);

    const back = await one("instrument chats unarchive lisbon groceries");
    expect(back.stdout).toMatchInlineSnapshot(`
      "Unarchived lisbon: Trip to Lisbon
      groceries was not archived: Groceries for the week
      "
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("lisbon")))?.archived,
    ).toBe(false);
    expect(back.changes).toHaveLength(1);
  });

  it("stops what it archives as the person's Archive does, and never its own chat", async () => {
    running.value = [
      {
        chat: sessionOfChat(ChatIdSchema.parse("lisbon")),
        sessionId: StoreId.newSessionId(),
        title: "A task",
        updatedAt: 0,
      },
    ];
    const archived = await one(
      "instrument chats archive lisbon groceries organizer",
    );
    expect(archived.stdout).toMatchInlineSnapshot(`
      "Archived lisbon: Trip to Lisbon (its turn and tasks stopped)
      Archived groceries: Groceries for the week
      "
    `);
    expect(archived.stderr).toMatchInlineSnapshot(`
      "instrument chats: archive: organizer is this chat, which archiving would stop mid-turn; the user archives it.
      "
    `);
    expect(sent.value).toMatchInlineSnapshot(`
      [
        {
          "type": "stopSessions",
          "value": {
            "id": "lisbon",
            "notice": {
              "by": "person",
              "wakesChat": true,
              "wholeChat": true,
            },
          },
        },
      ]
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("organizer")))?.archived,
    ).toBe(false);
  });

  it("says what archiving stopped and closed", async () => {
    running.value = [
      {
        chat: sessionOfChat(ChatIdSchema.parse("lisbon")),
        sessionId: StoreId.newSessionId(),
        title: "A task",
        updatedAt: 0,
      },
    ];
    const porto = ChatIdSchema.parse("porto");
    const portoSession = sessionOfChat(porto);
    if (!portoSession) {
      throw new Error("porto has no session");
    }
    await recordAsk(
      {
        chatId: porto,
        reason: "The timetable needs your account.",
        sessionId: portoSession,
        title: "Log in to the railway",
        signal: undefined,
      },
      "page",
      "tab_1",
      { page: { title: "Railway", url: "https://rail.example.com/" } },
    );
    tabsOf.value.set("lisbon", 3);
    tabsOf.value.set("groceries", 1);
    const archived = await one(
      "instrument chats archive lisbon porto groceries",
    );
    expect(archived.stdout).toMatchInlineSnapshot(`
      "Archived lisbon: Trip to Lisbon (its turn and tasks stopped, 3 tabs closed)
      Archived porto: about porto (its open question closed)
      Archived groceries: Groceries for the week (1 tab closed)
      "
    `);
  });

  it("fails the line of a chat that could not be changed and goes on to the rest", async () => {
    const setting = ChatWrites.setting.bind(ChatWrites);
    const spy = vi
      .spyOn(ChatWrites, "setting")
      .mockImplementation((chatId, sessionId, change) =>
        chatId === "porto"
          ? errAsync(new TypedError.Storage("The disk is full"))
          : setting(chatId, sessionId, change),
      );
    const archived = await one(
      "instrument chats archive lisbon porto groceries",
    );
    spy.mockRestore();

    expect(archived.exitCode).toBe(1);
    expect(archived.stdout).toMatchInlineSnapshot(`
      "Archived lisbon: Trip to Lisbon
      Archived groceries: Groceries for the week
      "
    `);
    expect(archived.stderr).toMatchInlineSnapshot(`
      "instrument chats: archive: porto could not be changed.
      "
    `);
    const marks = await Promise.all(
      ["lisbon", "porto", "groceries"].map(
        async (id) =>
          (await chatById(workspace, ChatIdSchema.parse(id)))?.archived,
      ),
    );
    expect(marks).toEqual([true, false, true]);
    expect(archived.changes.map((change) => change.chat)).toEqual([
      "lisbon",
      "groceries",
    ]);
  });

  it("records nothing for a mark set and taken back in one turn", async () => {
    const { changes } = await turn(
      "instrument chats archive lisbon",
      "instrument chats unarchive lisbon",
    );
    expect(changes).toEqual([]);
  });
});

describe("instrument chats mark-read and mark-unread", () => {
  it("marks every unread chat as read in one call, and the ones named as unread", async () => {
    const lisbon = ChatIdSchema.parse("lisbon");
    const porto = ChatIdSchema.parse("porto");
    await markChatUnread(lisbon, { byUser: false });
    await markChatUnread(porto, { byUser: true });
    const { changes, results } = await turn(
      "instrument chats mark-read --all",
      "instrument chats mark-unread groceries",
    );
    expect(results.map((result) => result.stdout).join(""))
      .toMatchInlineSnapshot(`
        "Marked as read lisbon: Trip to Lisbon
        Marked as read porto: about porto
        Marked as unread groceries: Groceries for the week
        "
      `);
    expect(changes).toMatchInlineSnapshot(`
      [
        {
          "after": false,
          "before": true,
          "chat": "lisbon",
          "field": "unread",
        },
        {
          "after": false,
          "before": true,
          "chat": "porto",
          "field": "unread",
        },
        {
          "after": true,
          "before": false,
          "chat": "groceries",
          "field": "unread",
        },
      ]
    `);
    expect((await chatById(workspace, lisbon))?.unread).toBe(false);
    const groceries = await chatById(
      workspace,
      ChatIdSchema.parse("groceries"),
    );
    expect(groceries?.unread).toBe(true);
    expect(groceries?.unreadByUser).toBe(true);
    expect((await one("instrument chats mark-read --all")).stdout).toContain(
      "groceries",
    );
    expect(
      await undoChatChanges(
        changes,
        createMockServices({
          models: NO_MODELS,
          browser,
          tabHost,
          apps,
          workspace,
        }),
      ),
    ).toMatchObject({
      skipped: 1,
      undone: 2,
    });
    expect((await chatById(workspace, lisbon))?.unread).toBe(true);
  });

  it("asks which chats, and takes no ids with --all", async () => {
    expect((await one("instrument chats mark-read")).stderr)
      .toMatchInlineSnapshot(`
        "instrument chats: which chats? instrument chats list names them.
        "
      `);
    expect((await one("instrument chats mark-read --all lisbon")).stderr)
      .toMatchInlineSnapshot(`
        "instrument chats: --all takes every chat, so give no ids with it.
        "
      `);
    expect((await one("instrument chats mark-read --all")).stdout)
      .toMatchInlineSnapshot(`
        "No chat to change.
        "
      `);
  });
});

describe("instrument chats stop", () => {
  it("stops the working chats named as the person's Stop does, and never its own", async () => {
    const taskOf = (name: string) => ({
      chat: sessionOfChat(ChatIdSchema.parse(name)),
      sessionId: StoreId.newSessionId(),
      title: "A task",
      updatedAt: 0,
    });
    running.value = [taskOf("lisbon"), taskOf("porto"), taskOf("organizer")];
    const stop = await one(
      "instrument chats stop lisbon groceries organizer nowhere",
    );
    expect(stop.exitCode).toBe(1);
    expect(stop.stdout).toMatchInlineSnapshot(`
      "Stopped lisbon: Trip to Lisbon
      groceries was not working or waiting on the user: Groceries for the week
      "
    `);
    expect(stop.stderr).toMatchInlineSnapshot(`
      "instrument chats: stop: organizer is this chat; ending your turn ends it, and \`instrument task stop\` a task of yours.
      instrument chats: no chat with the id nowhere. instrument chats list names them.
      "
    `);
    expect(sent.value).toMatchInlineSnapshot(`
      [
        {
          "type": "stopSessions",
          "value": {
            "id": "lisbon",
            "notice": {
              "by": "person",
              "wakesChat": true,
              "wholeChat": true,
            },
          },
        },
      ]
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("porto")))?.working,
    ).toBe(true);
    expect(stop.changes).toEqual([]);
  });
});

describe("instrument chats stop on a card", () => {
  it("stops a chat waiting on the user's answer, as their own Stop does", async () => {
    const porto = ChatIdSchema.parse("porto");
    const portoSession = sessionOfChat(porto);
    if (!portoSession) {
      throw new Error("porto has no session");
    }
    await recordAsk(
      {
        chatId: porto,
        reason: "The timetable needs your account.",
        sessionId: portoSession,
        title: "Log in to the railway",
        signal: undefined,
      },
      "page",
      "tab_1",
      { page: { title: "Railway", url: "https://rail.example.com/" } },
    );
    const stop = await one("instrument chats stop porto");
    expect(stop.stdout).toMatchInlineSnapshot(`
      "Stopped porto: about porto
      "
    `);
    expect(await openAsks(porto)).toEqual([]);
  });
});

describe("instrument chats project", () => {
  it("files chats under a project by name, and under none", async () => {
    const travel = await createProject({ name: "Travel" });
    const filed = await one("instrument chats project travel lisbon porto");
    expect(filed.stdout).toMatchInlineSnapshot(`
      "Filed lisbon under Travel: Trip to Lisbon
      Filed porto under Travel: about porto
      "
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("porto")))?.project,
    ).toBe(travel.id);
    expect(filed.changes).toEqual([
      { after: travel.id, before: null, chat: "lisbon", field: "project" },
      { after: travel.id, before: null, chat: "porto", field: "project" },
    ]);

    const out = await one("instrument chats project none lisbon");
    expect(out.stdout).toMatchInlineSnapshot(`
      "Filed lisbon under no project: Trip to Lisbon
      "
    `);
    expect(out.changes).toEqual([
      { after: null, before: travel.id, chat: "lisbon", field: "project" },
    ]);
  });

  it("tells the chat filing itself where its project's folder is and how its instructions begin", async () => {
    await createProject({
      instructions: "Prices in euros.\nOne\nTwo\nThree\nFour\nFive",
      name: "Travel",
    });
    await createProject({ name: "Work" });
    const travel = await one("instrument chats project travel organizer");
    expect(
      travel.stdout?.replaceAll(
        shellPath(workspacePlaces().rootDir),
        "<workspace>",
      ),
    ).toMatchInlineSnapshot(`
      "Filed organizer under Travel: Tidy up my chats
      This chat's project folder is <workspace>/Projects/Travel/, $INSTRUMENT_PROJECT from your next command. Its AGENTS.md, which every chat under it follows, begins:
      Prices in euros.
      One
      Two
      Three
      Four
      [The rest is in <workspace>/Projects/Travel/AGENTS.md.]
      "
    `);
    const work = await one("instrument chats project work organizer lisbon");
    expect(
      work.stdout?.replaceAll(
        shellPath(workspacePlaces().rootDir),
        "<workspace>",
      ),
    ).toMatchInlineSnapshot(`
      "Filed organizer under Work: Tidy up my chats
      This chat's project folder is <workspace>/Projects/Work/, $INSTRUMENT_PROJECT from your next command. It has no AGENTS.md.
      Filed lisbon under Work: Trip to Lisbon
      "
    `);
  });

  it("tells the chat filing itself which folders are granted under the project", async () => {
    const taxDocs = fs.mkdtempSync(path.join(os.tmpdir(), "tax-docs-"));
    await createProject({
      folders: [{ path: taxDocs }, { path: path.join(taxDocs, "gone") }],
      name: "Taxes",
    });
    const filed = await one("instrument chats project taxes organizer");
    expect(
      filed.stdout
        ?.replaceAll(shellPath(workspacePlaces().rootDir), "<workspace>")
        .replaceAll(shellPath(taxDocs), "<tax-docs>"),
    ).toMatchInlineSnapshot(`
      "Filed organizer under Taxes: Tidy up my chats
      This chat's project folder is <workspace>/Projects/Taxes/, $INSTRUMENT_PROJECT from your next command. It has no AGENTS.md.
      Folders granted under it, open to you from your next command: <tax-docs>.
      "
    `);
    fs.rmSync(taxDocs, { force: true, recursive: true });
  });

  it("turns down the offer to move a chat to its tab group's well as it files it elsewhere", async () => {
    const travel = await createProject({ name: "Travel" });
    await createProject({ name: "Work" });
    await one("instrument chats project travel lisbon porto");
    const group = (id: string, of: string, project?: string) => ({
      focused: 0,
      group: { id },
      ...(project === undefined ? {} : { project }),
      sides: [
        {
          tabs: [
            {
              address: chatAddressOf(of),
              id: `tab_${of}`,
              isUp: true,
              kind: "chat" as const,
              title: of,
            },
          ],
        },
      ],
      title: of,
    });
    tabHost.tabs = tabsAnswering(() => ({
      windows: [
        {
          groups: [
            group("grp_well", "lisbon", travel.id),
            group("grp_loose", "porto"),
          ],
        },
      ],
    }));
    await one("instrument chats project work lisbon porto");
    expect(await readDismissals()).toMatchObject({
      "project-offer/lisbon": { about: travel.id },
    });
    expect((await readDismissals())["project-offer/porto"]).toBeUndefined();
  });

  it("refuses a project the workspace does not have, with the list", async () => {
    await createProject({ name: "Travel" });
    const refused = await one("instrument chats project Trips lisbon");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument chats: project: no project named "Trips", so nothing was filed. The projects: Travel.
      "
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("lisbon")))?.project,
    ).toBeUndefined();
  });
});

describe("a task's instrument chats", () => {
  it("is refused, with what to do instead", async () => {
    const bash = await createLocalBashEnv({
      chatId: own.chatId,
      role: "task",
      services: createMockServices({
        models: NO_MODELS,
        ...NO_APP,
        browser,
        tabHost,
        apps,
        workspace,
      }),
      sessionId: StoreId.newSessionId(),
    });
    const refused = await bash.exec("instrument chats archive lisbon");
    expect(refused.exitCode).toBe(1);
    expect(refused.stderr).toMatchInlineSnapshot(`
      "instrument chats: only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.
      "
    `);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("lisbon")))?.archived,
    ).toBe(false);
  });
});

describe("undoChatChanges", () => {
  it("sets each field back to what it held before", async () => {
    await createProject({ name: "Travel" });
    const { changes } = await turn(
      "instrument chats rename porto A week in Porto",
      "instrument chats archive groceries",
      "instrument chats project Travel lisbon",
    );
    expect(
      await undoChatChanges(
        changes,
        createMockServices({
          models: NO_MODELS,
          browser,
          tabHost,
          apps,
          workspace,
        }),
      ),
    ).toMatchObject({
      skipped: 0,
      undone: 3,
    });

    const porto = ChatIdSchema.parse("porto");
    expect(await chatRecordTitle(porto)).toBe("Untitled chat 2");
    expect(
      (await chatById(workspace, ChatIdSchema.parse("groceries")))?.archived,
    ).toBe(false);
    const lisbon = await chatById(workspace, ChatIdSchema.parse("lisbon"));
    expect(lisbon?.project).toBeUndefined();
  });

  it("skips a field changed since", async () => {
    const { changes } = await turn(
      "instrument chats rename porto A week in Porto",
      "instrument chats archive groceries lisbon",
    );
    // The person renames one and brings another back.
    await turn(
      "instrument chats rename porto Porto, in the end",
      "instrument chats unarchive groceries",
    );
    expect(
      await undoChatChanges(
        changes,
        createMockServices({
          models: NO_MODELS,
          browser,
          tabHost,
          apps,
          workspace,
        }),
      ),
    ).toEqual({
      skipped: 2,
      undone: 1,
      undoneChanges: [
        expect.objectContaining({ chat: "lisbon", field: "archived" }),
      ],
    });
    expect(await chatRecordTitle(ChatIdSchema.parse("porto"))).toBe(
      "Porto, in the end",
    );
    expect(
      (await chatById(workspace, ChatIdSchema.parse("groceries")))?.archived,
    ).toBe(false);
    expect(
      (await chatById(workspace, ChatIdSchema.parse("lisbon")))?.archived,
    ).toBe(false);
  });
});

describe("a chat filed under a project on a folder of the user's", () => {
  /** The project part the chat's next message carries. */
  async function projectPart() {
    const message = (
      await newMessage({
        ...own,
        modelURI: AIGatewayModelURI.Schema.parse(
          "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
        ),
        prompt: "Hello",
        services: createMockServices({
          models: NO_MODELS,
          ...NO_APP,
          browser,
          tabHost,
          apps,
          workspace,
        }),
      })
    )._unsafeUnwrap();
    if (!message || !("role" in message)) throw new Error("expected a message");
    const part = message.parts.find((each) => each.type === "data-project");
    return part?.type === "data-project" ? part.data.project : undefined;
  }

  async function reached(folder: string) {
    return Object.keys((await chatReach(own.chatId)).folders).includes(folder);
  }

  /**
   * The chat's shell as its bash tool makes it, mounting the folders the
   * chat reaches: on Windows nothing outside them can be read.
   */
  async function shell() {
    const { folders } = await chatReach(own.chatId);
    return createLocalBashEnv({
      ...own,
      folders,
      role: "chat",
      services: createMockServices({
        models: NO_MODELS,
        ...NO_APP,
        browser,
        tabHost,
        apps,
        workspace,
      }),
    });
  }

  it("reaches the folder outside the workspace, and keeps working once it is gone, mid-run included", async () => {
    const site = fs.mkdtempSync(path.join(os.tmpdir(), "chats-site-"));
    roots.push(site);
    fs.writeFileSync(path.join(site, "CLAUDE.md"), "Run the tests.\n");
    const project = await createProject({ folder: site, name: "Site" });
    await one("instrument chats project site organizer");

    const bash = await shell();
    const work = (await bash.exec("pwd")).stdout;
    const there = await bash.exec('cat "$INSTRUMENT_PROJECT/CLAUDE.md"');
    expect(there).toMatchObject({ exitCode: 0, stdout: "Run the tests.\n" });
    expect(await reached(site)).toBe(true);
    expect(await projectPart()).toEqual({
      folder: shellPath(site),
      id: project.id,
      instructions: "Run the tests.",
      instructionsFile: "CLAUDE.md",
      name: "Site",
    });

    // Gone between two commands of one shell, as another program might.
    fs.rmSync(site, { force: true, recursive: true });
    const after = await bash.exec('pwd; ls "$INSTRUMENT_PROJECT"');
    expect(after.stdout).toBe(work);
    expect(after.exitCode).not.toBe(0);

    // And from the next call on: the shell starts where it did, with no
    // project folder, and the chat reaches nothing there.
    const next = await (
      await shell()
    ).exec('pwd; echo "[$INSTRUMENT_PROJECT]"');
    expect(next).toMatchObject({ exitCode: 0, stdout: `${work}[]\n` });
    expect(await reached(site)).toBe(false);
    expect(await projectPart()).toEqual({
      folder: shellPath(site),
      id: project.id,
      missing: true,
      name: "Site",
    });
    const listed = await one("instrument projects");
    expect(listed.exitCode).toBe(0);
    expect(listed.stdout).toContain("(not on this computer)");
    const {
      results: [, refiled],
    } = await turn(
      "instrument chats project none organizer",
      "instrument chats project site organizer",
    );
    expect(refiled?.stdout).toContain(
      "This chat's project folder is not on this computer, so $INSTRUMENT_PROJECT is not set.",
    );
  });
});

/** Every day at 8:00 AM in New York, from the day the chats are on. */
const DAILY = JSON.stringify({
  recurrenceRules: [{ frequency: "daily" }],
  start: "2026-09-17T08:00:00",
  timeZone: "America/New_York",
});
const MONDAYS = JSON.stringify({
  recurrenceRules: [{ byDay: [{ day: "mo" }], frequency: "weekly" }],
  start: "2026-09-21T09:00:00",
  timeZone: "America/New_York",
});

const services = () =>
  createMockServices({
    models: NO_MODELS,
    ...NO_APP,
    preferences: PERSON_ALLOWS,
    apps,
    browser,
    tabHost,
    workspace,
  });

/** A command with words on its stdin. */
const withStdin = (command: string, words: string) =>
  one(`${command} <<'EOF'\n${words}\nEOF`);

describe("instrument chats schedule", () => {
  const scheduleIn = async (chatId: ChatId) =>
    (await chatById(workspace, chatId))?.schedule;

  it("sets this chat's schedule with what each run does, as a change Undo takes back", async () => {
    const set = await withStdin(
      `instrument chats schedule "$INSTRUMENT_CHAT" '${DAILY}' --name "Morning check"`,
      "Check the pages.",
    );
    expect(set.stderr).toBe("");
    expect(set.stdout).toContain("Scheduled this chat.\nMorning check");
    expect(set.stdout).toContain("Thu, Sep 17, 2026, 8:00 AM EDT");
    expect(set.stdout).toContain("Each run:\nCheck the pages.");
    expect(set.stdout).not.toContain("computer");
    const schedule = await scheduleIn(own.chatId);
    expect(schedule).toMatchObject({
      instructions: "Check the pages.",
      name: "Morning check",
      paused: false,
      runsOn: workspacePlaces().deviceId,
    });
    const change = {
      after: schedule,
      before: null,
      chat: own.chatId,
      field: "schedule",
    };
    expect(set.changes).toEqual([change]);
    expect(await undoChatChanges(set.changes, services())).toEqual({
      skipped: 0,
      undone: 1,
      undoneChanges: [change],
    });
    expect(await scheduleIn(own.chatId)).toBeUndefined();
  });

  it("schedules another chat, naming it for its times, and says what a new rule replaced", async () => {
    const lisbon = ChatIdSchema.parse("lisbon");
    await withStdin(
      `instrument chats schedule lisbon '${DAILY}'`,
      "Check fares.",
    );
    const first = await scheduleIn(lisbon);
    expect(first?.name).toBe("Every day at 8:00 AM");
    expect(await scheduleIn(own.chatId)).toBeUndefined();

    const replaced = await one(`instrument chats schedule lisbon '${MONDAYS}'`);
    expect(replaced.stdout).toContain(
      'in place of its schedule "Every day at 8:00 AM"',
    );
    const second = await scheduleIn(lisbon);
    expect(second?.name).not.toBe(first?.name);
    expect(second?.instructions).toBe("Check fares.");

    await withStdin("instrument chats schedule lisbon", "Check hotels.");
    expect(await scheduleIn(lisbon)).toEqual({
      ...second,
      instructions: "Check hotels.",
    });
  });

  it("keeps a schedule the user paused paused through a new rule, saying so, until --resume", async () => {
    await one(`instrument chats schedule '${DAILY}'`);
    await changeChatSchedule(own.chatId, { kind: "pause" });

    const { stdout } = await one(`instrument chats schedule '${MONDAYS}'`);
    expect(await scheduleIn(own.chatId)).toMatchObject({
      name: "Every Monday at 9:00 AM",
      paused: true,
      pausedBy: "person",
    });
    expect(stdout).toContain("It is still paused.");
    expect(stdout).toContain("Paused by the user:");

    await one("instrument chats schedule --resume");
    const resumed = await scheduleIn(own.chatId);
    expect(resumed?.paused).toBe(false);
    expect(resumed).not.toHaveProperty("pausedBy");
  });

  it("takes a rule alone as this chat's", async () => {
    await one(`instrument chats schedule '${DAILY}'`);
    expect((await scheduleIn(own.chatId))?.name).toBe("Every day at 8:00 AM");
  });

  it("refuses a chat there is none of, naming where ids are", async () => {
    const refused = await one(
      `instrument chats schedule "Morning check" '${DAILY}'`,
    );
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("no chat with the id Morning check");
    expect(refused.stderr).toContain(own.chatId);
  });

  it.each([
    ["a flag", "--pause", "--resume", "--stop"],
    ["a bare word", "pause", "resume", "stop"],
  ])("pauses, resumes and stops it by %s", async (_, pause, resume, stop) => {
    await one(`instrument chats schedule '${DAILY}'`);
    await one(`instrument chats schedule ${pause}`);
    expect((await scheduleIn(own.chatId))?.paused).toBe(true);
    await one(`instrument chats schedule ${resume}`);
    expect((await scheduleIn(own.chatId))?.paused).toBe(false);
    await one(`instrument chats schedule ${stop}`);
    expect(await scheduleIn(own.chatId)).toBeUndefined();
  });

  it("skips one coming run, and lists the times when there is none then", async () => {
    await one(`instrument chats schedule lisbon '${DAILY}'`);
    const missed = await one(
      "instrument chats schedule lisbon --skip 2026-09-18T09:00:00",
    );
    expect(missed.exitCode).not.toBe(0);
    expect(missed.stderr).toContain("2026-09-18T08:00:00");

    const skipped = await one(
      "instrument chats schedule lisbon --skip 2026-09-18T08:00:00",
    );
    expect(skipped.stdout).toContain("Thu, Sep 17, 2026, 8:00 AM EDT");
    expect(skipped.stdout).not.toContain("  Fri, Sep 18, 2026, 8:00 AM EDT");
    expect(skipped.stdout).toContain("Sat, Sep 19, 2026, 8:00 AM EDT");
  });

  it("starts a run of another chat now, and none in this one", async () => {
    runNow.asked = [];
    runNow.starts = true;
    await one(`instrument chats schedule lisbon '${DAILY}'`);
    await one(`instrument chats schedule '${DAILY}'`);
    const here = await one("instrument chats schedule --run-now");
    expect(here.exitCode).not.toBe(0);
    expect(runNow.asked).toEqual([]);

    const there = await one("instrument chats schedule lisbon --run-now");
    expect(there.stdout).toContain("Started a run of lisbon");
    expect(runNow.asked).toEqual(["lisbon"]);
    runNow.starts = false;
    const busy = await one("instrument chats schedule lisbon --run-now");
    expect(busy.exitCode).not.toBe(0);
  });

  it("lists every scheduled chat with its next run", async () => {
    await one(`instrument chats schedule lisbon '${DAILY}'`);
    await one(`instrument chats schedule porto '${MONDAYS}'`);
    await one("instrument chats schedule porto --pause");
    const { stdout } = await one("instrument chats list --scheduled");
    expect(stdout).toMatch(
      /lisbon .*schedule: Every day at 8:00 AM, next Thu, Sep 17, 2026, 8:00 AM EDT/,
    );
    expect(stdout).toMatch(/porto .*, paused/);
    expect(stdout).not.toContain("groceries");
  });

  it("shows the schedule for a bare list, set or not", async () => {
    const none = await one("instrument chats schedule list");
    expect(none.exitCode).toBe(0);
    expect(none.stdout).toContain("This chat has no schedule.");
    await one(`instrument chats schedule '${DAILY}'`);
    const shown = await one("instrument chats schedule list");
    expect(shown.stdout).toMatch(/^Every day at 8:00 AM\n/);
    expect(shown.changes).toEqual([]);
  });

  describe("with another computer", () => {
    const desktop = { app: "3.2.0", form: "desktop" } as const;
    async function thisIs(form: "desktop" | "laptop") {
      const { deviceId, workspaceMachineDir } = workspacePlaces();
      const { devicesDir } = localRecordsLayout(workspaceMachineDir);
      await writeDeviceFile({
        device: deviceId,
        devicesDir,
        file: { form, name: "MacBook", platform: "darwin" },
      });
    }
    beforeEach(async () => {
      await thisIs("laptop");
    });
    afterEach(async () => {
      const { devicesDir } = localRecordsLayout(
        workspacePlaces().workspaceMachineDir,
      );
      await fs.promises.rm(devicesDir, { force: true, recursive: true });
    });

    it("tells of computers in the usage and the result, and with one says nothing of them", async () => {
      const alone = [
        await one("instrument chats schedule --help"),
        await one("instrument chats new --help"),
        await one(`instrument chats schedule lisbon '${DAILY}'`),
      ];
      for (const { stdout } of alone) {
        expect(stdout).not.toMatch(/--on\b|computer/);
      }
      const listing = "instrument chats list --scheduled";
      expect((await one(listing)).stdout).not.toContain("EDT, on ");

      await studioIs("closed", desktop);
      expect((await one(listing)).stdout).toContain("EDT, on MacBook");
      const usage = await one("instrument chats schedule --help");
      expect(usage.stdout).toContain("[--on <on>]");
      expect(usage.stdout).toMatch(/Studio: desktop, macOS, closed since/);
      const ofNew = await one("instrument chats new --help");
      expect(ofNew.stdout).toContain("--on <computer>: with --schedule");
      const set = await one(`instrument chats schedule porto '${DAILY}'`);
      expect(set.stdout).toMatch(/other computers, for --on: Studio, desktop/);
      expect(set.stdout).toContain(
        "It runs on this computer, MacBook, a laptop.",
      );
      // A closed desktop would miss the runs, so only an awake one is offered.
      expect(set.stdout).not.toContain("move the schedule");
      await studioIs("awake", desktop);
      const again = await one(`instrument chats schedule '${DAILY}'`);
      expect(again.stdout).toContain(
        `chats schedule ${own.chatId} --on "Studio"`,
      );
      await thisIs("desktop");
      const onDesktop = await one(
        `instrument chats schedule groceries '${DAILY}'`,
      );
      expect(onDesktop.stdout).toContain("Studio, desktop, awake.");
      expect(onDesktop.stdout).not.toContain("move the schedule");
    });

    it("runs a new schedule where --on says, and moves one with --on alone", async () => {
      await studioIs("closed", desktop);
      const lisbon = ChatIdSchema.parse("lisbon");
      const set = await one(
        `instrument chats schedule lisbon '${DAILY}' --on studio`,
      );
      expect(set.stdout).toMatch(
        /It runs on Studio, a desktop, closed since .*: no run starts until/,
      );
      const there = await scheduleIn(lisbon);
      expect(there?.runsOn).toBe(DEVICE_B);

      const { deviceId } = workspacePlaces();
      const moved = await one(
        `instrument chats schedule lisbon --on ${deviceId}`,
      );
      expect(await scheduleIn(lisbon)).toEqual({ ...there, runsOn: deviceId });
      expect(moved.changes).toMatchObject([
        { after: { runsOn: deviceId }, before: { runsOn: DEVICE_B } },
      ]);
    });

    it("keeps this chat's schedule on its computer through a new rule", async () => {
      await studioIs("awake", desktop);
      await one(`instrument chats schedule '${DAILY}' --on Studio`);
      await one(`instrument chats schedule '${MONDAYS}'`);
      expect(await scheduleIn(own.chatId)).toMatchObject({
        name: "Every Monday at 9:00 AM",
        runsOn: DEVICE_B,
      });
    });

    it.each([
      ["too old to run one", "3.1.0", "Studio", "until Instrument is updated"],
      ["not theirs", "3.2.0", "Attic PC", 'no computer called "Attic PC"'],
    ])("sets nothing on a computer %s", async (_case, app, on, said) => {
      await studioIs("awake", { ...desktop, app });
      const refused = await one(
        `instrument chats schedule '${DAILY}' --on "${on}"`,
      );
      expect(refused.stderr).toContain(said);
      expect(await scheduleIn(own.chatId)).toBeUndefined();
    });
  });

  it("says why a rule is refused", async () => {
    const often = await one(
      `instrument chats schedule '${JSON.stringify({
        recurrenceRules: [{ frequency: "minutely", interval: 10 }],
        start: "2026-09-17T08:00:00",
        timeZone: "America/New_York",
      })}'`,
    );
    expect(often.exitCode).not.toBe(0);
    expect(often.stderr).toContain("needs an end");
  });
});

describe("instrument chats new", () => {
  const MODEL = AIGatewayModelURI.Schema.parse(
    "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
  );

  beforeEach(async () => {
    await setChatModel(NO_MODELS, own.chatId, MODEL);
  });

  const idsNow = async () =>
    (await listChats(workspace)).map((each) => each.id);

  it("starts a chat in this chat's project, saying which chat it came from, and Undo archives it", async () => {
    const travel = await createProject({ name: "Travel" });
    await one("instrument chats project Travel organizer");
    const before = await idsNow();
    const made = await withStdin(
      "instrument chats new --name 'Fare watch'",
      "Find fares to Lisbon.",
    );
    expect(made.stderr).toBe("");
    const [id] = (await idsNow()).filter((each) => !before.includes(each));
    if (!id) throw new Error("no chat was made");
    expect(made.stdout).toContain(`Started ${id}: Fare watch.`);
    expect(await chatById(workspace, id)).toMatchObject({
      project: travel.id,
      title: "Fare watch",
    });
    expect(sent.value).toMatchObject([
      {
        type: "addMessage",
        value: {
          id,
          message: {
            parts: expect.arrayContaining([
              expect.objectContaining({ text: "Find fares to Lisbon." }),
              expect.objectContaining({
                data: { chat: own.chatId, title: "Tidy up my chats" },
                type: "data-startedFromChat",
              }),
            ]),
          },
        },
      },
    ]);
    expect(made.changes).toEqual([
      {
        after: true,
        before: false,
        chat: id,
        field: "created",
        title: "Fare watch",
      },
    ]);
    await undoChatChanges(made.changes, services());
    expect((await chatById(workspace, id))?.archived).toBe(true);
  });

  it("makes several scheduled chats in one turn, each waiting for its first run", async () => {
    const before = await idsNow();
    const { changes, results } = await turn(
      `instrument chats new --name 'Fares' --schedule '${DAILY}' <<'EOF'\nCheck fares.\nEOF`,
      `instrument chats new --name 'Hotels' --schedule '${MONDAYS}' <<'EOF'\nCheck hotels.\nEOF`,
    );
    expect(results.map((result) => result.stderr)).toEqual(["", ""]);
    expect(changes).toHaveLength(2);
    const made = (await listChats(workspace)).filter(
      (each) => !before.includes(each.id),
    );
    expect(
      made
        .map((each) => [each.title, each.schedule?.instructions, each.working])
        .toSorted(),
    ).toEqual([
      ["Fares", "Check fares.", false],
      ["Hotels", "Check hotels.", false],
    ]);
    // Nothing runs until the schedule says so, and the messages they wait
    // with don't read as turns nothing answered.
    expect(sent.value).toEqual([]);
    for (const { id } of made) {
      const read = await ChatReads.sessionWithMessages({
        chatId: id,
        sessionId: sessionOfChat(id) ?? StoreId.newSessionId(),
      });
      expect(read._unsafeUnwrap().messages.map(startsTurn)).toEqual([false]);
    }
  });

  it.each([
    ["a rule that is refused", "--name Fares --schedule '{}'"],
    ["a project there is none of", "--name Fares --project Nowhere"],
  ])("makes no chat for %s", async (_, flags) => {
    const before = await idsNow();
    const refused = await withStdin(
      `instrument chats new ${flags}`,
      "Check fares.",
    );
    expect(refused.exitCode).not.toBe(0);
    expect(await idsNow()).toEqual(before);
    expect(sent.value).toEqual([]);
  });

  it("makes no chat from one another chat started, until the person writes there", async () => {
    const asker = own;
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId, ChatIdSchema.parse("started"), {
      createdAt: at(10),
    });
    await ChatWrites.startSession(chatId, { createdAt: at(10), id: sessionId });
    await setChatModel(NO_MODELS, chatId, MODEL);
    const send = async (
      startedFrom?: SessionMessageDataPart.StartedFromChatDataPart,
    ) => {
      const message = await newMessage({
        chatId,
        modelChoice: null,
        modelURI: MODEL,
        prompt: "Find fares.",
        services: services(),
        sessionId,
        ...(startedFrom && { startedFrom }),
      });
      if (message.isErr() || !message.value) {
        throw new Error("no message to send");
      }
      const saved = await ChatWrites.sendMessage(message.value, chatId);
      expect(saved.isOk()).toBe(true);
    };
    await send({ chat: asker.chatId, title: "Tidy up my chats" });
    own = { chatId, sessionId };
    const before = await idsNow();
    const start = () =>
      withStdin("instrument chats new --name Hotels", "Find hotels.");

    const refused = await start();
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("another chat started this one");
    expect(await idsNow()).toEqual(before);

    await send();
    expect((await start()).stderr).toBe("");
    expect(await idsNow()).toHaveLength(before.length + 1);
  });

  it("makes no chat past the cap", async () => {
    vi.setSystemTime(at(59));
    while (takeNewChatSlot()) {
      // Fills the window.
    }
    const before = await idsNow();
    const refused = await withStdin(
      "instrument chats new --name Fares",
      "Check fares.",
    );
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toContain("in the last 5 minutes");
    expect(await idsNow()).toEqual(before);
  });
});

describe("instrument chats send", () => {
  const MODEL = AIGatewayModelURI.Schema.parse(
    "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
  );
  const lisbon = ChatIdSchema.parse("lisbon");

  /** The windows' answer: these chats each a tab behind another, in a group no window shows. */
  const openBehind = (...names: string[]) => {
    tabHost.tabs = tabsAnswering(() => ({
      windows: [
        {
          groups: [
            {
              focused: 0,
              group: { id: "grp_behind" },
              isShown: false,
              sides: [
                {
                  tabs: names.map((name) => ({
                    address: chatAddressOf(name),
                    id: `tab_${name}`,
                    isUp: false,
                    kind: "chat" as const,
                    title: name,
                  })),
                },
              ],
              title: "Travel",
            },
          ],
        },
      ],
    }));
  };

  const send = (flags = "") =>
    withStdin(`instrument chats send lisbon ${flags}`, "Fares went up.");

  const worksIn = (chatId: ChatId) => {
    const session = sessionOfChat(chatId);
    if (!session) throw new Error("no session");
    running.value = [
      {
        chat: session,
        sessionId: session,
        title: chatId,
        updatedAt: at(59).getTime(),
      },
    ];
  };

  beforeEach(async () => {
    await setChatModel(NO_MODELS, lisbon, MODEL);
  });

  it("reaches a chat open behind other tabs, as words from this chat", async () => {
    openBehind("porto", "lisbon");
    const messages: ChatMessageSent[] = [];
    const said = await withChatMessagesSent(
      (message) => messages.push(message),
      () => send(),
    );
    expect(said.stderr).toBe("");
    expect(said.stdout).toMatchInlineSnapshot(`
      "Sent to lisbon: Trip to Lisbon. It was idle and is working on this now. Nothing comes back here when it finishes unless it writes to this chat.
      "
    `);
    expect(sent.value).toMatchObject([
      {
        type: "addMessage",
        value: {
          id: lisbon,
          interrupt: false,
          message: {
            parts: expect.arrayContaining([
              expect.objectContaining({
                data: {
                  from: { chat: own.chatId, title: "Tidy up my chats" },
                  kind: "message",
                  text: "Fares went up.",
                },
                type: "data-fromChat",
              }),
            ]),
          },
          sessionId: sessionOfChat(lisbon),
        },
      },
    ]);
    expect(messages).toEqual([
      { chat: lisbon, text: "Fares went up.", title: "Trip to Lisbon" },
    ]);
  });

  // A chat brought in from an older version has none until the user writes there.
  it("runs a chat that never had a model chosen on the default one", async () => {
    const porto = ChatIdSchema.parse("porto");
    openBehind("porto");
    models = { ...NO_MODELS, defaultModelURI: () => Promise.resolve(MODEL) };
    const said = await withStdin("instrument chats send porto", "Hi.");
    expect(said.stderr).toBe("");
    expect(sent.value).toMatchObject([{ value: { id: porto } }]);
    expect(await chatModelURI(NO_MODELS, porto)).toBe(MODEL);
  });

  it("reaches a closed chat that is working, stopping its step when asked", async () => {
    openBehind("porto");
    worksIn(lisbon);
    expect((await send()).stdout).toContain("reads this at its next step");
    worksIn(lisbon);
    expect((await send("--now")).stdout).toContain("was stopped");
    expect(sent.value).toMatchObject([
      { value: { interrupt: false } },
      { value: { interrupt: true } },
    ]);
  });

  // Each says what is so, since the agent tells the person what it reads here.
  it.each([
    ["closed", () => openBehind("porto")],
    [
      "with no window open",
      () => {
        tabHost.tabs = tabsAnswering(() => ({ windows: [] }));
      },
    ],
    [
      "when the window does not answer",
      () => {
        tabHost.tabs = tabsAnswering(() => undefined);
      },
    ],
    [
      "at work on another computer",
      () => {
        openBehind("lisbon");
        turnElsewhere.value = "Studio Mac";
      },
    ],
  ])("starts nothing in a chat %s, and says why", async (_, set) => {
    set();
    const refused = await send();
    expect(refused.exitCode).not.toBe(0);
    expect(refused.stderr).toMatchSnapshot();
    expect(sent.value).toEqual([]);
  });

  it("refuses its own chat, and one there is none of", async () => {
    openBehind("organizer");
    const itself = await withStdin("instrument chats send organizer", "Hi.");
    expect(itself.stderr).toContain("that is this chat");
    const nobody = await withStdin("instrument chats send nowhere", "Hi.");
    expect(nobody.stderr).toContain("no chat with the id nowhere");
    expect(sent.value).toEqual([]);
  });

  it("stops a chat that others keep messaging, however slowly, until the person writes", async () => {
    openBehind("lisbon", "organizer");
    /** Puts a message from the Lisbon chat in this one, as its own send does. */
    const answered = async (minute: number) => {
      const messageId = StoreId.newMessageId();
      const saved = await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: { createdAt: at(minute), sessionId: own.sessionId },
          parts: [
            {
              data: {
                from: { chat: lisbon, title: "Trip to Lisbon" },
                kind: "message",
                text: "And now?",
              },
              metadata: {
                createdAt: at(minute),
                id: StoreId.newPartId(),
                messageId,
                sessionId: own.sessionId,
              },
              type: "data-fromChat",
            },
          ],
          role: "user",
        },
        own.chatId,
      );
      expect(saved.isOk()).toBe(true);
    };
    // Six minutes apart, so the 5-minute window never fills.
    for (let round = 1; round < UNATTENDED_MESSAGE_CAP; round += 1) {
      await answered(9 + round * 6);
    }
    vi.setSystemTime(at(9 + UNATTENDED_MESSAGE_CAP * 6));
    expect((await send()).stderr).toBe("");
    await answered(9 + UNATTENDED_MESSAGE_CAP * 6);
    expect((await send()).stderr).toContain("since the user last wrote");
    expect(sent.value).toHaveLength(1);

    // A day on, those no longer count.
    vi.setSystemTime(at(9 + UNATTENDED_MESSAGE_CAP * 6 + 24 * 60));
    expect((await send()).stderr).toBe("");

    // Nor do the ones from before the person wrote, in either chat.
    vi.setSystemTime(at(9 + UNATTENDED_MESSAGE_CAP * 6 + 1));
    expect((await send()).stderr).toContain("since the user last wrote");
    const session = sessionOfChat(lisbon);
    if (!session) throw new Error("no session");
    const personWrote = await ChatWrites.saveMessageWithParts(
      {
        id: StoreId.newMessageId(),
        metadata: {
          createdAt: at(9 + UNATTENDED_MESSAGE_CAP * 6 + 1),
          sessionId: session,
        },
        parts: [],
        role: "user",
      },
      lisbon,
    );
    expect(personWrote.isOk()).toBe(true);
    expect((await send()).stderr).toBe("");
  });

  it("stops two chats trading messages at the cap", async () => {
    openBehind("lisbon");
    vi.setSystemTime(at(59));
    const session = sessionOfChat(lisbon);
    while (session && takeMessageSlot(session)) {
      // Fills the window.
    }
    const refused = await send();
    expect(refused.stderr).toContain("messages in the last 5 minutes");
    expect(sent.value).toEqual([]);
  });

  it("doesn't call a chat closed in the list when the window did not answer", async () => {
    openBehind("lisbon");
    expect((await one("instrument chats list")).stdout).toContain(
      "nor open in a tab group is closed.",
    );
    tabHost.tabs = tabsAnswering(() => undefined);
    const { stdout } = await one("instrument chats list");
    expect(stdout).toContain("is not known.");
    expect(stdout).not.toContain("closed");
  });
});
