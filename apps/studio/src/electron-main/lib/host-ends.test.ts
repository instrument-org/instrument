import { type Draft, isOnItsWay } from "@/shared/drafts";
import {
  type HostProcess,
  buildHost,
  startHostProcess,
} from "@/tests/host-process";
import { startMainPlace } from "@/tests/main-place";
import { type SignInAsk, startStandInApp } from "@/tests/stand-in-app-server";
import {
  type AIGatewayProviderConfig,
  fetchModelResultsForProviders,
} from "@instrument-org/ai-gateway";
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { newDeviceId } from "@instrument-org/workspace/device";
import { localRecordsLayout } from "@instrument-org/workspace/launch";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { type ChatId, StoreId } from "@instrument-org/workspace/schemas";
import { settleSentDrafts } from "@instrument-org/workspace/upgrade";
import { installFileChecks } from "@instrument-org/workspace/workspace-files";
import {
  type AgentNews,
  type HostClient,
  type StartValues,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { type KnownFacts } from "./agent-facts";
import {
  startModelStub,
  type StubReply,
} from "../../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";
import { appKey } from "../../../../../packages/workspace/src/lib/apps/store";
import { openSyncedStore } from "../../../../../packages/workspace/src/lib/synced-store/synced-store";
import { mainStateOf } from "../../../../../packages/workspace/src/lib/workspace-host/main-state";
import { copierServiceOf } from "../../../../../packages/workspace/src/lib/workspace-host/main-contract/copier";
import {
  mainServicesOf,
  standInMain,
} from "../../../../../packages/workspace/src/test/helpers/stand-in-main";
import { writeWorkspaceRecord } from "../../../../../packages/workspace/src/test/helpers/workspace-record";

const place = vi.hoisted(() => ({ dir: "" }));
/** The notifications of the app now in the system's list, and every one put up. */
const notifications = vi.hoisted(() => ({
  shown: [] as { body: string; chat: string }[],
  up: new Set<{ body: string; chat: string }>(),
}));
const reported = vi.hoisted((): unknown[] => []);
/** Which chats the person is notified of. */
const preference = vi.hoisted(() => ({
  mode: "always" as "always" | "needs-you",
}));

vi.mock("electron", () => ({
  app: { isPackaged: true, on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => undefined, on: () => undefined },
  Notification: class {
    static isSupported() {
      return true;
    }
    readonly #one: { body: string; chat: string };
    constructor({ body, groupId }: { body: string; groupId: string }) {
      this.#one = { body, chat: groupId };
    }
    close() {
      notifications.up.delete(this.#one);
    }
    on() {}
    once() {}
    show() {
      notifications.shown.push(this.#one);
      notifications.up.add(this.#one);
    }
  },
  powerMonitor: {
    getSystemIdleState: () => "active",
    getSystemIdleTime: () => 0,
    on: () => undefined,
  },
  shell: { trashItem: () => Promise.resolve() },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => path.join(place.dir, "workspace"),
  workspaceMachineDir: () => path.join(place.dir, "workspace", "machine"),
  workspaceWindowDir: () => path.join(place.dir, "window"),
}));
vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    reported.push(error);
  },
}));
vi.mock("./electron-logger", () => {
  const quiet = {
    error: () => undefined,
    info: () => undefined,
    scope: () => quiet,
    warn: () => undefined,
  };
  return { createScopedLogger: () => quiet, logger: quiet };
});
vi.mock("./kept-notifications", () => ({
  noteNotificationUp: () => () => undefined,
  putNotificationsBack: () => Promise.resolve(),
}));
vi.mock("./mac-native", () => ({}));
vi.mock("./upgrade-intros", () => ({
  noteScheduledForIntros: () => undefined,
}));
vi.mock("./trash-journaled", () => ({
  trashAndLocate: () => Promise.resolve(),
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => preference.mode }),
}));
vi.mock("@/electron-main/tray/keeps-running", () => ({
  noteScheduledChats: () => undefined,
}));
vi.mock("@/electron-main/windows/app-in-front", () => ({
  isAppInFront: () => Promise.resolve(false),
}));
vi.mock("@/electron-main/windows/app-window", () => ({
  listChatFromPhone: () => undefined,
}));
/** The window's client of the workspace, over the link each run's port goes to. */
const page = vi.hoisted(() => ({ client: undefined as unknown }));
vi.mock("@/client/rpc/client", () => ({
  // oxlint-disable-next-line studio/no-handmade-rpc-mock -- oRPC's own client, over a real host's port
  rpcClient: {
    get workspace() {
      return page.client;
    },
  },
}));

const { HostLink } = await import("@/client/rpc/host-link");
const { createMessageOptions } = await import("@/client/lib/message-sends");
const { startAgentCompletionNotifications } =
  await import("./agent-completion-notifications");
const { mainStoreFolders } = await import("./main-place");
const { endSignIn, listenForSignIn, receiveSignIn } =
  await import("../auth/sign-in-pages");
const { followAgent } = await import("./follow-agent");
const { draftsReader } = await import("../drafts/follow-sent-drafts");
const { settleSends } = await import("../drafts/settle-sent-drafts");
const { applyDraftOpsInMain, openDrafts, stageIntoDraft, watchDrafts } =
  await import("../drafts/serve-drafts");
