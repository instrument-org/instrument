import { type Draft, isOnItsWay } from "@/shared/drafts";
import {
  type HostProcess,
  type ShellProcess,
  buildHost,
  buildShell,
  startHostProcess,
  startShellProcess,
} from "@/tests/host-process";
import { startMainPlace } from "@/tests/main-place";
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
  type HostClient,
  type StartValues,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MessageChannel, type MessagePort } from "node:worker_threads";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { type KnownFacts } from "./agent-facts";
import {
  startModelStub,
  type StubReply,
} from "../../../../../.agents/skills/studio-chrome-devtools/scripts/drive/model-stub.mjs";
import {
  createRandom,
  type Random,
} from "../../../../../packages/workspace/src/lib/records/seeded-random";
import { mainStateOf } from "../../../../../packages/workspace/src/lib/workspace-host/main-state";
import { copierServiceOf } from "../../../../../packages/workspace/src/lib/workspace-host/main-contract/copier";
import {
  mainServicesOf,
  standInMain,
} from "../../../../../packages/workspace/src/test/helpers/stand-in-main";
import { writeWorkspaceRecord } from "../../../../../packages/workspace/src/test/helpers/workspace-record";

const place = vi.hoisted(() => ({ dir: "" }));
const reported = vi.hoisted((): unknown[] => []);
vi.mock("electron", () => ({
  app: { isPackaged: true, on: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => undefined, on: () => undefined },
  Notification: { isSupported: () => false },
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
vi.mock("./mac-native", () => ({}));
vi.mock("./trash-journaled", () => ({
  trashAndLocate: () => Promise.resolve(),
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
const { followAgent } = await import("./follow-agent");
const { draftsReader } = await import("../drafts/follow-sent-drafts");
const { settleSends } = await import("../drafts/settle-sent-drafts");
const { applyDraftOpsInMain, openDrafts, stageIntoDraft, watchDrafts } =
  await import("../drafts/serve-drafts");
const { startSchedules } = await import("../schedules/start-schedules");
const { emitHostEnd } = await import("./workspace-host-runs");
const { expectHostRuns, hostClient } = await import("./workspace-host-client");
const { serveHostRuns } = await import("./workspace-host-process");

/**
 * Kills the host in a process of its own again and again while people's
 * chats go on in it, and checks what they have once the next run is up:
 * every message sent is in its chat once or a draft again, answered at most
 * once, no command run twice, no chat left working, each turn cut off said
 * to be, answered cards settled and open ones still answerable, the logs
 * whole, and the chat list the same as one made anew from the records.
 *
 * A round's seed picks what is done and where each kill lands: at a moment,
 * or before, after or halfway through one write to a file
 * (`crash-points.ts`). What runs meanwhile takes its own time, so a seed
 * that failed can need a few runs to fail again. A failure prints the round
 * step by step. Not checked: notifications, and processes left behind,
 * which main ends (`host-process-trees.test.ts`).
 *
 * `HOST_CRASHES_ROUNDS` runs more rounds, of about 4 seconds and 5 kills
 * each, and `HOST_CRASHES_FROM` starts them at another seed:
 *
 *     HOST_CRASHES_FROM=100 HOST_CRASHES_ROUNDS=200 pnpm --filter @instrument-org/studio exec vitest run src/electron-main/lib/host-crashes.test.ts
 */
const { env }: { env: Record<string, string | undefined> } = process;
const FROM = Number(env.HOST_CRASHES_FROM ?? 1);
const ROUNDS = Number(env.HOST_CRASHES_ROUNDS ?? 3);

/** Each message's replies, by the token its words open with. */
const SCRIPTS: Record<string, StubReply[]> = {};

const device = newDeviceId();
const link = new HostLink();
const window_ = createORPCClient<HostClient["workspace"]>({
  call: (route, input, options) =>
    link.call(["workspace", ...route], input, options),
});

/** The facts as main last heard them in the run up. */
let heard: KnownFacts | undefined;
let drafts: readonly Draft[] = [];

const launchedAt = Date.now();
let entry = "";
let shellEntry = "";
let modelURI = "" as Awaited<ReturnType<typeof firstModel>>;
let stub: Awaited<ReturnType<typeof startModelStub>>;
let provider: AIGatewayProviderConfig.Type;
let copier: ReturnType<typeof startMainPlace>;
let runs: ReturnType<typeof serveHostRuns<MessagePort>>;
let current: HostProcess | undefined;
let next: HostProcess | undefined;
/** How many looks at the drafts, one as each run comes up, are under way. */
let settling = 0;
let startedRun = 0;
let stopping = false;
let crashes = 0;
/** Where each crash ended the host, counted. */
const endedAt = new Map<string, number>();
const shells = new Set<ShellProcess>();

const rootDir = () => path.join(place.dir, "workspace");
const machineDir = () => path.join(rootDir(), "machine");
const chatsDir = () => localRecordsLayout(machineDir()).chatsDir;
const workDir = (id: string) => path.join(place.dir, "work", id);
const crashNote = () => path.join(place.dir, "crashed-at");
const sleep = (ms: number) =>
  // oxlint-disable-next-line studio/no-real-wait -- the moment a real process is killed is the thing under test, and a seed picks it
  new Promise((resolve) => setTimeout(resolve, ms));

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
  return startHostProcess(
    entry,
    {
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
      workspaceMachineDir: machineDir(),
    },
    { crashPoints: true },
  );
}

/** Between runs, before the next starts: what a round does to the folders with no host up. */
let betweenRuns: (() => void) | undefined;
let armNext: Parameters<HostProcess["crashAt"]>[0] | undefined;
let story: (line: string) => void = () => undefined;

/** Main's supervisor, less its waits and its limit: links each run, and starts the next as one ends. */
async function superviseRuns() {
  for (let number = 1; !stopping; number++) {
    const run: HostProcess = next ?? forkRun(number);
    next = forkRun(number + 1);
    betweenRuns?.();
    betweenRuns = undefined;
    if (armNext) {
      run.crashAt(armNext);
      armNext = undefined;
    }
    current = run;
    void (async () => {
      await run.hello;
      await runs.linked(run);
      startedRun = Math.max(startedRun, run.run);
      const { port1, port2 } = new MessageChannel();
      run.grant({ name: "window", t: "port", webContentsId: 1 }, port2);
      // As: a node port, which has the events and methods of the page's.
      link.usePort(port1 as unknown as globalThis.MessagePort);
    })().catch(() => undefined);
    await run.ended;
    current = undefined;
    heard = undefined;
    if (!stopping) {
      crashes += 1;
      let at = "at a moment";
      try {
        at = fs.readFileSync(crashNote(), "utf8");
        fs.rmSync(crashNote());
      } catch {
        // Killed from outside.
      }
      story(`run ${run.run} ended: ${at.replaceAll(place.dir, "")}`);
      const kind = at
        .replaceAll(place.dir, "")
        .replaceAll(/dev_\w+/g, "<device>")
        .replaceAll(/ses_\w+/g, "<session>")
        .replaceAll(/msg_\w+/g, "<message>")
        .replaceAll(/sha256-\w+/g, "<hash>")
        .replaceAll(/\d{4}-\d\d-\d\d-[\w-]+/g, "<chat>")
        .replaceAll(/\.?[\w-]*\d{3,}[\w.-]*/g, "<n>");
      endedAt.set(kind, (endedAt.get(kind) ?? 0) + 1);
    }
    emitHostEnd({
      cutOff: true,
      pid: run.pid,
      reason: "crashed",
      run: run.run,
    });
    runs.ended(run.run);
    for (const shell of shells) {
      shell.child.kill("SIGKILL");
    }
  }
}

let trashed = 0;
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
      guideStepOf: () => Promise.resolve(undefined),
      isChatInFront: () => Promise.resolve(false),
    },
    telemetry: { captureException: (error) => reported.push(error) },
    trash: {
      move: async (item) => {
        const id = String((trashed += 1));
        const to = path.join(place.dir, "trash", id);
        fs.mkdirSync(to, { recursive: true });
        fs.writeFileSync(path.join(to, "from"), item);
        await fs.promises.rename(item, path.join(to, "item"));
        return id;
      },
      putBack: async (id) => {
        const from = path.join(place.dir, "trash", id);
        await fs.promises.rename(
          path.join(from, "item"),
          fs.readFileSync(path.join(from, "from"), "utf8"),
        );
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
        logs: {
          write: () => undefined,
        },
        processes: {
          treeSettled: () => undefined,
          treeStarted: () => undefined,
        },
        shell: {
          exited: async ({ pid }) => ({
            code: await ([...shells].find((each) => each.pid === pid)?.exited ??
              Promise.resolve(1)),
          }),
          start: ({ run }) => {
            const host = current;
            if (host?.run !== run) {
              return Promise.reject(new Error("That run has ended"));
            }
            const { port1, port2 } = new MessageChannel();
            const shell = startShellProcess(shellEntry, port1, () => undefined);
            shells.add(shell);
            void shell.exited.then(() => shells.delete(shell));
            host.grant({ name: "shell", t: "port" }, port2);
            return Promise.resolve({ pid: shell.pid });
          },
        },
      }),
    state: { changes: () => () => undefined, full: () => mainStateOf(main) },
  });
}

function startReaders() {
  openDrafts(device, { onDiskFull: () => undefined });
  watchDrafts((snapshot) => {
    for (const draft of snapshot.drafts) {
      const before = drafts.find((each) => each.id === draft.id);
      if (before?.send?.stage !== draft.send?.stage) {
        story(`    ${draft.id} is ${draft.send?.stage ?? "a draft"}`);
      }
    }
    for (const draft of drafts) {
      if (!snapshot.drafts.some((each) => each.id === draft.id)) {
        story(`    ${draft.id} is done with`);
      }
    }
    drafts = snapshot.drafts;
  });
  const settle = (claimedBefore: number) => {
    settling += 1;
    return settleSends({
      apply: applyDraftOpsInMain,
      claimedBefore,
      deviceId: device,
      lookedOnce: () => copier.lookedOnce(),
      settle: (found) =>
        settleSentDrafts({
          chatsDir: chatsDir(),
          deviceId: device,
          drafts: found,
          folderChatsDir: workspaceLayout(rootDir()).chatsDir,
          messagesIn: (chatId) =>
            hostClient().internal.chats.draftMessagesIn({ chatId }),
        }),
      watch: watchDrafts,
    }).finally(() => {
      settling -= 1;
    });
  };
  followAgent([
    draftsReader({ apply: applyDraftOpsInMain, settle }),
    startSchedules({ deviceId: device, revealChat: () => undefined }),
    {
      facts: (facts) => {
        heard = facts;
      },
      what: "this test",
    },
  ]);
}

beforeAll(async () => {
  place.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "host-crashes-")),
  );
  await writeWorkspaceRecord(rootDir());
  fs.mkdirSync(machineDir(), { recursive: true });
  stub = await startModelStub([], { scripts: SCRIPTS });
  provider = {
    apiKey: "stand-in",
    baseURL: stub.baseURL,
    cacheIdentifier: "host-crashes",
    displayName: "Scripted",
    id: AIProviderConfigIdSchema.parse("scripted"),
    type: "openai-compatible",
  };
  entry = await buildHost(path.join(place.dir, "host"), [
    {
      file: "lib/schedule/run-schedules.ts",
      from: "createScheduler({",
      to: "createScheduler({ syncWaitMs: 0,",
    },
    {
      file: "lib/schedule/scheduler.ts",
      from: 'const START_GAP_MS = ms("60 seconds")',
      to: "const START_GAP_MS = 0",
    },
  ]);
  shellEntry = await buildShell(path.join(place.dir, "shell"));
  modelURI = await firstModel();
  copier = startMainPlace({ device, rootDir: rootDir() });
  startMain();
  startReaders();
  page.client = createTanstackQueryUtils(window_);
  void runs.startRuns();
  void superviseRuns();
}, 120_000);