const { startSchedules } = await import("../schedules/start-schedules");
const { emitHostEnd } = await import("./workspace-host-runs");
const { expectHostRuns, hostClient } = await import("./workspace-host-client");
const { serveHostRuns } = await import("./workspace-host-process");

/** The steps each journey's host ends at, which name what a reply is scripted and held by. */
const SENDS = [
  "written",
  "unheard",
  "asked",
  "partway",
  "queued",
  "waiting",
] as const;
const RUNS = [
  "due",
  "begins",
  "asked",
  "unheard",
  "twice",
  "checked",
  "lost",
  "over",
] as const;
const SIGN_INS = [
  "pressed",
  "waiting",
  "back",
  "kept",
  "connected",
  "goes-on",
] as const;

/** Replies by the marker their message opens with, one held where the host ends before it. */
const SCRIPTS: Record<string, StubReply[]> = {
  ...Object.fromEntries(
    SENDS.map((step) => [
      `send-${step}`,
      [
        {
          hold: `send-${step}`,
          ...(step === "partway" && { said: "The beds" }),
          text: " are planned.",
        },
      ],
    ]),
  ),
  ...Object.fromEntries(
    RUNS.map((step) => [
      `run-${step}`,
      [
        {
          ...((step === "asked" || step === "unheard" || step === "twice") && {
            hold: `run-${step}`,
          }),
          text: `Watered. [sb:${step === "checked" ? "held" : step === "lost" ? "lost" : "done"}]`,
        },
      ],
    ]),
  ),
  ...Object.fromEntries(
    SIGN_INS.map((step) => [
      `connect-${step}`,
      [
        {
          input: { reason: "So I can read your notes.", slugs: [step] },
          tool: "connect_app",
        },
        {
          ...(step === "goes-on" && { hold: "goes-on" }),
          text: "The notes are in.",
        },
      ],
    ]),
  ),
};
/** What the check of a scheduled run's reply answers, by the marker the reply ends with. */
const SIDE_SCRIPTS: Record<string, StubReply[]> = {
  done: ["It watered.\ndone"],
  held: [{ hold: "run-checked", text: "It watered.\ndone" }],
  lost: [{ hold: "run-lost", text: "Hard to say." }],
};

const device = newDeviceId();
const link = new HostLink();
const window_ = createORPCClient<HostClient["workspace"]>({
  call: (route, input, options) =>
    link.call(["workspace", ...route], input, options),
});

/** What of the workspace's word a step waits for, settled as main hears it. */
const waits = new Set<
  (word: { facts: KnownFacts } | { news: AgentNews }) => void
>();
const newsOf = (when: (news: AgentNews) => boolean) =>
  new Promise<void>((resolve) => {
    const hear: Parameters<typeof waits.add>[0] = (word) => {
      if ("news" in word && when(word.news)) {
        waits.delete(hear);
        resolve();
      }
    };
    waits.add(hear);
  });
/** The facts as main last heard them in the run up. */
let heard: KnownFacts | undefined;
/** Settles once the facts are as `when` says, which they may be already. */
const factsOf = (when: (facts: KnownFacts) => boolean) =>
  new Promise<void>((resolve) => {
    if (heard && when(heard)) {
      resolve();
      return;
    }
    const hear: Parameters<typeof waits.add>[0] = (word) => {
      if ("facts" in word && when(word.facts)) {
        waits.delete(hear);
        resolve();
      }
    };
    waits.add(hear);
  });
/** Heard as the host asks main which guide step a draft is of, before it writes its message. */
let onGuideStep: () => void = () => undefined;
/** Heard once the drafts are settled by what the run just started has. */
let onSettled: () => void = () => undefined;

/**
 * Days ago, as for an app left open: a scheduled run passed while no host ran
 * is caught up, where one from before the launch waits for the person.
 */
const launchedAt = Date.now() - 7 * 24 * 60 * 60 * 1000;
let entry = "";
let modelURI = "" as Awaited<ReturnType<typeof firstModel>>;
let stub: Awaited<ReturnType<typeof startModelStub>>;
let garden: Awaited<ReturnType<typeof startStandInApp>>;
let provider: AIGatewayProviderConfig.Type;
let copier: ReturnType<typeof startMainPlace>;
let runs: ReturnType<typeof serveHostRuns<MessagePort>>;
let current: HostProcess | undefined;
/** The run after, whose process is started ahead, since that takes most of a start. */
let next: HostProcess | undefined;

const rootDir = () => path.join(place.dir, "workspace");
const machineDir = () => path.join(rootDir(), "machine");
/** While this file is there, a scheduled run that began starts no turn. */
const runsHeld = () => path.join(place.dir, "runs-held");

async function firstModel() {
  const [listed] = await fetchModelResultsForProviders([provider], {
    captureException: () => undefined,
    modelCache: noopModelCache,
  });
  const uri = listed?.isOk() ? listed.value[0]?.uri : undefined;
  if (!uri) {
    throw new Error("The scripted model was not listed.");
  }
  return uri;
}

function forkRun(run: number): HostProcess {
  return startHostProcess(entry, {
    build: "0.0.0-test",
    canAnswerTabAsks: false,
    execPath: process.execPath,
    hasCamera: false,
    hasPersonHistory: false,
    hasWindow: true,
    launchedAt,
    parentPid: process.pid,
    run,
    seams: false,
    signInRelay: "https://api.example",
    workspaceMachineDir: machineDir(),
  });
}

/** Links main and the window to the next run, as each hears of one, until main has settled its drafts by it. */
async function startNextRun(): Promise<void> {
  const run = next ?? forkRun(1);
  next = forkRun(run.run + 1);
  current = run;
  const settled = new Promise<void>((resolve) => {
    onSettled = resolve;
  });
  await run.hello;
  await runs.linked(run);
  const { port1, port2 } = new MessageChannel();
  run.grant({ name: "window", t: "port", webContentsId: 1 }, port2);
  // As: a node port, which has the events and methods of the page's.
  link.usePort(port1 as unknown as globalThis.MessagePort);
  await settled;
}

/** Kills the run up, and has main hear it as it hears a crash. */
async function endRun(): Promise<void> {
  const run = current;
  if (!run) {
    throw new Error("No run is up");
  }
  current = undefined;
  heard = undefined;
  run.kill();
  await run.ended;
  emitHostEnd({ cutOff: true, pid: run.pid, reason: "crashed", run: run.run });
  runs.ended(run.run);
}

/** Puts the stand-in app in the workspace once for each sign-in step, under the step's name. */
async function addApps(): Promise<void> {
  const store = await openSyncedStore({
    ...mainStoreFolders("apps"),
    device,
    domain: "apps",
    watch: false,
  });
  await store.apply(
    SIGN_INS.map((slug) => ({
      key: appKey(slug),
      t: "set" as const,
      value: {
        guide: "",
        name: "Garden notes",
        setup: {
          auth: { kind: "oauth" },
          type: "mcp",
          url: `${garden.origin}/mcp`,
        },
      },
    })),
  );
  store.close();
}

/** Main's services with no window, account or person behind them, and its own part of a sign-in. */
function startMain() {
  const keys = new Map<string, string>();
  const main = standInMain({
    models: {
      accountState: {
        lastRead: () => undefined,
        read: () => Promise.resolve("signed-out"),
      },
      getAIProviderConfigs: () => [provider],
      getUser: () => Promise.resolve(undefined),
      keyFiles: {
        canSave: () => Promise.resolve(true),
        read: (name) => {
          const json = keys.get(name);
          return Promise.resolve(
            json === undefined ? { kind: "none" } : { json, kind: "read" },
          );
        },
        write: (name, json) => {
          keys.set(name, json);
          return Promise.resolve({ saved: true });
        },
      },
      modelCache: noopModelCache,
    },
    personData: {
      approximateLocation: () => Promise.resolve(undefined),
      browserHasSiteData: () => Promise.resolve(false),
      readBrowserSites: () => Promise.resolve([]),
    },
    preferences: {
      appSettings: {
        list: () => Promise.resolve([]),
        set: () => Promise.resolve(),
      },
      mayAskForRating: () => false,
      mayKeepHistory: () => true,
      mayOfferFeedback: () => false,
      mayShareActions: () => false,
    },
    tabHost: {
      guideStepOf: () => {
        onGuideStep();
        return Promise.resolve(undefined);
      },
    },
  });
  const values = {
    appVersion: "0.0.0-test",
    deviceId: device,
    nodeExecEnv: {},
    pnpmBinPath: path.join(place.dir, "bin", "pnpm"),
    registryDir: path.join(place.dir, "registry"),
    rootDir: rootDir(),
    runtimeDir: path.join(place.dir, "runtime"),
    systemSkillsDir: path.join(place.dir, "system-skills"),
    userDataDir: place.dir,
    uvBinPath: path.join(place.dir, "bin", "uv"),
    workFoldersDir: path.join(place.dir, "work"),
    workspaceMachineDir: machineDir(),
  } satisfies StartValues;
  installFileChecks({});
  expectHostRuns();
  runs = serveHostRuns<MessagePort>({
    capture: (error) => reported.push(error),
    giveUp: (reason, why) => reported.push(`${reason}: ${why}`),
    makeChannel: () => new MessageChannel(),
    services: () =>
      mainServicesOf(main, {
        copier: copierServiceOf(() => copier),
        hostSetup: {
          installedApps: () => Promise.resolve([]),
          proxyRoute: () => Promise.reject(new Error("No proxy")),
          startValues: () =>
            Promise.resolve({
              loginShellAnswered: true,
              programSearchPath: process.env.PATH ?? "",
              setupAsks: false,
              values,
            }),
        },
        logs: { write: () => undefined },
        signInPages: {
          end: (id, shown) => {
            endSignIn(id, shown);
            return Promise.resolve();
          },
          expectPage: () => Promise.resolve(),
          listen: ({ id }, signal) =>
            Promise.resolve(
              listenForSignIn(
                { callbackAddress: "http://127.0.0.1:1/callback", id },
                signal,
              ),
            ),
        },
      }),
    state: { changes: () => () => undefined, full: () => mainStateOf(main) },
  });
}