afterAll(async () => {
  stopping = true;
  for (const run of [current, next]) {
    run?.kill();
    await run?.ended;
  }
  for (const shell of shells) {
    shell.child.kill("SIGKILL");
  }
  copier.stop();
  await stub.close();
  console.info(
    `${crashes} crashes\n${[...endedAt]
      .toSorted(([, a], [, b]) => b - a)
      .map(([at, count]) => `${String(count).padStart(5)} ${at}`)
      .join("\n")}`,
  );
  fs.rmSync(place.dir, { force: true, recursive: true });
});

type Kind =
  | "words"
  | "slow"
  | "shell"
  | "shells"
  | "background"
  | "task"
  | "question"
  | "memory"
  | "schedule";

/** A message the person sent, and what they were told of it. */
interface Said {
  draft?: string;
  /** The message it takes the place of. */
  edits?: Said;
  kind: Kind;
  /** The send was answered, refused, or not yet either. */
  outcome: "accepted" | "refused" | "waiting";
  /** Times the person asked for the turn again. */
  retries: number;
  token: string;
  /** Undo Send or a Stop may have taken it back. */
  mayBeTakenBack?: true;
  whenDone?: boolean;
  why?: string;
  words: string;
}

interface Chat {
  id: ChatId;
  /** What each mark may be now: one value, or two while a change of it was cut off. */
  archived: Set<boolean>;
  title: Set<string | undefined>;
  deleted: Set<boolean>;
  putBack?: string[];
  /** A kill during its delete can leave its work folder, which goes last. */
  deleteWasCut?: true;
  /** Work under way as it was deleted may fail and say so. */
  everDeleted?: true;
  answers: {
    ask: string;
    outcome: Said["outcome"];
    replied: string;
    /** A Stop closed the card before its answer reached the agent. */
    mayBeStopped?: true;
  }[];
  /** An edit stopped the turn, and was cut off before its message was written. */
  editWasCut?: true;
  said: Said[];
  scheduled?: Said;
  sessionId: StoreId.Session;
}