/** Main's readers of the workspace's word that a send, a run and a sign-in go by, as `startWorkspace` starts them. */
function startReaders() {
  openDrafts(device, { onDiskFull: () => undefined });
  watchDrafts((snapshot) => {
    drafts = snapshot.drafts;
  });
  const settle = (claimedBefore: number) =>
    settleSends({
      apply: applyDraftOpsInMain,
      claimedBefore,
      deviceId: device,
      lookedOnce: () => copier.lookedOnce(),
      settle: (found) =>
        settleSentDrafts({
          chatsDir: localRecordsLayout(machineDir()).chatsDir,
          deviceId: device,
          drafts: found,
          folderChatsDir: workspaceLayout(rootDir()).chatsDir,
          messagesIn: (chatId) =>
            hostClient().internal.chats.draftMessagesIn({ chatId }),
        }),
      watch: watchDrafts,
    }).then(() => {
      onSettled();
    });
  followAgent([
    draftsReader({ apply: applyDraftOpsInMain, settle }),
    startAgentCompletionNotifications({
      canRevealChat: () => true,
      deviceId: device,
      onFinished: () => undefined,
      revealChat: () => undefined,
      whenOtherDevice: () => Promise.resolve(false),
      whenPhone: () => Promise.resolve(false),
    }),
    startSchedules({ deviceId: device, revealChat: () => undefined }),
    {
      facts: (facts) => {
        heard = facts;
        for (const hear of waits) {
          hear({ facts });
        }
      },
      news: (news) => {
        for (const hear of waits) {
          hear({ news });
        }
      },
      what: "this test",
    },
  ]);
}

beforeAll(async () => {
  place.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "host-ends-")),
  );
  await writeWorkspaceRecord(rootDir());
  fs.mkdirSync(machineDir(), { recursive: true });
  garden = await startStandInApp();
  stub = await startModelStub([], {
    scripts: SCRIPTS,
    sideScripts: SIDE_SCRIPTS,
  });
  provider = {
    apiKey: "stand-in",
    baseURL: stub.baseURL,
    cacheIdentifier: "host-ends",
    displayName: "Scripted",
    id: AIProviderConfigIdSchema.parse("scripted"),
    type: "openai-compatible",
  };
  [entry, modelURI] = await Promise.all([
    buildHost(path.join(place.dir, "host"), [
      // The scheduler starts nothing for a minute after a launch.
      {
        file: "lib/schedule/run-schedules.ts",
        from: "createScheduler({",
        to: "createScheduler({ syncWaitMs: 0,",
      },
      // A run that began waits there while the test holds it (`runsHeld`).
      {
        file: "lib/schedule/run-schedules.ts",
        from: "startRun: (chatId, part) =>",
        to: `startRun: (chatId, part) =>
          process.getBuiltinModule("node:fs").existsSync(${JSON.stringify(runsHeld())})
            ? new Promise(() => {}) :`,
      },
      // Main never hears that the chats of the "unheard" steps are at work.
      {
        file: "lib/agent-facts.ts",
        from: "chatsAtWorkOf(chats)",
        to: 'chatsAtWorkOf(chats.filter((chat) => !JSON.stringify(chat).includes("unheard")))',
      },
      // The host ends at the "connected" step before it tells of the connection.
      {
        file: "lib/apps/settle-connection.ts",
        from: "if (happened) {",
        to: 'if (happened && slug !== "connected") {',
      },
    ]),
    firstModel(),
  ]);
  next = forkRun(1);
  copier = startMainPlace({ device, rootDir: rootDir() });
  await addApps();
  startMain();
  startReaders();
  page.client = createTanstackQueryUtils(window_);
  void runs.startRuns();
  await startNextRun();
}, 60_000);

afterAll(async () => {
  for (const run of [current, next]) {
    run?.kill();
    await run?.ended;
  }
  copier.stop();
  garden.close();
  await stub.close();
  fs.rmSync(place.dir, { force: true, recursive: true });
});

interface Chat {
  id: ChatId;
  sessionId: StoreId.Session;
}

/** Opens a chat as a window does for a draft just sent. */
async function openChat(firstWords: string): Promise<Chat> {
  const sessionId = StoreId.newSessionId();
  const { id } = await window_.chats.ensure({ firstWords, sessionId });
  return { id, sessionId };
}

/** The drafts as main last had them. */
let drafts: readonly Draft[] = [];
let draftsMade = 0;

/** Makes a draft that says `words`, with a file pasted into it. */
async function addDraft(words: string): Promise<Pick<Draft, "id" | "words">> {
  const id = `draft-${String((draftsMade += 1))}`;
  applyDraftOpsInMain([
    {
      draft: { createdAt: Date.now(), id, updatedAt: Date.now(), words },
      type: "create",
    },
  ]);
  await stageIntoDraft({
    content: Buffer.from("tomatoes, beans"),
    draftId: id,
    itemId: `${id}-item`,
    name: "beds.txt",
  });
  return { id, words };
}