const bash = (command: string, extra: Record<string, unknown> = {}) => ({
  tools: [{ input: { command, ...extra }, tool: "bash" }],
});

function scriptOf(token: string, kind: Kind, random: Random): void {
  const answer = `answer-${token}`;
  const once = (name: string) =>
    `echo ${name} >> ledger.txt; sleep ${(random.int(0, 3) / 10).toFixed(1)}; echo ${name} done`;
  const scripts: Record<Kind, StubReply[]> = {
    background: [
      bash(once(token)),
      bash(`(sleep 0.3; echo late-${token} >> ledger.txt) &`),
      answer,
    ],
    memory: [
      bash(`instrument memory save ${token} <<'EOF'\nFact ${token}.\nEOF`),
      answer,
    ],
    question: [
      {
        input: {
          questions: [
            {
              choices: [{ label: "Yes" }, { label: "No" }],
              header: "Beds",
              question: `Shall I ${token}?`,
            },
          ],
        },
        tool: "choose",
      },
      answer,
    ],
    schedule: [bash(once(token)), answer],
    shell: [bash(once(token)), answer],
    shells: [
      bash(once(`${token}-1`)),
      { text: `partway-${token}`, ...bash(once(`${token}-2`)) },
      answer,
    ],
    slow: [
      { paceMs: random.int(5, 40), text: `Let me think it over. ${answer}` },
    ],
    task: [
      bash(
        `instrument task new --name 'Job ${token}' <<'EOF'\n[sb:${token}-child] Count.\nEOF`,
      ),
      `started-${token}`,
      answer,
    ],
    words: [answer],
  };
  SCRIPTS[token] = scripts[kind];
  if (kind === "task") {
    SCRIPTS[`${token}-child`] = [
      bash(once(`${token}-child`)),
      `answer-${token}-child`,
    ];
  }
}

const KINDS: Kind[] = [
  "words",
  "slow",
  "slow",
  "shell",
  "shells",
  "background",
  "task",
  "question",
  "memory",
];

type Message = Awaited<ReturnType<typeof window_.message.list>>[number];

const textOf = (message: Message) =>
  message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");

class Round {
  readonly broken: string[] = [];
  readonly story: string[] = [];
  readonly #chats: Chat[] = [];
  readonly #random: Random;
  readonly #seed: number;
  readonly #startedAt = Date.now();
  readonly #under = new Set<Promise<void>>();
  #said = 0;

  constructor(seed: number) {
    this.#seed = seed;
    this.#random = createRandom(seed);
    story = (line) => this.#note(line);
  }

  #note(line: string) {
    const told = `${String(Date.now() - this.#startedAt).padStart(6)} ${line}`;
    this.story.push(told);
  }

  /** Does something as a person does, noting how it went, without waiting for it. */
  #do(
    what: string,
    act: () => Promise<unknown>,
    done?: (error?: unknown) => void,
  ) {
    this.#note(what);
    const under = act()
      .then(
        () => {
          this.#note(`  ${what}: went through`);
          done?.();
        },
        (error: unknown) => {
          this.#note(
            `  ${what}: failed (${error instanceof Error ? `${error.name}: ${error.message}` : String(error)})`,
          );
          if (
            !(error instanceof Error) ||
            (error.name !== "LinkClosedError" &&
              // A Stop on its way closed the card first.
              error.message !== "That question was already answered." &&
              !this.#chats.some((chat) => chat.everDeleted))
          ) {
            this.#odd(`${what} failed with ${String(error)}`, error);
          }
          done?.(error);
        },
      )
      .finally(() => this.#under.delete(under));
    this.#under.add(under);
  }

  #odd(what: string, error?: unknown) {
    this.broken.push(
      `${what}${error instanceof Error && error.cause ? ` (${String(error.cause)})` : ""}`,
    );
  }

  async #open(): Promise<void> {
    const sessionId = StoreId.newSessionId();
    const { id } = await window_.chats.ensure({
      firstWords: `Round ${this.#seed}`,
      sessionId,
    });
    this.#chats.push({
      answers: [],
      archived: new Set([false]),
      deleted: new Set([false]),
      id,
      said: [],
      sessionId,
      title: new Set([undefined]),
    });
  }

  #newSaid(kind: Kind): Said {
    const token = `r${this.#seed}-${(this.#said += 1)}`;
    scriptOf(token, kind, this.#random);
    return {
      kind,
      outcome: "waiting",
      retries: 0,
      token,
      words: `[sb:${token}] Do ${token}`,
    };
  }

  /** Sends a draft with a file, as a window does. */
  #send(chat: Chat, { whenDone = false } = {}) {
    const said = this.#newSaid(this.#random.pick(KINDS));
    said.whenDone = whenDone;
    const draft = `draft-${said.token}`;
    said.draft = draft;
    chat.said.push(said);
    applyDraftOpsInMain([
      {
        draft: {
          chatId: chat.id,
          createdAt: Date.now(),
          id: draft,
          updatedAt: Date.now(),
          words: said.words,
        },
        type: "create",
      },
    ]);
    const hasFile = this.#random.chance(0.4);
    this.#do(
      `send ${said.token} (${said.kind}${whenDone ? ", when done" : ""}) to ${this.#chats.indexOf(chat)}`,
      async () => {
        if (hasFile) {
          await stageIntoDraft({
            content: Buffer.from(`file of ${said.token}`),
            draftId: draft,
            itemId: `${draft}-item`,
            name: `${said.token}.txt`,
          });
        }
        applyDraftOpsInMain([
          {
            at: Date.now(),
            chatId: chat.id,
            device,
            id: draft,
            type: "claim",
            words: said.words,
          },
        ]);
        try {
          await createMessageOptions().mutationFn({
            fromDraft: draft,
            id: chat.id,
            modelURI,
            prompt: said.words,
            sessionId: chat.sessionId,
            whenDone,
          });
        } catch (error) {
          applyDraftOpsInMain([{ id: draft, type: "release" }]);
          throw error;
        }
      },
      (error) => {
        said.outcome = error === undefined ? "accepted" : "refused";
      },
    );
  }

  async #edit(chat: Chat) {
    const messages = await this.#messages(chat);
    const mine = messages.filter(
      (message) => message.role === "user" && textOf(message).includes("[sb:"),
    );
    const message = mine.length > 0 ? this.#random.pick(mine) : undefined;
    const old = chat.said.find(
      (each) => message && textOf(message).includes(`[sb:${each.token}]`),
    );
    // A message is edited once: the next edit is of the one that took its place.
    if (
      !message ||
      !old ||
      chat.said.some(
        ({ edits, outcome }) => edits !== undefined && outcome === "waiting",
      )
    ) {
      return;
    }
    const said = this.#newSaid(this.#random.pick(["words", "shell", "slow"]));
    said.edits = old;
    // All sent after it goes too, what is still on its way included.
    const gone = chat.said.slice(chat.said.indexOf(old));
    chat.said.push(said);
    this.#do(
      `edit ${old.token} to ${said.token}`,
      () =>
        window_.message.create({
          edits: message.id,
          id: chat.id,
          modelURI,
          prompt: said.words,
          sessionId: chat.sessionId,
        }),
      (error) => {
        said.outcome = error === undefined ? "accepted" : "refused";
        if (error !== undefined) {
          chat.editWasCut = true;
        }
      },
    );
    for (const each of gone) {
      each.mayBeTakenBack = true;
    }
  }

  #stop(chat: Chat) {
    const takeBack = this.#random.chance(0.5);
    for (const said of chat.said) {
      if (takeBack || said.whenDone) {
        said.mayBeTakenBack = true;
      }
    }
    for (const answer of chat.answers) {
      answer.mayBeStopped = true;
    }
    this.#do(`stop ${this.#chats.indexOf(chat)}`, async () => {
      const { takenBack } = await window_.session.stop({
        id: chat.id,
        ...(takeBack && { takeBack }),
      });
      for (const id of takenBack?.draftIds ?? []) {
        this.#note(`    ${id} taken back`);
        applyDraftOpsInMain([{ id, type: "release" }]);
      }
    });
  }

  #retry(chat: Chat) {
    for (const said of chat.said) {
      said.retries += 1;
    }
    this.#do(`try again ${this.#chats.indexOf(chat)}`, () =>
      window_.session.run({
        id: chat.id,
        ifIdle: true,
        modelURI,
        sessionId: chat.sessionId,
      }),
    );
  }

  async #answer(chat: Chat) {
    const asks = await this.#asks(chat);
    const ask = asks.find((each) => each.kind === "question");
    if (!ask) {
      return;
    }
    const answer = {
      ask: ask.id,
      outcome: "waiting" as Said["outcome"],
      replied: JSON.stringify(ask),
    };
    chat.answers.push(answer);
    this.#do(
      `answer ${ask.id}`,
      () =>
        window_.chats.answerQuestion({
          answer: { replies: [{ picked: ["Yes"] }] },
          askId: ask.id,
          id: chat.id,
        }),
      (error) => {
        answer.outcome = error === undefined ? "accepted" : "refused";
      },
    );
  }

  /** Sets a mark, which may stand either way where the call was cut off. */
  #mark<T>(marks: Set<T>, value: T, what: string, act: () => Promise<unknown>) {
    marks.add(value);
    this.#do(what, act, (error) => {
      if (error === undefined) {
        marks.clear();
        marks.add(value);
      }
    });
  }

  #remove(chat: Chat) {
    // A window's box is gone with its chat, but a send still copying its
    // file in puts an empty folder of the chat back.
    if (chat.said.some(({ outcome }) => outcome === "waiting")) {
      return;
    }
    const at = this.#chats.indexOf(chat);
    chat.everDeleted = true;
    chat.deleted.add(true);
    this.#do(
      `delete ${at}`,
      async () => {
        const { putBack } = await window_.chats.trash({ id: chat.id });
        chat.putBack = putBack ?? undefined;
      },
      (error) => {
        if (error !== undefined) {
          chat.deleteWasCut = true;
          return;
        }
        chat.deleted = new Set([true]);
        const back = chat.putBack;
        if (back && this.#random.chance(0.7)) {
          this.#mark(chat.deleted, false, `undo the delete of ${at}`, () =>
            window_.chats.putBack({ id: chat.id, putBack: back }),
          );
        }
      },
    );
  }

  /** Has a run of the chat's schedule come due while no host is up. */
  async #schedule(chat: Chat) {
    if (chat.scheduled || (await this.#messages(chat)).length === 0) {
      return;
    }
    const said = this.#newSaid("schedule");
    const day = (before: number) =>
      new Date(Date.now() - before * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
    this.#note(`schedule ${said.token} in ${this.#chats.indexOf(chat)}`);
    try {
      await window_.chats.changeSchedule({
        change: {
          kind: "restore",
          schedule: {
            name: `[sb:${said.token}] Every morning`,
            paused: false,
            rule: { start: `${day(1)}T08:00:00`, timeZone: "UTC" },
            runsOn: device,
          },
        },
        id: chat.id,
      });
    } catch {
      return;
    }
    const settings = path.join(chatsDir(), chat.id, `settings.${device}.jsonl`);
    chat.scheduled = said;
    betweenRuns = () => {
      if (fs.existsSync(settings)) {
        fs.writeFileSync(
          settings,
          fs
            .readFileSync(settings, "utf8")
            .replaceAll(`"at":"${day(0)}`, `"at":"${day(2)}`),
        );
      }
    };
    current?.kill();
  }

  /** The point a crash is armed for: at a write to a file, or a moment from now. */
  #arm(run: HostProcess | undefined, { most }: { most: number }): number {
    const point = {
      after:
        Math.floor(most ** this.#random.pick([0.3, 0.6, 0.8, 1])) === 0
          ? 0
          : this.#random.int(
              0,
              Math.floor(most ** this.#random.pick([0.4, 0.7, 1])),
            ),
      how: this.#random.pick(["after", "after", "before", "halfway"] as const),
      note: crashNote(),
      under: rootDir(),
    };
    this.#note(`crash ${point.how} write ${point.after}`);
    if (run) {
      run.crashAt(point);
    } else {
      armNext = point;
    }
    return point.after;
  }

  async run() {
    await this.#open();
    if (this.#random.chance(0.4)) {
      await this.#open();
    }
    const steps = this.#random.int(3, 9);
    for (let step = 0; step < steps; step++) {
      const crashing = this.#random.chance(0.6);
      const before = crashes;
      let delay: number | undefined;
      if (crashing) {
        if (this.#random.chance(0.65)) {
          this.#arm(current, { most: 60 });
        } else {
          delay = this.#random.int(0, 700);
        }
      }
      await this.#act();
      if (crashing && this.#random.chance(0.4)) {
        await this.#act();
      }
      if (crashing) {
        if (delay === undefined) {
          await until(() => crashes > before, 1500);
        } else {
          await sleep(delay);
        }
        if (this.#random.chance(0.25)) {
          this.#arm(undefined, { most: 30 });
        }
        if (crashes === before) {
          current?.kill();
          await until(() => crashes > before, 5000);
        }
      } else {
        await sleep(this.#random.int(0, 400));
      }
      if (this.#random.chance(0.4)) {
        await this.#settle();
        await this.#check("midway");
      }
    }
    await this.#settle();
    await this.#check("at the end");
    await this.#checkIndex();
    await this.#checkNext();
  }

  async #act(): Promise<void> {
    const chat = this.#random.pick(this.#chats);
    if (!(chat.deleted.size === 1 && chat.deleted.has(false))) {
      return;
    }
    const at = this.#chats.indexOf(chat);
    try {
      const act = this.#random.int(0, 99);
      if (act < 42) {
        this.#send(chat);
      } else if (act < 52) {
        this.#send(chat, { whenDone: true });
      } else if (act < 59) {
        this.#stop(chat);
      } else if (act < 65) {
        await this.#edit(chat);
      } else if (act < 69) {
        this.#retry(chat);
      } else if (act < 80) {
        await this.#answer(chat);
      } else if (act < 84) {
        const archived = !chat.archived.has(true);
        for (const said of chat.said) {
          if (said.whenDone) said.mayBeTakenBack = true;
        }
        this.#mark(
          chat.archived,
          archived,
          `${archived ? "archive" : "unarchive"} ${at}`,
          () =>
            archived
              ? window_.chats.archive({ id: chat.id })
              : window_.chats.unarchive({ id: chat.id }),
        );
      } else if (act < 89) {
        const title = `Named ${this.#random.int(1, 1e6)}`;
        this.#mark(chat.title, title, `rename ${at} to ${title}`, () =>
          window_.chats.rename({ id: chat.id, title }),
        );
      } else if (act < 94) {
        this.#remove(chat);
      } else {
        await this.#schedule(chat);
      }
    } catch (error) {
      this.#note(`  not done: ${String(error)}`);
    }
  }

  async #again<T>(read: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      try {
        return await read();
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.name !== "LinkClosedError" ||
          tries > 5
        ) {
          throw error;
        }
      }
    }
  }

  #messages(chat: Chat): Promise<Message[]> {
    return this.#again(() =>
      window_.message.list({ id: chat.id, sessionId: chat.sessionId }),
    );
  }

  #asks(chat: Chat) {
    return this.#again(async () => {
      for await (const asks of await window_.chats.live.asks({ id: chat.id })) {
        return asks;
      }
      return [];
    });
  }

  /** Waits until all the person did is answered and nothing is at work. */
  async #settle() {
    // Nothing is to end it from here but what is told to.
    const isUp = () => current !== undefined && startedRun === current.run;
    if (!(await until(() => this.#under.size === 0 && isUp(), 20_000))) {
      this.broken.push(
        `${this.#under.size} calls were never answered, run ${isUp() ? "up" : "not up"}`,
      );
    }
    let quiet = 0;
    const isQuiet = () =>
      isUp() &&
      heard !== undefined &&
      heard.atWork.chats.length === 0 &&
      heard.schedules.underWay.length === 0 &&
      settling === 0 &&
      this.#under.size === 0;
    const settled = await until(() => {
      quiet = isQuiet() ? quiet + 1 : 0;
      return quiet > 12;
    }, 20_000);
    if (!settled) {
      this.broken.push(
        `still at work after 20 s: ${JSON.stringify(heard?.atWork.chats)} ${JSON.stringify(heard?.schedules.underWay)}`,
      );
    }
    current?.crashAt({ after: 1e9, how: "after", note: "", under: "/" });
  }

  async #rows() {
    return this.#again(async () => {
      for await (const event of await window_.chats.live.rows()) {
        if (event.kind === "snapshot") {
          return new Map(event.rows.map((row) => [row.id, row]));
        }
      }
      throw new Error("No rows");
    });
  }

  async #check(when: string) {
    const wrong = (what: string) => {
      this.#note(`WRONG ${when}: ${what}`);
      this.broken.push(`${when}: ${what}`);
    };
    for (const error of reported.splice(0)) {
      if (
        this.#chats.some((chat) => chat.everDeleted) &&
        error instanceof Error &&
        /The chat is being deleted|No chat has the id/.test(error.message)
      ) {
        continue;
      }
      wrong(
        `reported ${error instanceof Error ? `${error.name}: ${error.message} ${error.stack?.split("\n")[1]?.trim() ?? ""} ${error.cause instanceof Error ? `cause ${error.cause.message}` : ""}` : String(error)}`,
      );
    }
    const rows = await this.#rows();
    for (const [index, chat] of this.#chats.entries()) {
      const row = rows.get(chat.id);
      const folder = fs.existsSync(path.join(chatsDir(), chat.id));
      if (!chat.deleted.has(folder ? false : true)) {
        wrong(`chat ${index} ${folder ? "is back" : "is gone"}`);
      }
      if (folder !== (row !== undefined)) {
        wrong(
          `chat ${index} is ${folder ? "there" : "gone"} and ${row ? "" : "not "}listed`,
        );
      }
      chat.deleted = new Set([!folder]);
      if (!folder || !row) {
        if (!folder && !chat.deleteWasCut && fs.existsSync(workDir(chat.id))) {
          wrong(`chat ${index} is gone and its work folder is not`);
        }
        continue;
      }
      await this.#checkChat(chat, row, (what) => {
        wrong(`chat ${index}: ${what}`);
      });
    }
    this.#checkFiles(wrong);
  }

  async #checkChat(
    chat: Chat,
    row: { archived: boolean; status: string; title: string; working: boolean },
    wrong: (what: string) => void,
  ) {
    const messages = await this.#messages(chat);
    const asks = await this.#asks(chat);
    if (row.working || row.status === "working") {
      wrong(`reads as at work (${row.status})`);
    }
    if (!chat.archived.has(row.archived)) {
      wrong(`archived is ${String(row.archived)}`);
    }
    chat.archived = new Set([row.archived]);
    if (!chat.title.has(undefined) && !chat.title.has(row.title)) {
      wrong(`its title is ${row.title}, of ${[...chat.title].join(", ")}`);
    }
    const users = messages.filter((message) => message.role === "user");
    const replies = messages.filter((message) => message.role === "assistant");
    const ledger = readLedger(chat.id);
    for (const said of [
      ...chat.said,
      ...(chat.scheduled ? [chat.scheduled] : []),
    ]) {
      const isScheduled = said === chat.scheduled;
      const has = users.filter((message) =>
        isScheduled
          ? message.parts.some(
              (part) =>
                part.type === "data-scheduledRun" &&
                part.data.name.includes(`[sb:${said.token}]`) &&
                part.data.nudge === undefined,
            )
          : textOf(message).includes(`[sb:${said.token}]`),
      ).length;
      const draft = drafts.find((each) => each.id === said.draft);
      const may = `${said.kind}${said.whenDone ? ", when done" : ""}, ${said.outcome}`;
      if (has > 1) {
        wrong(`${said.token} (${may}) is there ${has} times`);
      }
      if (draft && isOnItsWay(draft)) {
        wrong(
          `the draft of ${said.token} (${may}) is still on its way, its message there ${has} times`,
        );
      }
      if (said.draft !== undefined) {
        if (has > 0 && draft) {
          wrong(`${said.token} (${may}) is sent and a draft`);
        }
        if (has === 0 && !draft && !said.mayBeTakenBack) {
          wrong(`${said.token} (${may}) is neither sent nor a draft`);
        }
        if (
          said.outcome === "accepted" &&
          has === 0 &&
          !said.mayBeTakenBack &&
          !said.whenDone
        ) {
          wrong(`${said.token} was accepted and is not there`);
        }
      } else if (said.edits) {
        const old = users.filter((message) =>
          textOf(message).includes(`[sb:${said.edits?.token}]`),
        ).length;
        const later = chat.said.some(
          (each) =>
            each.edits === said || (each.edits === said.edits && each !== said),
        );
        if (!later && !said.mayBeTakenBack) {
          if (old + has !== 1) {
            wrong(
              `${said.edits.token} edited to ${said.token} (${may}): ${old} and ${has}`,
            );
          } else if (said.outcome === "accepted" && has !== 1) {
            wrong(`the edit ${said.token} was accepted and is not there`);
          }
        }
      }
      const answers = replies.filter((message) =>
        new RegExp(`answer-${said.token}(?![\\w-])`).test(textOf(message)),
      ).length;
      if (answers > 1 + said.retries) {
        wrong(`${said.token} (${may}) is answered ${answers} times`);
      }
      const times = new Map<string, number>();
      for (const line of ledger) {
        if (
          line === said.token ||
          line.startsWith(`${said.token}-`) ||
          line === `late-${said.token}`
        ) {
          times.set(line, (times.get(line) ?? 0) + 1);
        }
      }
      for (const [line, count] of times) {
        if (count > 1 + said.retries + (isScheduled ? 2 : 0)) {
          wrong(`the command of ${line} (${may}) ran ${count} times`);
        }
      }
    }
    // Every turn over says how it ended, and says it once.
    for (const [at, message] of messages.entries()) {
      if (message.role !== "assistant") {
        continue;
      }
      for (const part of message.parts) {
        if (
          "state" in part &&
          (part.state === "input-available" || part.state === "input-streaming")
        ) {
          wrong(`a ${part.type} call is left ${part.state}`);
        }
      }
      if (
        message.metadata.finishedAt === undefined &&
        message.metadata.error === undefined
      ) {
        wrong(
          `reply ${at} never finished and says nothing of it: ${JSON.stringify(message.metadata).slice(0, 200)}`,
        );
      }
      const nextOne = messages[at + 1];
      if (
        message.metadata.error !== undefined &&
        nextOne?.role === "assistant" &&
        nextOne.metadata.error !== undefined &&
        chat.said.every((said) => said.retries === 0)
      ) {
        wrong(
          `a turn says twice that it was interrupted (${JSON.stringify(message.metadata.error)}, ${JSON.stringify(nextOne.metadata.error)})`,
        );
      }
    }
    const last = messages.findLast(
      (message) => message.role !== "session-context",
    );
    if (
      last?.role === "user" &&
      row.status === "idle" &&
      asks.length === 0 &&
      !chat.editWasCut &&
      chat.said.some((said) => textOf(last).includes(`[sb:${said.token}]`))
    ) {
      wrong(`its last message is unanswered and it reads as idle`);
    }
    for (const answer of chat.answers) {
      const open = asks.some((ask) => ask.id === answer.ask);
      const told = users.filter((message) =>
        message.parts.some(
          (part) =>
            part.type === "data-questionAnswer" && part.data.ask === answer.ask,
        ),
      ).length;
      if (told > 1) {
        wrong(`the answer to ${answer.ask} is told ${told} times`);
      }
      const isEdited = chat.said.some((said) => said.edits);
      if (answer.outcome === "accepted" && open) {
        wrong(`the answered card ${answer.ask} is still up`);
      }
      if (
        answer.outcome === "accepted" &&
        told === 0 &&
        !isEdited &&
        !answer.mayBeStopped
      ) {
        wrong(
          `the answer to ${answer.ask} was accepted and the chat never told`,
        );
      }
      if (!open && told === 0 && !isEdited && answer.outcome === "refused") {
        wrong(
          `the card ${answer.ask} is gone with its answer refused and not told`,
        );
      }
    }
    for (const what of logProblems(chat.id)) {
      wrong(what);
    }
  }

  #checkFiles(wrong: (what: string) => void) {
    const known = new Set(seenFiles);
    for (const file of filesUnder(rootDir())) {
      if (
        /(\.tmp|\.temp|unfinished|~$|\.partial)|\.\d{4,}/i.test(
          path.basename(file),
        ) &&
        !known.has(file) &&
        !LEFT_BY_A_KILL.test(path.basename(file))
      ) {
        seenFiles.add(file);
        wrong(`left ${path.relative(rootDir(), file)}`);
      }
    }
  }

  /** The list drawn from the index kept is the one drawn from an index made anew. */
  async #checkIndex() {
    const kept = await this.#rows();
    const before = crashes;
    betweenRuns = () => {
      for (const name of fs.readdirSync(machineDir())) {
        if (name.startsWith("workspace.db")) {
          fs.rmSync(path.join(machineDir(), name));
        }
      }
    };
    current?.kill();
    await until(() => crashes > before, 5000);
    await this.#settle();
    const anew = await this.#rows();
    for (const chat of this.#chats) {
      // A scheduled run still due goes as the run made for this starts.
      if (chat.scheduled) {
        continue;
      }
      const [a, b] = [kept.get(chat.id), anew.get(chat.id)].map((row) =>
        JSON.stringify(row),
      );
      if (a !== b) {
        this.broken.push(`the index kept has ${a}\n and one made anew ${b}`);
      }
    }
    await this.#check("with the index made anew");
  }

  /** A card still up can be answered, and a message sent now is. */
  async #checkNext() {
    for (const [index, chat] of this.#chats.entries()) {
      if (!chat.deleted.has(false)) {
        continue;
      }
      for (const ask of await this.#asks(chat)) {
        if (ask.kind !== "question") {
          continue;
        }
        this.#note(`answer ${ask.id}, last, of ${index}`);
        try {
          await window_.chats.answerQuestion({
            answer: { replies: [{ picked: ["No"] }] },
            askId: ask.id,
            id: chat.id,
          });
        } catch (error) {
          this.broken.push(
            `the card ${ask.id} can't be answered: ${String(error)}`,
          );
        }
      }
      if (
        !(await until(async () => (await this.#asks(chat)).length === 0, 8000))
      ) {
        this.broken.push(`the answered card of ${index} is still up`);
      }
      const said = this.#newSaid("words");
      this.#note(`send ${said.token}, last, to ${index}`);
      try {
        await window_.message.create({
          id: chat.id,
          modelURI,
          prompt: said.words,
          sessionId: chat.sessionId,
        });
      } catch (error) {
        this.broken.push(`a next message to ${index} failed: ${String(error)}`);
        continue;
      }
      if (
        !(await until(
          async () =>
            (await this.#messages(chat)).some((message) =>
              textOf(message).includes(`answer-${said.token}`),
            ),
          8000,
        ))
      ) {
        this.broken.push(`a next message to ${index} was not answered`);
      }
    }
    await this.#settle();
    for (const chat of this.#chats) {
      if (chat.deleted.has(false)) {
        await window_.chats.trash({ id: chat.id }).catch(() => undefined);
      }
    }
  }
}

const seenFiles = new Set<string>();

/**
 * What a kill partway through a write leaves and nothing takes away: the new
 * version of a machine file (`permissions.json.<pid>.tmp`) or a memory
 * (`.~<name>.md.<pid>.tmp`), and a copy of a file on its way into a chat's
 * attachments (`.<name>.<hex>.tmp`).
 */
const LEFT_BY_A_KILL =
  /^permissions\.json\.\d+\.tmp$|^\.~.+\.\d+\.tmp$|^\..+\.[\da-f]{8}\.tmp$/;

async function until(
  when: () => Promise<boolean> | boolean,
  ms: number,
): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!(await when())) {
    if (Date.now() > deadline) {
      return false;
    }
    await sleep(15);
  }
  return true;
}