/** Sends a draft as a window does: claimed for its chat, then sent, and given back where the send failed. */
async function send(
  { id, sessionId }: Chat,
  draft: Pick<Draft, "id" | "words">,
  { whenDone = false }: { whenDone?: boolean } = {},
): Promise<void> {
  applyDraftOpsInMain([
    {
      at: Date.now(),
      chatId: id,
      device,
      id: draft.id,
      type: "claim",
      words: draft.words,
    },
  ]);
  try {
    await createMessageOptions().mutationFn({
      fromDraft: draft.id,
      id,
      modelURI,
      prompt: draft.words,
      sessionId,
      whenDone,
    });
  } catch {
    applyDraftOpsInMain([{ id: draft.id, type: "release" }]);
  }
}

let rests = 0;

/**
 * Settles once main has heard that every chat that settled is at rest, with
 * the runs of schedules over where `runsToo`: the facts follow the news of
 * it, and an end between the two reads as cutting the chat off. A chat of its
 * own is at work until main hears that it alone is, and then at rest.
 */
async function allAtRest({ runsToo = false } = {}): Promise<void> {
  const marker = `rest-${String((rests += 1))}`;
  SCRIPTS[marker] = [{ hold: marker, text: "Rested." }];
  const words = `[sb:${marker}] Rest`;
  const chat = await openChat(words);
  await send(chat, await addDraft(words));
  await factsOf(
    ({ atWork: { chats } }) =>
      chats.length === 1 && chats.every(({ id }) => id === chat.id),
  );
  const settled = settling(chat);
  stub.release(marker);
  await settled;
  await factsOf(
    ({ atWork, schedules }) =>
      atWork.chats.length === 0 &&
      (!runsToo || schedules.underWay.length === 0),
  );
}

/** Settles as main hears the chat settle. */
const settling = ({ id }: Chat) =>
  newsOf((news) => news.type === "chatSettled" && news.chatId === id);

/** Words without the markers that script the replies. */
const worded = (text: string) => text.replaceAll(/ ?\[sb:[\w-]+\] ?/g, "");

/** What a person sees of a chat: its messages, how it stands, and the notifications of it still up. */
async function seen(chat: Chat) {
  const now = await readChat(chat);
  stood.set(chat, now);
  return now;
}
/** How each chat stood as a test last saw it. */
const stood = new Map<Chat, Awaited<ReturnType<typeof readChat>>>();

async function readChat({ id, sessionId }: Chat) {
  const messages = await window_.message.list({ id, sessionId });
  const chat = await window_.chats.byId({ id });
  return {
    messages: messages.flatMap((message) =>
      message.role === "session-context"
        ? []
        : [
            [
              message.role,
              ...message.parts.flatMap((part) => {
                switch (part.type) {
                  case "data-attachments": {
                    return part.data.files.map(({ filename }) => filename);
                  }
                  case "data-appEvent": {
                    return part.data.events.map(({ event }) => event);
                  }
                  case "data-scheduledRun": {
                    return [part.data.nudge === undefined ? "run" : "nudge"];
                  }
                  case "text": {
                    return [worded(part.text)];
                  }
                  default: {
                    return [];
                  }
                }
              }),
            ].join(": "),
          ],
    ),
    notifications: [...notifications.up]
      .filter((one) => one.chat === id)
      .map(({ body }) => worded(body)),
    status: chat?.status,
    working: chat?.working,
  };
}

/** How long a chat may take to come to stand as a person should see it. */
const SOON = { timeout: 10_000 };

/** Where a draft is, as a person finds it: gone, on its way, or theirs with its words and files. */
function standingOf({ id }: Pick<Draft, "id">): string {
  const draft = drafts.find((each) => each.id === id);
  if (draft === undefined) {
    return "gone";
  }
  const files = (draft.inFolder ?? []).map((item) => path.basename(item.path));
  return isOnItsWay(draft) ? "on its way" : [draft.words, ...files].join(": ");
}

const INTERRUPTED = "Interrupted when Instrument ran into a problem";

afterEach(async () => {
  await allAtRest();
  expect(reported).toEqual([]);
});

describe("a person's send, the host ending", { timeout: 30_000 }, () => {
  it.each<{
    at: string;
    /** Where the drafts sent are once the next run is up. */
    drafts?: string[];
    /** The chat once the next run is up. */
    has: { messages: string[]; notifications: string[]; status: string };
    marker?: (typeof SENDS)[number];
    /** A second message sent while the first is answered: into its turn, or for when it is done. */
    second?: "now" | "when-done";
    until: (chat: Chat) => Promise<unknown>;
  }>([
    {
      at: "before its message is written",
      drafts: ["Plan the beds: beds.txt"],
      has: { messages: [], notifications: [], status: "idle" },
      until: () =>
        new Promise<void>((resolve) => {
          onGuideStep = resolve;
        }),
    },
    {
      at: "as its message is written",
      has: {
        messages: ["user: Plan the beds: beds.txt", "assistant"],
        notifications: [INTERRUPTED],
        status: "failed",
      },
      marker: "written",
      until: () => newsOf((news) => news.type === "messageWritten"),
    },
    {
      at: "before main hears the chat is at work",
      has: {
        messages: ["user: Plan the beds: beds.txt", "assistant"],
        notifications: [INTERRUPTED],
        status: "failed",
      },
      marker: "unheard",
      until: () => stub.reached("send-unheard"),
    },
    {
      at: "as the model is asked",
      has: {
        messages: ["user: Plan the beds: beds.txt", "assistant"],
        notifications: [INTERRUPTED],
        status: "failed",
      },
      marker: "asked",
      until: () => stub.reached("send-asked"),
    },
    {
      at: "partway through the reply",
      // Words still arriving are in no record.
      has: {
        messages: ["user: Plan the beds: beds.txt", "assistant"],
        notifications: [INTERRUPTED],
        status: "failed",
      },
      marker: "partway",
      until: async (chat) => {
        for await (const event of await window_.message.live.feed(chat)) {
          if (JSON.stringify(event).includes("The beds")) {
            return;
          }
        }
      },
    },
    {
      at: "once the chat settled",
      has: {
        messages: ["user: Plan the beds: beds.txt", "assistant: Done."],
        notifications: ["Done."],
        status: "idle",
      },
      until: async (chat) => {
        await settling(chat);
        await allAtRest();
      },
    },
    {
      at: "with a second message in the turn",
      drafts: ["gone", "gone"],
      has: {
        messages: [
          "user: Plan the beds: beds.txt",
          "assistant",
          "user: And the paths: beds.txt",
          "assistant",
        ],
        notifications: [INTERRUPTED],
        status: "failed",
      },
      marker: "queued",
      second: "now",
      until: () => stub.reached("send-queued"),
    },
    {
      at: "with a second message for when it is done",
      drafts: ["gone", "And the paths: beds.txt"],
      has: {
        messages: ["user: Plan the beds: beds.txt", "assistant"],
        notifications: [INTERRUPTED],
        status: "failed",
      },
      marker: "waiting",
      second: "when-done",
      until: () => stub.reached("send-waiting"),
    },
  ])("$at", async ({ drafts: left = ["gone"], has, marker, second, until }) => {
    const words = `${marker ? `[sb:send-${marker}] ` : ""}Plan the beds`;
    const chat = await openChat(words);
    const sent = [await addDraft(words)];
    const reached = until(chat);
    const sends = sent.map((draft) => send(chat, draft));
    await reached;
    if (second) {
      const draft = await addDraft("And the paths");
      sent.push(draft);
      await send(chat, draft, { whenDone: second === "when-done" });
    }
    onGuideStep = () => undefined;

    await endRun();
    await startNextRun();
    await Promise.all(sends);

    expect(sent.map(standingOf)).toEqual(left);
    await expect
      .poll(() => seen(chat), SOON)
      .toEqual({ ...has, working: false });
  });

  it("sends a draft the person got back", async () => {
    const chat = await openChat("Plan the beds");
    const draft = await addDraft("Plan the beds");
    const asked = new Promise<void>((resolve) => {
      onGuideStep = resolve;
    });
    const sending = send(chat, draft);
    await asked;
    onGuideStep = () => undefined;
    await endRun();
    await startNextRun();
    await sending;

    await send(chat, draft);

    await expect
      .poll(() => seen(chat), SOON)
      .toEqual({
        messages: ["user: Plan the beds: beds.txt", "assistant: Done."],
        notifications: ["Done."],
        status: "idle",
        working: false,
      });
    expect(standingOf(draft)).toBe("gone");
  });
});

/** A day before today, as records and schedules write it. */
const dayBefore = (days: number) =>
  new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Schedules a chat for a time the day before, as one set the day before that, and ends the run of the host: the next one catches the time up. */
async function missRun(chat: Chat, step: (typeof RUNS)[number]): Promise<void> {
  await window_.chats.changeSchedule({
    change: {
      kind: "restore",
      schedule: {
        name: `[sb:run-${step}] Every morning`,
        paused: false,
        rule: { start: `${dayBefore(1)}T08:00:00`, timeZone: "UTC" },
        runsOn: device,
      },
    },
    id: chat.id,
  });
  await endRun();
  const settings = path.join(
    localRecordsLayout(machineDir()).chatsDir,
    chat.id,
    `settings.${device}.jsonl`,
  );
  fs.writeFileSync(
    settings,
    fs
      .readFileSync(settings, "utf8")
      .replaceAll(`"at":"${dayBefore(0)}`, `"at":"${dayBefore(2)}`),
  );
}