function filesUnder(dir: string): string[] {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .flatMap((each) =>
      each.isFile() ? [path.join(each.parentPath, each.name)] : [],
    );
}

function readLedger(id: string): string[] {
  try {
    return fs
      .readFileSync(path.join(workDir(id), "ledger.txt"), "utf8")
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** What is wrong with a chat's files as files. */
function logProblems(id: string): string[] {
  const dir = path.join(chatsDir(), id);
  const problems: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) {
      continue;
    }
    let last = -1;
    const lines = fs.readFileSync(path.join(dir, name), "utf8").split("\n");
    if (lines.at(-1) !== "") {
      // Mended before the next append.
      lines.pop();
    }
    const begun = new Map<string, number>();
    for (const [at, line] of lines.entries()) {
      if (line === "") {
        if (at < lines.length - 1) {
          // A torn header, or a crash between a mend and its line.
        }
        continue;
      }
      let record: { how?: string; seq?: number; t?: string; turn?: string };
      try {
        // `as`: read back only for what is checked here.
        record = JSON.parse(line) as typeof record;
      } catch {
        continue;
      }
      const seq = record.seq ?? -1;
      if (seq <= last) {
        problems.push(`${name} has ${seq} after ${last}`);
      }
      last = seq;
      if (record.t === "turnBegan" && record.turn) {
        begun.set(record.turn, (begun.get(record.turn) ?? 0) + 1);
      } else if (record.t === "turnEnded" && record.turn) {
        const left = (begun.get(record.turn) ?? 0) - 1;
        if (left < 0 && name.includes(`${device}.jsonl`)) {
          problems.push(
            `${name} ends the turn of ${record.turn} twice (${record.how})`,
          );
        }
        begun.set(record.turn, left);
      }
    }
    for (const [turn, left] of begun) {
      if (left > 0) {
        problems.push(`${name} never ends the turn of ${turn}`);
      }
    }
  }
  return problems;
}

it.each(Array.from({ length: ROUNDS }, (_, at) => FROM + at))(
  "leaves nothing lost, doubled or stuck, seed %i",
  { timeout: 180_000 },
  async (seed) => {
    const round = new Round(seed);
    try {
      await round.run();
    } catch (error) {
      round.broken.push(
        error instanceof Error ? (error.stack ?? error.message) : String(error),
      );
    }
    expect(round.broken, `Seed ${seed}:\n${round.story.join("\n")}`).toEqual(
      [],
    );
  },
);