describe("a scheduled run, the host ending", { timeout: 30_000 }, () => {
  /** Settles once the run's reply is told of and at rest, and its check is held. */
  const checked = (step: "checked" | "lost") => async (chat: Chat) => {
    await Promise.all([settling(chat), stub.reached(`run-${step}`)]);
    await allAtRest();
  };

  it.each<{
    at: string;
    /** Whether the run is asked to go on from where it was cut off. */
    nudged?: true;
    step: (typeof RUNS)[number];
    until?: (chat: Chat) => Promise<unknown>;
  }>([
    { at: "before it came due", step: "due" },
    {
      at: "as it begins",
      step: "begins",
      until: ({ id }) => {
        fs.writeFileSync(runsHeld(), "");
        return factsOf(({ schedules }) =>
          schedules.underWay.some((run) => run.chatId === id),
        );
      },
    },
    {
      at: "as the model is asked",
      nudged: true,
      step: "asked",
      until: () => stub.reached("run-asked"),
    },
    {
      at: "before main hears the chat is at work",
      nudged: true,
      step: "unheard",
      until: () => stub.reached("run-unheard"),
    },
    {
      at: "as its reply is checked",
      step: "checked",
      until: checked("checked"),
    },
    {
      at: "as its reply is checked, with an answer that can’t be read",
      step: "lost",
      until: checked("lost"),
    },
    {
      at: "once it is over",
      step: "over",
      until: async (chat) => {
        await settling(chat);
        await allAtRest({ runsToo: true });
      },
    },
  ])("$at", async ({ nudged, step, until }) => {
    const chat = await openChat("Water the garden");
    const settled = settling(chat);
    await send(chat, await addDraft("Water the garden"));
    await settled;
    await allAtRest();
    await missRun(chat, step);
    const reached = until?.(chat);
    await startNextRun();
    if (reached) {
      await reached;
      await endRun();
      fs.rmSync(runsHeld(), { force: true });
      stub.release(`run-${step}`);
      await startNextRun();
    }

    await expect
      .poll(() => seen(chat), SOON)
      .toEqual({
        messages: [
          "user: Water the garden: beds.txt",
          "assistant: Done.",
          "user: run",
          ...(nudged ? ["assistant", "user: nudge"] : []),
          "assistant: Watered.",
        ],
        notifications: ["Done.", "Watered."],
        status: "idle",
        working: false,
      });
    expect(
      notifications.shown.flatMap((one) =>
        one.chat === chat.id ? [worded(one.body)] : [],
      ),
    ).toEqual(["Done.", ...(nudged ? [INTERRUPTED] : []), "Watered."]);
  });

  it("as the model is asked, and again as its nudge asks it", async () => {
    const chat = await openChat("Water the garden");
    const settled = settling(chat);
    await send(chat, await addDraft("Water the garden"));
    await settled;
    await allAtRest();
    await missRun(chat, "twice");
    const asked = stub.reached("run-twice");
    await startNextRun();
    await asked;
    await endRun();
    const timesAsked = () =>
      stub.requests.filter(({ script }) => script === "run-twice").length;
    const askedBefore = timesAsked();
    await startNextRun();
    // The model is asked once the nudge is on disk; the chat shows it sooner.
    await expect.poll(timesAsked, SOON).toBeGreaterThan(askedBefore);
    await factsOf(({ atWork: { chats } }) =>
      chats.some(({ id }) => id === chat.id),
    );
    await endRun();
    await startNextRun();

    const stopped = "Scheduled run stopped before it finished";
    await expect
      .poll(() => seen(chat), SOON)
      .toMatchObject({
        messages: [
          "user: Water the garden: beds.txt",
          "assistant: Done.",
          "user: run",
          "assistant",
          "user: nudge",
          "assistant",
        ],
        notifications: ["Done.", stopped],
        working: false,
      });
    expect(
      notifications.shown.flatMap((one) =>
        one.chat === chat.id ? [worded(one.body)] : [],
      ),
    ).toEqual(["Done.", INTERRUPTED, INTERRUPTED, stopped]);
  });
});

it.each([
  {
    says: "Scheduled run stopped before it finished",
    tells: "always" as const,
  },
  { says: "Stopped before it finished", tells: "needs-you" as const },
])(
  "says once that a scheduled run in a chat with no model stopped, notified $tells",
  { timeout: 30_000 },
  async ({ says, tells }) => {
    preference.mode = tells;
    onTestFinished(() => {
      preference.mode = "always";
    });
    const chat = await openChat("Water the garden");
    await missRun(chat, "due");
    const settled = settling(chat);
    await startNextRun();
    await settled;
    const failed = {
      messages: ["user: run", "assistant"],
      notifications: [says],
      status: "failed",
      working: false,
    };
    await expect.poll(() => seen(chat), SOON).toEqual(failed);
    await allAtRest({ runsToo: true });

    // Nor again in the next run of the host, whose own send settles after it looked.
    await endRun();
    await startNextRun();
    const other = await openChat("Plan the paths");
    const answered = settling(other);
    await send(other, await addDraft("Plan the paths"));
    await answered;

    expect(await seen(chat)).toEqual(failed);
    expect(
      notifications.shown.filter((one) => one.chat === chat.id),
    ).toHaveLength(1);
  },
);

describe("an app sign-in, the host ending", { timeout: 30_000 }, () => {
  /** Settles with how the window's apps have an app, once it is as `when` says. */
  const statusOf = async (slug: string, when = (_: string) => true) => {
    for await (const { apps } of await window_.apps.live.list()) {
      const status = apps.find((app) => app.slug === slug)?.status;
      if (status !== undefined && when(status)) {
        return status;
      }
    }
    return undefined;
  };
  /** Presses Connect on the chat's card, goes through the page it opens, and settles with how the person hears it ended. */
  const connect = async (
    slug: string,
    { id }: Chat,
    onPage: (comeBack: () => Promise<string>) => Promise<string> = (comeBack) =>
      comeBack(),
  ) => {
    const started = await window_.apps.startOAuth({
      chatId: id,
      origin: garden.origin,
      slug,
    });
    if (!("url" in started)) {
      return started.status;
    }
    const state = new URL(started.url).searchParams.get("state") ?? "";
    return onPage(
      async () =>
        (await receiveSignIn(new URLSearchParams({ code: "code", state })))
          .kind,
    );
  };
  const cardsOf = ({ id }: Chat) =>
    hostClient().internal.chats.openAsks({ chatId: id });

  it.each<{
    at: string;
    /** How the person hears the sign-in ended: on the browser's page, or from the button they pressed. */
    ends: string;
    /** What of the app's server the sign-in waits on as the host ends. */
    hold?: SignInAsk;
    /** The browser comes back only once the host has ended. */
    onPage?: true;
    step: (typeof SIGN_INS)[number];
  }>([
    {
      at: "before its page opens",
      ends: "LinkClosedError",
      hold: "register",
      step: "pressed",
    },
    {
      at: "while its page is open",
      ends: "expired",
      onPage: true,
      step: "waiting",
    },
    {
      at: "as the browser comes back",
      ends: "expired",
      hold: "token",
      step: "back",
    },
    {
      at: "with its keys saved",
      ends: "expired",
      hold: "tools",
      step: "kept",
    },
  ])(
    "$at, connects when tried again from its card",
    async ({ ends, hold, onPage, step }) => {
      const chat = await askToConnect(step);
      const holding = hold && garden.hold(hold);
      let open = (): void => undefined;
      const opened = new Promise<void>((resolve) => {
        open = resolve;
      });
      let end = (): void => undefined;
      const ended = new Promise<void>((resolve) => {
        end = resolve;
      });
      const ending = connect(step, chat, async (comeBack) => {
        open();
        await (onPage && ended);
        return comeBack();
      }).catch((error: unknown) =>
        error instanceof Error ? error.name : String(error),
      );
      await (holding ? holding.reached : opened);
      await endRun();
      holding?.release();
      await startNextRun();
      end();

      expect(await ending).toBe(ends);
      expect(await statusOf(step)).toBe("needs-sign-in");
      expect(await cardsOf(chat)).toHaveLength(1);

      expect(await connect(step, chat)).toBe("connected");
      await expect
        .poll(() => seen(chat), SOON)
        .toEqual({
          messages: [
            "user: Read my notes: beds.txt",
            "assistant",
            "user: connected",
            "assistant: The notes are in.",
          ],
          notifications: ["Connect Garden notes", "The notes are in."],
          status: "idle",
          working: false,
        });
      expect(await cardsOf(chat)).toEqual([]);
    },
  );

  /** Sends a message whose reply puts up a card to connect the step's app. */
  async function askToConnect(step: (typeof SIGN_INS)[number]) {
    const words = `[sb:connect-${step}] Read my notes`;
    const chat = await openChat(words);
    const settled = settling(chat);
    await send(chat, await addDraft(words));
    await settled;
    await allAtRest();
    return chat;
  }

  it("as the app is connected, has the chat go on", async () => {
    const chat = await askToConnect("connected");
    const isConnected = statusOf("connected", (now) => now === "connected");
    const ending = connect("connected", chat);
    await isConnected;
    await endRun();
    await startNextRun();
    await ending;

    const upTo = [
      "user: Read my notes: beds.txt",
      "assistant",
      "user: connected",
    ];
    const wentOn = {
      messages: [...upTo, "assistant: The notes are in."],
      notifications: ["Connect Garden notes", "The notes are in."],
      status: "idle",
      working: false,
    };
    // The run that ended can have begun the reply by then: the next test's end.
    const wasInterrupted = {
      messages: [...upTo, "assistant"],
      notifications: ["Connect Garden notes", INTERRUPTED],
      status: "failed",
      working: false,
    };
    await expect
      .poll(() => seen(chat), SOON)
      .toEqual(expect.toBeOneOf([wentOn, wasInterrupted]));
    expect(await statusOf("connected")).toBe("connected");
  });

  it("as the chat goes on, says the chat was interrupted", async () => {
    const chat = await askToConnect("goes-on");
    expect(await connect("goes-on", chat)).toBe("connected");
    await stub.reached("goes-on");
    await endRun();
    await startNextRun();

    await expect
      .poll(() => seen(chat), SOON)
      .toEqual({
        messages: [
          "user: Read my notes: beds.txt",
          "assistant",
          "user: connected",
          "assistant",
        ],
        notifications: ["Connect Garden notes", INTERRUPTED],
        status: "failed",
        working: false,
      });
    expect(await statusOf("goes-on")).toBe("connected");
  });
});

it("does nothing twice in the runs after", async () => {
  await endRun();
  await startNextRun();
  const chat = await openChat("Plan the paths");
  const settled = settling(chat);
  await send(chat, await addDraft("Plan the paths"));
  await settled;

  // Less the empty replies: a message left unanswered behind a reply that was
  // cut off gets its own only as a later run opens the chat.
  const said = ({ messages, ...rest }: Awaited<ReturnType<typeof seen>>) => ({
    ...rest,
    messages: messages.filter((message) => message !== "assistant"),
  });
  const before = [...stood];
  const after = await Promise.all(before.map(([each]) => seen(each)));
  expect(after.map(said)).toEqual(before.map(([, each]) => said(each)));
}, 30_000);
