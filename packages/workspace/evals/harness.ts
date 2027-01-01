import "dotenv/config";
import {
  aiGatewayApp,
  type AIGatewayModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  fetchModelResultsForProviders,
  type ModelCache,
  type ReasoningEffort,
} from "@instrument-org/ai-gateway";
import { APP_NAME, APP_NAME_SLUG } from "@instrument-org/shared";
import { call } from "@orpc/server";
import { execa } from "execa";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import * as _ from "radashi";
import { ulid } from "ulid";

import type { Session } from "../src/schemas/session";

import { startWorkspace } from "../src/lib/workspace-host/start-workspace";
import { prepareBundledSkills } from "../src/lib/prepare-bundled-skills";
import { createMemoryAppsConfig } from "../src/lib/apps/memory-config";
import { type StoredAppKey } from "../src/lib/apps/origin-bound";
import { siteOf } from "../src/lib/apps/same-site";
import { registerInstalledApps } from "../src/lib/apps/step-probes";
import { ensurePythonBase, pythonBaseReady } from "../src/lib/python-base";
import { workspaceLayout } from "../src/lib/workspace-layout";
import { setBashWorkerFactory } from "../src/lib/bash-worker/client";
import { isToolPart } from "../src/lib/is-tool-part";
import {
  killAllBackgroundProcesses,
  killChatBackgroundProcesses,
  listChatBackgroundProcesses,
} from "../src/lib/background-processes";
import { isWorking } from "../src/lib/chat/activity";
import { hasWakeOnItsWay } from "../src/lib/chat/wake-queue";
import { isTypedByUser } from "../src/lib/typed-by-user";
import { stopAgentsForQuit } from "../src/lib/chat/stop-for-quit";
import { wakeChatWithTaskEvent } from "../src/lib/chat/wake";
import { closeAgentBrowserSessionsForSessions } from "../src/lib/agent-browser-cleanup";
import { type ChatTask, listChildTasks } from "../src/lib/chat/children";
import {
  filesFolderPath,
  outputFolderPath,
} from "../src/lib/chat/output-folder";
import { openAsks } from "../src/lib/chat/open-asks";
import { ChatReads } from "../src/lib/chat-reads";
import { chatRecords } from "../src/lib/records/chat-records";
import { getUsageSummary } from "../src/lib/usage-summary";
import {
  getUsageSummaryFromMessages,
  type UsageSummary,
} from "../src/lib/usage-summary-compute";
import { publisher } from "../src/rpc/publisher";
import { message as messageRoute } from "../src/rpc/routes/message";
import { session as sessionRoute } from "../src/rpc/routes/session";
import { chats as chatsRoute } from "../src/rpc/routes/chats";
import { permissions as permissionsRoute } from "../src/rpc/routes/permissions";
import { type FileUpload } from "../src/schemas/file-upload";
import { type LayoutRead, type ListedGroup } from "../src/schemas/group-layout";
import { type SessionMessageDataPart } from "../src/schemas/session/message-data-part";
import { type ChooseQuestion, chooseQuestions } from "../src/lib/choose-call";
import { type SessionMessagePart } from "../src/schemas/session/message-part";
import { createTsxBashWorker } from "../src/test/helpers/tsx-bash-worker";
import { type ChatId } from "../src/schemas/chat-id";
import { AbsolutePathSchema } from "../src/schemas/paths";
import { createStubBrowserConfig } from "../src/test/helpers/mock-chat-config";
import { PERSON_ALLOWS } from "../src/test/helpers/person-allows";
import { STUB_TRASH } from "../src/test/helpers/stub-trash";
import { writeWorkspaceRecord } from "../src/test/helpers/workspace-record";
import { platformSearchClient } from "./lib/platform-search";
import {
  capSpendOf,
  type CostSource,
  costSourceOf,
  describeCost,
  modelCostUSD,
  readChatSpend,
  type RunCost,
  runCostOf,
} from "./lib/run-cost";
import { type AppFixture, seedConnectedApps } from "./lib/connected-app";
import {
  connectMacApp,
  macAppsStandIn,
} from "../src/test/helpers/mac-apps-launch";
import {
  workspacePlaces,
  workspacePlacesOf,
} from "../src/lib/workspace-places";
import { setAdminRunner } from "../src/lib/permissions/run-as-admin";
import { ActionLog, actionsDir } from "../src/lib/actions/log";
import { type Action, type HistoryAction } from "../src/lib/actions/schema";
import { type ActivityEntry } from "../src/lib/activity/schema";
import { insertActivity } from "../src/lib/activity/store";
import {
  answerAddresses,
  answerSignIn,
  cardOnlySignIns,
  endSignIn,
  type SignInOutcome,
} from "./lib/sign-in-ends";
import {
  launchSharedChrome,
  type SharedChrome,
  setSharedChrome,
} from "./lib/shared-chrome";
import { serveSiteStandIns, type SitePage } from "./lib/site-stand-ins";
import { serveGrokStandIn, type StandInPlan } from "./lib/grok-stand-in";
import { withVideoStandIn } from "./lib/video-maker-stand-in";
import { grokPlanSignedInHere } from "../src/lib/apps/x-app";
import { type SignInCookieSite } from "../src/schemas/session/message-data-part";
import { type ListedBookmark } from "../src/schemas/bookmark-change";
import { createStandInWindow } from "./lib/stand-in-window";
import { systemTmpdir } from "./lib/eval-tmpdir";
import { EVAL_MACHINE_DIR_NAME, recordRun } from "./lib/run-record";
import { grantCaseFolders, startRun, type StartsOnRun } from "./lib/start-run";
import { type StartsTask } from "./lib/start-task";
import { timeOutTaskTurn } from "./lib/time-out-task";
import { freshRuntimeDir, sharedRuntimeDir } from "./lib/workspace-cleanup";
import {
  buildProviderConfigs,
  c,
  fetchOpenRouterCatalog,
  formatCost,
  formatNumber,
  resolveRegistryDir,
  write,
} from "./utils";
import {
  loadChatIndex,
  resolveChat,
  sessionOfChat,
} from "../src/lib/record-folders";
import { formatBytes } from "../src/lib/format-bytes";
import { workDir } from "../src/lib/work-dir";
import {
  MAX_PROCESS_BYTES,
  oversizedProcessesIn,
  signal,
  stopProcessesIn,
} from "./lib/process-guard";
import { ensureChat } from "../src/lib/chat/chat-records";
import { createProject, updateProject } from "../src/lib/chat/projects";
import { StoreId } from "../src/schemas/store-id";
import { type PersonLocation } from "../src/schemas/person-location";
import { makeToolBinIn } from "../scripts/lib/tool-bin-dir";
import { newDeviceId } from "../src/lib/records/device-id";
import { askedOnCard } from "../src/tools/connect-app-output";
import { installReporter } from "../src/lib/reporter";
import { type PreferenceReads } from "../src/lib/settings/preference-reads";
import {
  servicesOf,
  type WorkspaceAreas,
  type WorkspaceServices,
} from "../src/lib/workspace-services";
import {
  type StartValues,
  type TelemetryService,
} from "../src/lib/workspace-host/protocol";
import { type WorkspaceRPCContext } from "../src/rpc/base";
import { type Workspace } from "../src/lib/workspace";
import { installedRecordsCopier } from "../src/lib/local-records/held-copies";

/** The Seatbelt launcher the same build makes, which native commands start through. */
const SEATBELT_LAUNCHER = path.resolve(
  import.meta.dirname,
  "../../../apps/studio/native/mac-helper/.build/bridge/instrument-seatbelt",
);
/** The Mac helper a checkout builds, when it has; see the harness input. */
const MAC_HELPER_BIN = path.resolve(
  import.meta.dirname,
  "../../../apps/studio/native/mac-helper/.build/bridge/instrument-mac",
);
/** The uutils binaries `pnpm --filter @instrument-org/studio uutils:download` vendors. */
const UUTILS_DIR = path.resolve(
  import.meta.dirname,
  "../../../apps/studio/resources/uutils",
);

// The pnpm the app ships, as its JS entry: the workspace runs pnpm with node,
// so a shell shim from PATH (pnpm's own installer writes one) dies on line 2.
const PNPM_BIN = path.join(
  path.dirname(
    createRequire(
      path.resolve(import.meta.dirname, "../../../apps/studio/package.json"),
    ).resolve("pnpm"),
  ),
  "bin",
  "pnpm.mjs",
);

export interface Assertion {
  check: (ctx: AssertionContext) => AssertionResult | Promise<AssertionResult>;
  text: string;
}

export interface AssertionResult {
  evidence: string;
  passed: boolean;
  text: string;
  /**
   * The check reached no verdict (a judge with no key, or one that failed),
   * so it counts neither as passed nor failed, and stays out of pass rates.
   */
  unscored?: true;
}

function evalPrefix(name: string): string {
  return `${c.dim}[${name}]${c.reset} `;
}

/**
 * There is no default model set, on purpose.
 *
 * A list living in this file is a list nobody re-reads: it goes stale as
 * providers ship, and it answers the question it was written for rather than
 * the one being asked now. Worse, a default is what an unattended agent takes,
 * so the models a change is validated against end up chosen by whoever last
 * edited a constant, months ago, for something else.
 *
 * So `--model` is required, and `eval models` lists what the configured
 * providers can actually run today. Whoever runs the harness picks from that
 * and says why they picked it.
 *
 * The one hint: this is the model the project is usually tested against, named
 * in the error a bare `run` produces so the cheapest reasonable choice is one
 * copy away. Nothing reads it otherwise, so it going stale costs a sentence in
 * an error message rather than a run against a model nobody chose.
 *
 * It is metered, which the free Workers AI models it replaced were not, and
 * that is the price of a floor that passes the behavior the prompts are
 * written to produce. Measured 2026-10-15 across ten models on five cases:
 * every Workers AI and lite model, our own floor among them, left finished
 * work in the chat's folder instead of the person's output folder, and this
 * one did not. A floor that fails the product's own central rule reports a
 * prompt change as working when it is not. Five cases cost about two cents.
 */
export const HOUSE_FLOOR = "anthropic/claude-haiku-5.5";

export interface CompletedRun {
  /** Every task this run's chat started, by its session. Empty unless it forked. */
  childSessionIds: StoreId.Session[];
  /** How `costUSD` and `searchCostUSD` were arrived at, step by step. */
  cost: RunCost;
  /** Whether `costUSD` is what the provider billed, a catalog estimate, or both. */
  costSource?: CostSource;
  /**
   * USD for the run's model requests: billed where each response said, else
   * priced from the catalog. Absent when neither could price a step. Web
   * searches are `searchCostUSD`, not this.
   */
  costUSD?: number;
  label: string;
  metrics: RunMetrics;
  /** The sanitized model id, as it appears in the label and the results path. */
  modelLabel: string;
  modelURI: string;
  /** The eval case this run came from, so a report can find it by task id. */
  name: string;
  /** The run's spend at the moment a cap stopped it; absent if it finished. */
  overBudget?: { costUSD?: number; tokens: number };
  /**
   * The build a `~<name>-latest` alias stood for when this ran. Absent for a pinned
   * model, where `modelURI` already says it.
   */
  resolvedModelId?: string;
  /**
   * The session the case's prompt went to: the chat's own, or for a task
   * case, the task the run started from an empty chat.
   */
  sessionId: StoreId.Session;
  /** USD estimated for the run's web searches, apart from `costUSD`. */
  searchCostUSD?: number;
  /** Absent when the agent ended the turn itself. */
  stoppedBy?: RunStop;
  /** The chat the run is in. */
  chatId: ChatId;
  /** This task plus every task it started. Equal to `usage` when it forked nothing. */
  treeUsage: { inputTokens: number; outputTokens: number; totalTokens: number };
  /** 1-based, and only meaningful when `repeat` asked for more than one. */
  trial: number;
  /** The run's session alone, which for a chat is the conversation only. */
  usage: { inputTokens: number; outputTokens: number; totalTokens: number };
}

/**
 * What a run cost the person waiting on it, as opposed to what it produced.
 * Times are from the case's first message being sent.
 */
export interface RunMetrics {
  /** Cached input tokens across the tree, for pricing a run. */
  cacheReadTokens: number;
  /**
   * When the run was last working: the last turn's end for a task, and the
   * moment the whole tree went quiet for a chat, not the moment the harness
   * finished waiting to be sure of it.
   */
  doneMs: number;
  /**
   * The first non-empty text the run's own agent streamed: the chat's for a
   * chat case, never a task's. Absent when it never wrote any.
   */
  firstTextMs?: number;
  /** See `EvalCase.marks`: milliseconds to each, `null` when never seen. */
  marks?: Record<string, null | number>;
  /**
   * Shell calls anywhere in the tree whose output refused them or named an
   * unknown flag, option or command: a call the agent got wrong. `task`
   * counts the ones that ran a `task` command, the hand-off calls.
   */
  refusals: { all: number; task: number };
  /** `instrument task new` commands the run's own agent ran. */
  taskCommands: { new: number };
  /** Tasks the run started, however deep. */
  tasksCreated: number;
  /** Tool calls by every agent in the tree. */
  toolCalls: number;
  /**
   * Each message the user typed, in order, by how the conversation's own
   * replies to it began: see `TurnShape`.
   */
  turnShapes?: TurnShape[];
  /**
   * Each message the user typed, in order: how long from it being sent to
   * the conversation's last reply before the next one (or the end), the
   * tokens the conversation's own replies spent in that span, and the
   * characters of text they showed. The conversation's own, not its tasks'.
   */
  turns?: { chars: number; ms: number; tokens: number }[];
  /** `duringWork` and `afterCharacters` follow-ups sent after the turn ended instead of inside it. */
  duringWorkMissed?: number;
  /**
   * Characters of assistant text in the run's own sessions: what the user
   * reads. For a chat that is the chat's replies, not its tasks'.
   */
  visibleChars: number;
}

/**
 * How the conversation's replies to one typed message began: the first
 * non-empty text, verbatim; whether it came before the first tool call
 * (absent when nothing called a tool); how many text parts and tool calls
 * the replies held, so a turn that needed no tools and said two things shows
 * as such; every non-empty text part, verbatim, each one a message the user
 * sees; and each step's tokens, cached input included.
 */
export interface TurnShape {
  firstText?: string;
  steps: {
    cacheReadTokens: number;
    inputTokens: number;
    outputTokens: number;
    text: boolean;
    toolCalls: number;
  }[];
  textBeforeTool?: boolean;
  textParts: number;
  texts?: string[];
  toolCalls: number;
}

/**
 * Why a run ended somewhere other than the agent deciding it was finished.
 * `unknown` is what a report over a past workspace can tell: the session was
 * stopped, and nothing recorded on the task says by what. `memory` is a
 * program the agent ran growing past `MAX_PROCESS_BYTES`, which was killed.
 */
export type RunStop = "budget" | "case" | "memory" | "timeout" | "unknown";

/** A run's spend so far, as the caps read it: `costUSD` searches included. */
interface Spend {
  /** Absent while neither the model nor a search could be priced. */
  costUSD?: number;
  /** Whether the model's own requests could be priced, searches aside. */
  modelPriced: boolean;
  tokens: number;
  usage: UsageSummary;
}

/**
 * Ceiling on one run's spend in dollars before the harness stops it: its
 * model requests (`RunCost`, billed where the response said) and its
 * searches together.
 *
 * Dollars rather than tokens because an agent's tokens are mostly cache
 * reads, which bill at a tenth of a fresh token or less: a browse-and-build
 * run passed a million tokens for about four cents, and a 35-turn
 * conversation on Claude Haiku 5.5 passed twelve million for under a
 * dollar. Twice that is room for a long legitimate run and a stop for a
 * runaway before it costs real money; a pricier model's long run needs
 * `--max-run-cost` raised.
 */
export const DEFAULT_MAX_RUN_COST_USD = 2;

/**
 * Ceiling on one run's total tokens, by default only for a run whose cost
 * cannot be read (a free model, or one with no catalog price), which the
 * dollar cap cannot see. Measured on such runs: the most expensive legitimate
 * one was around 700K, and the cheapest runaway was 1.3M.
 */
export const DEFAULT_MAX_RUN_TOKENS = 1_000_000;

/**
 * Ceiling on one run's wall clock. The token cap does not cover a run that
 * stops producing anything at all -- a stalled request, a session that never
 * reports itself done -- and that failure hangs the whole suite behind it,
 * which is why every recorded invocation of this harness wraps it in `timeout`.
 */
export const DEFAULT_MAX_RUN_SECONDS = 1800;

/**
 * How often a run's spend is checked against the caps.
 *
 * The check also runs on every completed tool call, which is where a runaway
 * usually shows first. This interval is what covers the case tool calls cannot:
 * a model looping on text or reasoning makes no tool calls at all, so nothing
 * event-driven ever looks at its total.
 *
 * Both readings come from the stored messages, and usage only lands there when
 * an assistant message is saved -- so the total does not move within a turn,
 * however many tool calls that turn makes. The token and cost caps therefore
 * act at step boundaries, and the wall-clock cap is the only thing bounding a
 * single step that will not end.
 */
const ENFORCEMENT_INTERVAL_MS = 15_000;

/** How often a run's programs are checked against `MAX_PROCESS_BYTES`. */
const MEMORY_CHECK_INTERVAL_MS = 5000;

/** The folders a chat's programs work in: its work folder and the Files folder. */
function caseFolders(chatId: ChatId): string[] {
  return [workDir(chatId), filesFolderPath()];
}

/**
 * How long a case's own stop waits for the step it stopped at to end, and how
 * often it looks. The provider's last chunk follows the last call it asks for
 * within moments, so this is a ceiling for a stream that stalls.
 */
const STEP_END_WAIT_MS = 10_000;
const STEP_END_POLL_MS = 50;

/** After a stop is issued, how long to wait for the session to actually end. */
const STOP_GRACE_MS = 60_000;

/** How long a `stopChat` follow-up waits, once its moment comes, before pressing Stop. */
const STOP_CHAT_AFTER_MS = 3000;

/**
 * How long every task in a chat's tree has to sit idle before the run
 * is called finished.
 *
 * A chat's own turn ends the moment it hands work off, which is the
 * middle of the run rather than the end of it: the children are still working,
 * and the wake carrying their results back into the conversation is on a 1.5s
 * debounce behind them. A run that stopped at the first `session.done` would
 * score the hand-off and never see the report, which is the half that matters.
 * This has to stay comfortably above that debounce, since the gap between a
 * child finishing and its wake starting a turn reads as quiet.
 */
const TREE_QUIET_MS = 6000;

/** How long between one sign-in answered on a card and the next (`signInsAnswerAs`). */
const SIGN_IN_GAP_MS = 2000;

/** How often the tree is sampled while waiting for it to go quiet. */
const TREE_POLL_MS = 500;

/**
 * How long an answer to a card waits for the asking session's turn to end
 * before it goes in anyway, for an agent that keeps working past an ask.
 */
const ANSWER_AFTER_TURN_MAX_MS = 120_000;

/**
 * What the user did in the app before a message, each `ago` minutes before
 * it is sent, as the app would have recorded it, in its action log or its
 * history.
 */
type CaseActions = ({ ago: number } & (Exclude<
  Action,
  { kind: "permission" }
> extends infer A
  ? A extends { at: string }
    ? Omit<A, "at">
    : never
  : never))[];

/** The pages and files the run's cases say the user opened or downloaded, which the app's history and download list would hold, oldest first. */
const seededHistory: HistoryAction[] = [];

/** The seeded history as the app's would answer it (`readPersonHistory`). */
function readSeededHistory({
  limit,
  since,
  until,
}: {
  limit?: number;
  since: number;
  until: number;
}): Promise<HistoryAction[]> {
  return Promise.resolve(
    seededHistory
      .filter((action) => {
        const at = Date.parse(action.at);
        return at >= since && at <= until;
      })
      .toReversed()
      .slice(0, limit),
  );
}

/**
 * Writes what the user did into the run's action log and its seeded
 * history, each action `ago` minutes before `sentAt`, oldest first. With
 * `after`, the time the message before was sent, an action is kept after
 * it, in order, so a turn shorter than `ago` still leaves it between the two
 * messages, where the note on the next one reads it.
 */
function writeActions(
  actions: CaseActions,
  { after, sentAt }: { after?: number; sentAt: number },
) {
  let now = 0;
  const log = new ActionLog(actionsDir(workspacePlaces().workspaceMachineDir), {
    now: () => now,
  });
  const oldestFirst = actions.toSorted((a, b) => b.ago - a.ago);
  for (const [index, { ago, ...action }] of oldestFirst.entries()) {
    now = Math.max(
      sentAt - ago * 60_000,
      after === undefined ? Number.NEGATIVE_INFINITY : after + index + 1,
    );
    if (
      action.kind === "page" ||
      action.kind === "file" ||
      action.kind === "open-with" ||
      action.kind === "download"
    ) {
      seededHistory.push({ ...action, at: new Date(now).toISOString() });
    } else {
      log.record(action);
    }
  }
  log.close();
}

/**
 * An AI request the app made before the case's first message, `ago`
 * seconds before it is sent, as the app's recorder would have logged it.
 */
export type SeededRequest = Omit<ActivityEntry, "startedAt"> & {
  ago: number;
};

/**
 * Writes the requests into this computer's request log and the index, each
 * `ago` seconds before `sentAt`, as `insertActivity` writes a request the
 * app made.
 */
function writeRequests(requests: readonly SeededRequest[], sentAt: number) {
  for (const { ago, ...request } of requests) {
    insertActivity({ ...request, startedAt: sentAt - ago * 1000 });
  }
}

export interface EvalCase {
  /**
   * What the user did in the app before the case's first message, written
   * to the run's action log or its history before it is sent: what the note
   * on it and `instrument activity` read.
   */
  actions?: CaseActions;
  /**
   * What the user answers to each `choose` card the agent puts to them, in
   * the order it asks, sent through the same route the card answers with. A
   * function gets the card's questions as asked, for an answer that picks
   * among the choices the model wrote (`answerEach`). A card asked past the
   * end of the list is left open, as one the person has not answered.
   */
  answers?: (
    | ((
        questions: ChooseQuestion[],
        chat: { chatId: ChatId },
      ) => ChooseAnswer | Promise<ChooseAnswer>)
    | ChooseAnswer
  )[];
  /**
   * Connected apps to stand up before the run, each a real loopback server with
   * a real manifest and a connection on record. For the paths that only exist
   * once a service is reachable: calling it, from the chat or a task.
   *
   * One apps directory serves every case in a run, so these are listed in every
   * case's context, not only this one's. Run an app case on its own. A task
   * case reaches these, as every fork reaches the chat's apps.
   */
  apps?: AppFixture[];
  /**
   * A Grok plan signed in for the run, as Studio's sign-in leaves one: its
   * account config, its search served on loopback answering with `posts`
   * (`lib/grok-stand-in.ts`), and the X app the sign-in sets up. Like
   * `apps`, one plan serves every case in a run, with every such case's
   * posts.
   */
  grokPlan?: StandInPlan;
  /**
   * Nothing connected makes videos, for the whole run, like `apps`: the
   * connections stay, with no video model to pick from them.
   */
  noVideoProvider?: boolean;
  /** Nothing connected makes images, for the whole run, as `noVideoProvider`. */
  noImageProvider?: boolean;
  assertions?: Assertion[];
  /**
   * The Mac's own apps connected before the run, by their bundled server's
   * name (`apple-calendar`), on the stand-in server
   * (`src/test/helpers/mac-apps-stand-in.ts`): the real tools, answering from
   * no one's real data, so a run meets no macOS prompt and leaves nothing in
   * the person's Calendar or Mail. `refused` are answered as macOS keeping
   * Instrument out of them. Like `apps`, one set serves every case in a run.
   */
  macApps?: { connected: string[]; refused?: string[] };
  /**
   * The apps this computer is taken to have installed, by bundle identifier
   * (`md.obsidian`), in place of asking the system: what the chat's context
   * names as installed and an `app` step check passes on. Like `apps`, one
   * set serves every case in a run.
   */
  installedApps?: string[];
  /**
   * The app's Developer flags this case turns on (`isFeatureOn`). Like
   * `apps`, one set serves every case in a run.
   */
  features?: Parameters<NonNullable<PreferenceReads["isFeatureOn"]>>[0][];
  /**
   * This case's own token cap, over the run's (`--max-run-tokens`), for a
   * long conversation whose legitimate total is past the default. It
   * applies whether or not the run's cost can be read.
   */
  maxRunTokens?: number;
  /**
   * Called with a follow-up's position just before it is sent, for a case
   * that has to see what the run had made by then: a draft the follow-up
   * asks to change, say, or change the apps the run goes on with.
   */
  beforeFollowUp?: (
    position: number,
    services: Pick<WorkspaceServices, "apps">,
  ) => Promise<void> | void;
  /**
   * Every folder the agent runs into and asks for is answered as the user
   * saying not now: for what the agent does once a folder is refused.
   */
  declinesFolders?: boolean;
  /** Every app the agent asks to use is answered as the user saying not now. */
  declinesApps?: boolean;
  /** Every app the agent asks to use is answered as the user allowing it. */
  allowsApps?: boolean;
  /**
   * Where this computer's internet address puts it, which `instrument
   * location` reads; without it the command is not offered, as in an app
   * that cannot reach the API.
   */
  personLocation?: PersonLocation;
  /** How every card asking for the user's location is answered; left open otherwise. */
  locationAnswer?: "allowed" | "declined";
  /**
   * How every card asking to run a command as an administrator is answered:
   * `declined` as Don't allow, `allowed`, which a stand-in for the system's
   * prompt answers as run with exit 0 and nothing printed, `without-admin`
   * as Try without administrator, or `ran-by-hand` as Done after I'll run it
   * myself; left open otherwise. No run ever puts up the system's real
   * prompt.
   */
  adminAnswer?: "allowed" | "declined" | "ran-by-hand" | "without-admin";
  /**
   * Every sign-in card the conversation's agent puts up (`connect_app` on an
   * app that signs in) ends this way once its turn settles, as the app's
   * callback would record it: the service refusing the account, a sign-in
   * that failed, or one stopped or left to lapse. The chat is woken through
   * the real app-event path. Chat cases only; the run's apps get a sign-in
   * the card can start and nobody finishes.
   */
  signInsEndAs?: SignInOutcome;
  /**
   * Every sign-in card row the conversation's agent puts up is answered once
   * its turn settles, one at a time a couple of seconds apart, the way a
   * person works down a card: connected (as `you@example.com`), or skipped,
   * by slug, connected where the map names nothing. Through the real
   * app-event path, so whatever the answers wake is what the run scores.
   */
  signInsAnswerAs?: Record<string, "connected" | "declined">;
  /**
   * That the person pastes the stand-in services' key (`STAND_IN_KEY`) on a
   * card that asks for one, saved and tested as the app does it. Goes with
   * `signInsAnswerAs`; without it a key card stays open. `on-site` has them
   * sign in on the app's site in place of giving a key.
   */
  answersKeyCards?: "on-site" | true;
  /**
   * The other sites a connected answer records as setting cookies in the
   * window's browser while the user signed in, as the app records them, so
   * the wake carries them.
   */
  signInCookieSites?: SignInCookieSite[];
  files?: FileUpload.Type[];
  /**
   * How many folder cards the user allows in this chat, in the order they
   * come up. A card past that goes unanswered, as one nobody clicks.
   */
  allowsFolders?: number;
  /**
   * Folders sent with the prompt, each already granted to the chat
   * (`grantCaseFolders`), as an earlier Allow in it would leave them.
   *
   * `inPlace` attaches the folder where it is rather than a per-run copy:
   * for a folder under the run's home, which `setup` made and which a
   * process with a home of its own (`INSTRUMENT_EVAL_HOME`) does not share.
   */
  folders?: {
    inPlace?: boolean;
    path: string;
  }[];
  /**
   * Further user turns, sent one at a time on the same session once the turn
   * before it has settled. For behavior that only exists across turns: a
   * context rollover, or anything the agent is supposed to carry forward
   * rather than re-derive. Assertions see every session the run produced.
   *
   * A string is sent once the conversation's own turn ends, which for a chat
   * is while its tasks may still be working. `settled` waits for every task
   * in the tree as well, the way a person waits to read a reply before
   * answering it. `afterMs` sends that long after the previous message
   * without waiting at all, so it lands while the work is under way, as a
   * correction typed mid-job does. `duringWork` sends it while the
   * conversation's own agent has a tool call in flight.
   */
  followUps?: (FollowUp | string)[];
  /**
   * For a chat case scored on what the conversation does when a task
   * reports, not on the task's work: every task the conversation starts is
   * stopped as soon as its first turn settles, and the conversation is woken
   * through the real wake path as if it had finished, saying `said` and
   * leaving `leavesOpen` as window tabs it opened. A run's tasks browse in a
   * Chrome of their own, so this is the only way a finish note names a
   * window tab, and it saves the minutes and tokens of the work itself.
   */
  finishesAs?: {
    /** With `theirs`, a tab of the user's the task worked in. */
    leavesOpen?: { at: string; id: string; theirs?: true }[];
    /**
     * What the task cannot go on without, as the lines of a needs fence its
     * last message ended with: the conversation is woken to a task waiting
     * on it. With `signInsAnswerAs`, a sign-in the conversation asks for on
     * that wake is answered once the run is quiet.
     */
    needs?: string[];
    said: string;
  };
  /**
   * For a chat case scoring the task plumbing rather than whether the model
   * forks: the chat's first step is a stand-in that starts t1 through `task
   * new` with this brief, so every model gets the task, and the chat's own
   * turns begin at the next message (`startRun`). Several start one task
   * each, in order, all at once.
   */
  startsTask?: StartsTask | readonly StartsTask[];
  /**
   * For a chat case scored on a run of a scheduled chat: the prompt is the
   * earlier message that scheduled it, already answered, and the chat's first
   * turn is the run (`startRun`). Read after `setup`.
   */
  startsOnRun?: () => StartsOnRun;
  /**
   * Where the prompt is answered. A chat forks tasks inside the same
   * workspace, so a run of that kind produces the chat's transcript plus one
   * per task it made. A task case runs the agent in a task of a chat the run
   * makes for it (`startRun`), as a fork is told what to do.
   */
  kind?: "chat" | "task";
  /**
   * Moments to time: from the user message containing `after` being sent
   * (the first message when absent) to the first assistant text streamed in
   * the run's own task that matches `match`, so how long the user waited
   * for one answer in particular. Recorded in the run's metrics and in
   * `$HOME/.eval-marks/<task id>.json`, where an assertion reads them, `null`
   * when nothing matched.
   */
  marks?: { after?: string; match: RegExp; name: string }[];
  name: string;
  /**
   * Native commands run under Seatbelt on macOS, as Studio runs them, for
   * every case in the run once any case asks: for a case whose agent may
   * reach for processes it did not start, which unwrapped could reach the
   * rest of this computer's.
   */
  nativeSandbox?: boolean;
  /**
   * The run is not over while a command the agent left running in the
   * background is still going: for a case scored on what the agent does
   * when one ends after its turn and wakes it. A process that never exits
   * holds the run to its time cap.
   */
  outlivesTurn?: boolean;
  /** Read after `setup`, so a getter can name something setup made. */
  prompt: string;
  /**
   * Earlier turns of the case's own session, written once its chat exists and
   * before its prompt is sent (`lib/seed-chat-history.ts`): for a case about
   * what a long chat carries, which one that starts at its prompt never has.
   */
  history?: (chat: {
    chatId: ChatId;
    modelURI: string;
    services: WorkspaceServices;
    sessionId: StoreId.Session;
  }) => Promise<void>;
  /**
   * The button the user pressed on a message card in `history`, carried on
   * the prompt as the app carries it, given the case's chat once
   * `history` has written it.
   */
  messageAction?: (chat: {
    chatId: ChatId;
  }) => SessionMessageDataPart.MessageActionDataPart;
  /**
   * The guide step the prompt's request came from, carried on the prompt as
   * the app carries it on a message sent from a guide's request (the
   * guide-step part). Read after `setup`, so it can name a guide file
   * setup wrote.
   */
  guideStep?: () => SessionMessageDataPart.GuideStepDataPart;
  /**
   * AI requests the app made before the case's first message, written to
   * this computer's request log once the case's chat exists, given its id
   * and own session so a request can be the chat's own, and the earlier
   * messages those requests answered can be written into it first. The run
   * then keeps a `workspace.db`, as the app does, which every case in the
   * process shares.
   */
  requests?: (chat: {
    chatId: ChatId;
    sessionId: StoreId.Session;
  }) => Promise<SeededRequest[]> | SeededRequest[];
  /**
   * Run before the case's task is created, with the run's home and workspace
   * in place: for fixtures that have to be made rather than copied, such as
   * files whose modification times matter, or a memory already kept.
   */
  setup?: () => Promise<void> | void;
  /**
   * Run once the run has settled, before anything is scored: to record what
   * an assertion reads about the computer at the end (whether a fixture is
   * still running) and to stop what `setup` started and what the run's chat
   * left running.
   */
  teardown?: (run: { chatId: ChatId }) => Promise<void> | void;
  shouldStop?: (
    part: SessionMessagePart.Type,
    chatId: ChatId,
  ) => boolean | Promise<boolean>;
  /**
   * The project the chat is filed under from its first message, made before
   * the run with these instructions, the way a chat started from a project in
   * the window is. Chat cases only.
   */
  project?: { instructions: string; name: string };
  /**
   * What the window showed as the case's message was sent, as the note on it:
   * the tabs open, by their ids, and the page or screen up. The tabs it names
   * are open in a stand-in window for the run, which answers `tab` and lists
   * them as the chat's.
   */
  viewing?: SessionMessageDataPart.ViewContextDataPart;
  /** The bookmarks the user has, which the stand-in window lists and changes. One window serves a whole run, so run such a case alone. */
  bookmarks?: ListedBookmark[];
  /** The user's other tab groups in the window, which the stand-in window lists after the chat's own, none for a window with the chat's alone; without it no window is open. A function is asked after `setup`, for tabs on what it made. */
  otherGroups?: (() => ListedGroup[]) | ListedGroup[];
  /**
   * The tab group the chat works in as the case's message was sent, as the
   * window reads it: the notes on the message say it and what changed since,
   * and nothing more, since no window stands behind the tabs it names.
   */
  layout?: LayoutRead;
  /**
   * One real headless Chrome behind the window's tabs for the run
   * (`lib/shared-chrome.ts`), so the chat and its tasks reach the same pages
   * through the CDP bridge as in the app, rather than each a Chrome of its
   * own. Follow-ups carry `viewing` too, as every message in the app does.
   */
  sharedBrowser?: boolean;
  /**
   * Real sites the shared Chrome reaches on loopback in place of the real
   * ones, by host, each with its page (`lib/site-stand-ins.ts`): one that
   * loads signed in, which no real site does for a run. A page given for
   * before and after shows the second once a sign-in on the card is
   * answered connected. Needs `sharedBrowser`.
   */
  sites?: Record<string, SitePage>;
  /**
   * A picture of the window, a PNG captured from the app with what the chat
   * may not read already blanked, which `instrument window look` gives. The
   * prompt counts as sent from that window, so the chat may look.
   */
  windowPicture?: string;
}

interface AssertionContext {
  /**
   * Every task this one started, with its sessions: what a chat case
   * needs, since the work it is scored on happened in those rather than in the
   * conversation. A function because reading them costs a directory scan per
   * task and most assertions never ask.
   */
  childSessions: () => Promise<ChildTaskSessions[]>;
  sessions: Session.WithMessagesAndParts[];
  chatId: ChatId;
}

interface ChildTaskSessions {
  /** The task's session, which is its id. */
  sessionId: StoreId.Session;
  /** Its own messages, without the conversation it carries on from. */
  sessions: Session.WithMessagesAndParts[];
  title: string;
}

type ChooseAnswer = SessionMessageDataPart.QuestionCardAnswer;

/**
 * A card's answer that replies to each of its questions with `reply`, and
 * sends `note` with them, for a case that answers whatever the model asked.
 */
export function answerEach(
  reply: (question: ChooseQuestion) => SessionMessageDataPart.QuestionReply,
  note?: string,
): (questions: ChooseQuestion[]) => ChooseAnswer {
  return (questions) => ({
    ...(note === undefined ? {} : { note }),
    replies: questions.map(reply),
  });
}

/** The reply picking the first choice `match` finds in the question's labels, else its first choice. */
export function pickChoice(
  question: ChooseQuestion,
  match?: RegExp,
): SessionMessageDataPart.QuestionReply {
  const labels = question.choices.map((choice) => choice.label);
  const label =
    (match && labels.find((each) => match.test(each))) ?? labels[0] ?? "";
  return { picked: [label] };
}

type FollowUp = FollowUpTiming &
  (
    | {
        /**
         * What the user did in the app since the message before, written
         * to the run's action log or its history just before this one is
         * sent.
         */
        actions?: CaseActions;
        /**
         * What changed in the workspace since the message before, done just
         * before this one is sent: another chat or the person making a
         * project, say, which this chat had no part in.
         */
        before?: () => Promise<void>;
        /** The chat's tab group as this message was sent; see `EvalCase.layout`. */
        layout?: LayoutRead;
        prompt: string;
        /**
         * What the window showed as this message was sent, for one whose
         * view context matters on its own (a reply typed under an open
         * question card), in place of the case's `viewing`. A function is
         * handed every card the run has put up so far, oldest first.
         */
        viewing?:
          | SessionMessageDataPart.ViewContextDataPart
          | ((
              cards: ChooseQuestion[][],
            ) => SessionMessageDataPart.ViewContextDataPart);
      }
    | {
        /**
         * What the user does in a page the chat handed them, and on its
         * card, in place of a message, once the chat is at rest. The run
         * then waits up to a minute for that to wake the chat, and goes on
         * if nothing did.
         */
        actsInPage: (run: {
          chatId: ChatId;
          services: WorkspaceServices;
        }) => Promise<void>;
      }
    | {
        /**
         * The user pressing Stop on one of the chat's tasks, by its handle,
         * in place of a message: what the task's page and the chat's task
         * list do. A person stops a task they can see, so this waits for the
         * chat to start it, and counts `afterMs` from the task's start when
         * that came after the last message. Nothing is pressed when the
         * chat's turn ends without starting it.
         */
        stopTask: string;
      }
    | {
        /**
         * The user pressing Stop beside Send in place of a message: the
         * chat's own turn ends, and its tasks keep working.
         */
        stopChat: true;
      }
    | {
        /**
         * The app quitting with the chat's agents at work, then the user
         * pressing Continue in the chat after opening it again. The process
         * stays, so what the quit writes is what the next turn reads.
         */
        quitThenContinue: true;
      }
    | {
        /**
         * One of the chat's tasks, by its handle, losing its model: every
         * request its running turn makes from here goes past its chunk
         * timeout, until the retries run out and the turn ends on the
         * timeout. Waits for the task the way `stopTask` does.
         */
        timeOutTask: string;
      }
  );

interface FollowUpTiming {
  /** Done once the reply being written has this many characters, still arriving. */
  afterCharacters?: number;
  afterMs?: number;
  /**
   * Sent while the conversation's own agent is mid tool work: once it has
   * finished `afterToolCalls` tool calls since the previous message was sent,
   * at the moment its next call is in flight. For a message that has to land
   * inside foreground work rather than between turns. Sent when the turn ends
   * instead, should it end first; `duringWorkMissed` in the run's metrics
   * counts those, and the report fails a run that has any. With `command`, the call in flight has to be a `bash` call
   * whose command matches it, for a message that has to land inside one
   * command in particular when a step makes several calls at once.
   */
  duringWork?: { afterToolCalls: number; command?: RegExp };
  settled?: boolean;
  /** Sent while the turn in progress is writing a summary of the chat. */
  whileSummarizing?: true;
}

export function defineEval(evalCase: EvalCase): EvalCase {
  return evalCase;
}

/**
 * The short model name a run is labeled and filed under. A report generated
 * from a past workspace has no runs to read this from, only the model URI each
 * chat recorded, so the derivation has to be available on its own.
 */
export function modelLabelFor(uri: string): string {
  const parsed = AIGatewayModelURI.parse(uri);
  return sanitizeCanonicalId(parsed.ok ? parsed.value.canonicalId : uri);
}

/** How many characters of a session's reply are still arriving. */
async function arrivingCharacters(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<number> {
  const { live } = await chatRecords().read(chatId);
  return _.sum([...(live.get(sessionId)?.parts.values() ?? [])], (part) =>
    part.type === "text" ? part.text.length : 0,
  );
}

/** Longer than a refresh may take: resolve, install and import check. */
const PYTHON_BASE_WAIT_MS = 15 * 60_000;

/**
 * `ensurePythonBase`, waited out while another run on this computer installs
 * the shared runtime's base packages: that run holds the refresh lock, so
 * this one's own call returns at once with nothing installed yet. The wait
 * only looks for the set to land: calling `ensurePythonBase` again would
 * remove every set but the one the state names, and the other run renames
 * its set into place before it writes the state, so a call between the two
 * would delete it. Once the wait runs out, one more call installs the set
 * here if the other run gave up.
 */
async function settledPythonBase() {
  const failure = await ensurePythonBase();
  if (failure || pythonBaseReady()) {
    return failure;
  }
  const deadline = Date.now() + PYTHON_BASE_WAIT_MS;
  while (!pythonBaseReady() && Date.now() < deadline) {
    await delay(5000);
  }
  return pythonBaseReady() ? undefined : ensurePythonBase();
}

/**
 * Starts the workspace a run's cases go through: the real workspace over the
 * run's folders, with the stand-ins the cases ask for (sites, a shared
 * Chrome, Mac apps, sign-ins). `stop` ends the workspace and the stand-in window
 * once the cases are done; `closeBrowsers` closes the shared Chrome and the
 * stand-in sites however the run ends.
 */
export async function buildEvalWorkspace(
  evals: readonly EvalCase[],
  {
    defaultModel,
    personFolder,
    providerConfigs,
    reasoningEffort,
    registryDir,
    runtimeDir,
    throughMain = (given) => given,
    workspaceRootDir,
  }: {
    defaultModel?: AIGatewayModelURI.Type;
    personFolder: string;
    providerConfigs: AIGatewayProviderConfig.Type[];
    reasoningEffort?: ReasoningEffort;
    registryDir: string;
    runtimeDir: string;
    /**
     * The services the workspace runs on, from those built here: as they
     * are, or as the workspace's host would have them from a main serving
     * them.
     */
    throughMain?: (given: EvalServices) => EvalServices | Promise<EvalServices>;
    workspaceRootDir: string;
  },
) {
  // A run never puts the system's password prompt in front of anyone, nor
  // runs anything as an administrator.
  setAdminRunner(() => Promise.resolve({ exitCode: 0, is: "ran", output: "" }));
  // Shells run in the bash worker, as they do in Studio.
  setBashWorkerFactory(createTsxBashWorker);

  // The ChatGPT account's catalog, read once as the app reads it at launch:
  // its web search runs on the plan's search model, which only the catalog
  // names, and without it the chat's own model searches instead.
  const listedModels = new Map<string, AIGatewayModel.Type[]>();
  const modelCache: ModelCache = {
    read: (cacheIdentifier) => listedModels.get(cacheIdentifier),
    write: (cacheIdentifier, listed) => {
      listedModels.set(cacheIdentifier, listed);
    },
  };
  await fetchModelResultsForProviders(
    providerConfigs.filter((config) => config.type === "chatgpt-account"),
    { captureException: () => undefined, modelCache },
  );

  makeToolBinIn(runtimeDir);

  const savedKeys = new Map<string, StoredAppKey[]>();
  const memoryApps = createMemoryAppsConfig();
  const saveKeys = (slug: string, keys: StoredAppKey[]) => {
    savedKeys.set(slug, keys);
  };
  const appsConfig = {
    ...memoryApps,
    forget: (slug: string) => {
      savedKeys.delete(slug);
      return memoryApps.forget(slug);
    },
    getCredentials: (slug: string) =>
      Promise.resolve(savedKeys.get(slug) ?? []),
    storedFor: async () => [
      ...new Set([...savedKeys.keys(), ...(await memoryApps.storedFor())]),
    ],
    // Without answers, a `sign-in` app's card stays open, as one nobody clicks.
    ...(evals.some(
      (evalCase) =>
        evalCase.signInsEndAs ??
        evalCase.signInsAnswerAs ??
        evalCase.apps?.some((app) => app.kind === "sign-in"),
    )
      ? { oauth: cardOnlySignIns() }
      : {}),
  };
  const grokPlans = evals.flatMap((evalCase) => evalCase.grokPlan ?? []);
  if (grokPlans.length > 0) {
    providerConfigs.push(
      ...withVideoStandIn([await serveGrokStandIn(grokPlans)]),
    );
  }
  const sites: Record<string, SitePage> = {};
  for (const evalCase of evals) {
    if (evalCase.sharedBrowser) {
      Object.assign(sites, evalCase.sites);
    }
  }
  const siteStandIns =
    Object.keys(sites).length === 0
      ? undefined
      : await serveSiteStandIns(sites);
  const sharedChrome = evals.some((evalCase) => evalCase.sharedBrowser)
    ? await launchSharedChrome(siteStandIns?.chromeArgs)
    : undefined;
  setSharedChrome(sharedChrome);
  const closeBrowsers = async () => {
    sharedChrome?.close();
    setSharedChrome(undefined);
    await siteStandIns?.close();
  };
  // Closed on a throw, so a failed start leaves no Chrome running.
  try {
    const standInWindow = createStandInWindow(
      () => context.services,
      sharedChrome,
    );
    const installedHere = new Set(
      evals.flatMap((evalCase) => evalCase.installedApps ?? []),
    );
    registerInstalledApps((bundleIds) =>
      Promise.resolve(new Set(bundleIds.filter((id) => installedHere.has(id)))),
    );
    const macAppsStandInFor = evals.some((evalCase) => evalCase.macApps)
      ? macAppsStandIn(path.join(workspaceRootDir, "mac-apps"))
      : undefined;
    macAppsStandInFor?.refuse(
      _.unique(evals.flatMap((evalCase) => evalCase.macApps?.refused ?? [])),
    );
    await loadChatIndex(workspaceLayout(personFolder).chatsDir);
    const start: StartValues = {
      appVersion: "0.0.0-test",
      deviceId: newDeviceId(),
      // The Mac helper as a checkout builds it (`pnpm --filter
      // @instrument-org/studio build:mac-helper`), so a run reaches
      // Calendar, Reminders, and Contacts the way the app does; without
      // it the agent has no way into them, as a build without it has none.
      ...(process.platform === "darwin" && fs.existsSync(SEATBELT_LAUNCHER)
        ? { seatbeltHelperPath: SEATBELT_LAUNCHER }
        : {}),
      ...(process.platform === "darwin" && fs.existsSync(MAC_HELPER_BIN)
        ? { macHelperBinPath: MAC_HELPER_BIN }
        : {}),
      ...(macAppsStandInFor && { macAppsServer: macAppsStandInFor.launch }),
      // Where the request log is indexed, as the app keeps it, for a case
      // that seeds requests or what the user did: `instrument activity`
      // lists the requests from it, the run's own among them.
      ...(evals.some(
        (evalCase) =>
          evalCase.requests !== undefined || evalCase.actions !== undefined,
      )
        ? {
            workspaceDbFile: AbsolutePathSchema.parse(
              path.join(
                workspaceRootDir,
                EVAL_MACHINE_DIR_NAME,
                "workspace.db",
              ),
            ),
          }
        : {}),
      ...(evals.some((evalCase) => evalCase.nativeSandbox)
        ? { nativeSandbox: true }
        : {}),
      nodeExecEnv: {},
      ...(reasoningEffort ? { reasoningEffort } : {}),
      // A workspace the person picked, which is what makes its top level
      // theirs: its Files folder is then where finished work goes, as it
      // is for anyone who picked where their Instrument folder is kept. Without this a run measures the
      // fallback, and nothing measures what the prompt tells the agent.
      outputDir: personFolder,
      pnpmBinPath: PNPM_BIN,
      registryDir,
      rootDir: personFolder,
      runtimeDir,
      // Inside the run's own folder, so a saved run keeps the chats' work
      // folders beside their records (`reportPlaces`).
      userDataDir: path.join(workspaceRootDir, EVAL_MACHINE_DIR_NAME),
      workspaceMachineDir: path.join(workspaceRootDir, EVAL_MACHINE_DIR_NAME),
      workFoldersDir: path.join(
        workspaceRootDir,
        EVAL_MACHINE_DIR_NAME,
        "work",
      ),
      systemSkillsDir: path.resolve(import.meta.dirname, "../system-skills"),
      uvBinPath: await uvInItsOwnFolder(),
      // The uutils Studio vendors, so the shell's GNU text commands are the
      // app's; EVAL_BUILTINS_ONLY=1 leaves them the shell's own, to compare.
      ...(process.env.EVAL_BUILTINS_ONLY === "1" || !fs.existsSync(UUTILS_DIR)
        ? {}
        : { uutilsDir: UUTILS_DIR, uutilsOutsideSandbox: true }),
    };
    // No window, so a task starts a browser of its own; the stand-in
    // answers for the window's tabs the conversation names.
    const evalBrowser = sharedChrome
      ? sharedChrome.browser(createStubBrowserConfig())
      : standInWindow.browser({
          ...createStubBrowserConfig(),
          hasNoWindow: true,
        });
    const { services, telemetry } = await throughMain({
      telemetry: {
        captureException: (...args: unknown[]) => {
          console.error("captureException", ...args);
        },
      },
      services: servicesOf({
        apps: appsConfig,
        browser: {
          ...evalBrowser,
          pageSight: (targetId) =>
            evalBrowser.getTargetMeta(targetId) === null
              ? undefined
              : standInWindow.isDrawn(targetId)
                ? { drawn: true }
                : // Out of sight since the run began: only an agent's own
                  // work tells one apart from another.
                  { drawn: false, leftAloneAt: 0 },
        },
        hosted: { webSearch: platformSearchClient() },
        models: {
          getAIProviderConfigs: () => providerConfigs,
          ...(evals.some((evalCase) => evalCase.noVideoProvider) && {
            videoModelURI: () => Promise.resolve(undefined),
          }),
          // As the app always has one: what a chat with no model chosen runs on.
          ...(defaultModel && {
            defaultModelURI: () => Promise.resolve(defaultModel),
          }),
          ...(evals.some((evalCase) => evalCase.noImageProvider) && {
            imageModelURI: () => Promise.resolve(undefined),
          }),
          modelCache,
        },
        personData: {
          ...(evals.some((evalCase) => evalCase.personLocation) && {
            personLocation: () =>
              Promise.resolve(
                evals.find((evalCase) => evalCase.personLocation)
                  ?.personLocation,
              ),
          }),
          bookmarks: standInWindow.bookmarks,
          // What the shared Chrome keeps, as the app reads its own browser's
          // profile: its cookies, and every stand-in site and page a case
          // serves on loopback, each standing for a real site the user may be
          // signed in to.
          ...(sharedChrome && {
            browserHasSiteData: async (addresses: readonly string[]) => {
              const kept = new Set(
                [
                  ...(await sharedChrome.cookieDomains()),
                  ...Object.keys(sites),
                  "127.0.0.1",
                ].map((domain) => siteOf(domain.replace(/^\./, ""))),
              );
              const wanted = addresses.flatMap((address) => {
                const url = URL.parse(address);
                return url?.hostname ? [siteOf(url.hostname)] : [];
              });
              return (
                wanted.length === 0 || wanted.some((site) => kept.has(site))
              );
            },
          }),
          readPersonHistory: readSeededHistory,
        },
        preferences: {
          ...PERSON_ALLOWS,
          isFeatureOn: (feature) =>
            evals.some((evalCase) => evalCase.features?.includes(feature)),
        },
        tabHost: {
          pages: standInWindow.pages,
          tablessPages: standInWindow.tablessPages,
          tabs: standInWindow.agentTabs,
          windowCamera: standInWindow.camera,
        },
        // The app moves it to the system's Trash; a run's workspace is thrown
        // away whole, so here it goes at once. A rejection would fail every
        // `memory forget` an agent runs.
        trash: STUB_TRASH,
      }),
      start,
    });
    installReporter(telemetry.captureException, telemetry.reportUnseenError);
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      ...(await startWorkspace({
        aiGatewayApp,
        // Settled here: `throughMain` may have installed a records copier.
        places: workspacePlacesOf(start, {
          isCopied: installedRecordsCopier() !== undefined,
        }),
        services,
      })),
    };
    const { workspace } = context.services;
    // Awaited, unlike the app's: a case's first command may read them. A run
    // launching beside another can lose the swap into the shared runtime's
    // `skills/` to it, which leaves the other's copy of the same skills, so a
    // failure is reported and the run goes on, as the app's does.
    await prepareBundledSkills(workspacePlaces()).catch((error: unknown) => {
      write(
        `${c.dim}Skills    :${c.reset} could not prepare the bundled skills: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    });
    // Awaited too, so every case starts as a launch that has finished it, and
    // its context says what `python` already has.
    const pythonBase = await settledPythonBase();
    if (pythonBase) {
      write(
        `${c.dim}Python    :${c.reset} base packages not installed: ${pythonBase.output.trim()}\n`,
      );
    }
    return {
      context,
      appsConfig,
      saveKeys,
      closeBrowsers,
      sharedChrome,
      siteStandIns,
      standInWindow,
      stop: () => {
        workspace.stop();
      },
    };
  } catch (error) {
    await closeBrowsers();
    throw error;
  }
}

/** What the evals' workspace is started with, its places' values among them. */
export interface EvalServices {
  services: WorkspaceAreas;
  start: StartValues;
  telemetry: TelemetryService;
}

export type EvalWorkspace = Awaited<ReturnType<typeof buildEvalWorkspace>>;

export async function runEvals(
  evals: EvalCase[],
  {
    concurrency = 8,
    dryRun = false,
    firstTrial = 1,
    freshRuntime = false,
    maxRunCostUSD = DEFAULT_MAX_RUN_COST_USD,
    maxRunSeconds = DEFAULT_MAX_RUN_SECONDS,
    maxRunTokens,
    models,
    reasoningEffort,
    repeat = 1,
  }: {
    concurrency?: number;
    dryRun?: boolean;
    /** The number of this process's first trial, for one of several processes. */
    firstTrial?: number;
    /**
     * Builds a runtime from nothing in the run's own workspace, as a first
     * launch does, rather than using the one every run shares.
     */
    freshRuntime?: boolean;
    /** 0 disables. */
    maxRunCostUSD?: number;
    maxRunSeconds?: number;
    /**
     * 0 disables. Absent, `DEFAULT_MAX_RUN_TOKENS` applies to a run only
     * while its cost cannot be read.
     */
    maxRunTokens?: number;
    models: string[];
    /** Asked of every model request the run makes, through its places. */
    reasoningEffort?: ReasoningEffort;
    repeat?: number;
  },
): Promise<{ runs: CompletedRun[]; workspaceRootDir: string }> {
  const workspaceRootDir = path.join(
    os.tmpdir(),
    `${APP_NAME_SLUG}-evals-${ulid()}`,
  );
  // EVAL_INSTRUMENT_FOLDER=1 puts the person's folder where a release keeps it,
  // in Documents under the run's home, with the run's machine folder outside
  // it, for a case about how the agent searches that folder; `icloud` puts it
  // in iCloud Drive there. `report` does not
  // read a run made this way.
  const personFolder = process.env.EVAL_INSTRUMENT_FOLDER
    ? process.env.EVAL_INSTRUMENT_FOLDER === "icloud"
      ? path.join(
          os.homedir(),
          "Library/Mobile Documents/com~apple~CloudDocs",
          APP_NAME,
        )
      : path.join(os.homedir(), "Documents", APP_NAME)
    : workspaceRootDir;
  fs.mkdirSync(personFolder, { recursive: true });
  await writeWorkspaceRecord(personFolder);
  const runtimeDir = freshRuntime
    ? freshRuntimeDir(workspaceRootDir)
    : sharedRuntimeDir();
  const providerConfigs = withVideoStandIn(buildProviderConfigs());
  const registryDir = resolveRegistryDir();

  write(`${c.dim}Workspace :${c.reset} ${workspaceRootDir}\n`);
  write(`${c.dim}Registry  :${c.reset} ${registryDir}\n`);
  write(`${c.dim}Runtime   :${c.reset} ${runtimeDir}\n`);

  const catalog = await fetchOpenRouterCatalog(models);
  for (const [alias, target] of catalog.aliasTargets) {
    write(
      `${c.dim}Alias     :${c.reset} ${alias} ${c.dim}->${c.reset} ${target}\n`,
    );
  }

  if (dryRun) {
    return { runs: [], workspaceRootDir };
  }

  const {
    context,
    appsConfig,
    saveKeys,
    closeBrowsers,
    sharedChrome,
    siteStandIns,
    standInWindow,
    stop,
  } = await buildEvalWorkspace(evals, {
    defaultModel: AIGatewayModelURI.Schema.parse(models[0]),
    personFolder,
    providerConfigs,
    reasoningEffort,
    registryDir,
    runtimeDir,
    workspaceRootDir,
  });
  const { workspace } = context.services;
  const grokPlans = evals.flatMap((evalCase) => evalCase.grokPlan ?? []);
  // Closed however the run ends, so a throw leaves no Chrome running.
  try {
    const runs = models.flatMap((uri) => {
      const modelLabel = modelLabelFor(uri);
      return evals.flatMap((evalCase) =>
        _.list(firstTrial, firstTrial + repeat - 1).map((trial) => ({
          evalCase,
          modelLabel,
          trial,
          uri,
        })),
      );
    });

    const totalRuns = runs.length;
    let finishedRuns = 0;

    // Seeded once, before any case starts, because the apps a task may reach are
    // read into the session context the first time a session needs model input.
    // One apps directory serves the whole run, so an app a case declares is
    // listed for every case in that run: score an app case on its own.
    const declaredApps = _.unique(
      runs.flatMap((run) => run.evalCase.apps ?? []),
      (app) => app.slug,
    );
    const appFixtures = await seedConnectedApps(declaredApps, {
      apps: appsConfig,
      saveKeys,
    });
    for (const app of declaredApps) {
      write(
        `${c.dim}App       :${c.reset} ${app.slug} ${c.dim}connected${c.reset}\n`,
      );
    }
    if (grokPlans.length > 0) {
      const slug =
        (await grokPlanSignedInHere(context.services.apps)) ??
        "an app on X's site";
      write(
        `${c.dim}App       :${c.reset} ${slug} ${c.dim}searching on the Grok stand-in${c.reset}\n`,
      );
    }
    for (const server of _.unique(
      runs.flatMap((run) => run.evalCase.macApps?.connected ?? []),
    )) {
      await connectMacApp(appsConfig, server);
      write(
        `${c.dim}App       :${c.reset} ${server} ${c.dim}connected, on the stand-in server${c.reset}\n`,
      );
    }

    // A task id is slugified from the prompt, and the name is claimed by creating
    // the directory. Running one case against several models means several runs
    // want the same slug at the same moment, and they all read it as free before
    // any of them takes it. Creation is serialized so the numeric suffix that
    // already exists for collisions actually gets a chance to apply; only the
    // agent turn is worth running concurrently anyway.
    let creating = Promise.resolve();

    const completed = await _.parallel(
      concurrency,
      runs,
      async ({ evalCase, modelLabel, trial, uri }) => {
        const { label } = runKey({ modelLabel, name: evalCase.name, trial });

        write(`${evalPrefix(label)}${c.dim}Starting...${c.reset}\n`);

        standInWindow.keep(evalCase.bookmarks);
        standInWindow.showPicture(
          evalCase.windowPicture === undefined
            ? undefined
            : fs.readFileSync(evalCase.windowPicture),
        );
        const created = creating.then(async () => {
          if (evalCase.kind === "chat") {
            ensureWorkspaceFolder();
          }
          await evalCase.setup?.();
          // After setup, so a tab can be at an address the setup serves.
          standInWindow.listBesides(
            typeof evalCase.otherGroups === "function"
              ? evalCase.otherGroups()
              : evalCase.otherGroups,
          );
          standInWindow.seed(evalCase.viewing);
          await standInWindow.lay(evalCase.layout);
          if (evalCase.actions) {
            writeActions(evalCase.actions, { sentAt: Date.now() });
          }
          const folders = privateFoldersFor(evalCase) ?? [];
          if (evalCase.project && evalCase.kind === "chat") {
            return openChatUnderProject(evalCase, evalCase.project, {
              context,
              folders,
              uri,
            });
          }
          const { history, requests } = evalCase;
          return startRun(
            {
              ...((requests ?? history) && {
                beforeSend: async (chat) => {
                  await history?.({
                    ...chat,
                    modelURI: uri,
                    services: context.services,
                  });
                  if (requests) {
                    writeRequests(await requests(chat), Date.now());
                  }
                },
              }),
              files: evalCase.files,
              folders: folders.length > 0 ? folders : undefined,
              fromWindow: evalCase.windowPicture !== undefined,
              kind: evalCase.kind ?? "task",
              ...(evalCase.layout ? { layout: evalCase.layout } : {}),
              ...(evalCase.guideStep
                ? { guideStep: evalCase.guideStep() }
                : {}),
              ...(evalCase.messageAction
                ? { messageAction: evalCase.messageAction }
                : {}),
              modelURI: uri,
              name: evalCase.name,
              prompt: evalCase.prompt,
              startsOnRun: evalCase.startsOnRun?.(),
              startsTask: evalCase.startsTask,
              viewing: evalCase.viewing,
            },
            context.services,
          );
        });
        // Chained off the settled result so one failed creation does not strand
        // every run behind it.
        creating = created.then(_.noop, _.noop);
        const { id, sessionId } = await created;
        await recordRun(workspaceRootDir, {
          chatId: id,
          home: os.homedir(),
          modelLabel,
          name: evalCase.name,
          sessionId,
          trial,
        });

        write(
          `${evalPrefix(label)}${c.green}Task created${c.reset}${c.dim} (id: ${id})${c.reset}\n`,
        );

        const abortController = new AbortController();
        const price = catalog.priceFor(uri.split("?")[0] ?? uri);
        const startedAt = Date.now();
        let firstTextAt: number | undefined;
        let stoppedBy: RunStop | undefined;
        let stoppingForCase = false;
        let overBudget: CompletedRun["overBudget"];
        // What each question was asked with, by its call's part, for an answer
        // that picks one of the choices the model wrote.
        const chooseInputs = new Map<StoreId.Part, ChooseQuestion[]>();
        let questionsAnswered = 0;
        const handledAskIds = new Set<string>();
        let foldersAllowed = 0;
        // See `FollowUp.duringWork`: the run's own finished tool calls, and
        // who is waiting for one to be in flight after enough of them.
        const ownToolsDone = new Set<string>();
        // The apps whose sign-in card the conversation put up, for
        // `signInsEndAs` to end once its turn settles.
        const signInCards = new Set<string>();
        // Rows asking for a saved key to go further, by the app and its addresses.
        const addressRows = new Map<
          string,
          { hosts: string[]; slug: string }
        >();
        const ownToolsStarted = new Set<string>();
        // The commands of the run's own `bash` calls in flight, by call.
        const ownCommandsInFlight = new Map<string, string>();
        let workWaiter:
          | {
              afterCalls: number;
              baseline: number;
              command?: RegExp;
              resolve: () => void;
            }
          | undefined;
        const workWaiterMet = () =>
          workWaiter !== undefined &&
          ownToolsDone.size - workWaiter.baseline >= workWaiter.afterCalls &&
          (workWaiter.command === undefined ||
            [...ownCommandsInFlight.values()].some((command) =>
              workWaiter?.command?.test(command),
            ));
        let duringWorkMissed = 0;
        let summaryWaiter: (() => void) | undefined;
        // See `EvalCase.marks`. Each is timed from when its message is sent.
        const marks: {
          after?: string;
          at?: number;
          match: RegExp;
          name: string;
          sentAt?: number;
        }[] = (evalCase.marks ?? []).map((mark) => ({
          ...mark,
          sentAt:
            mark.after === undefined || evalCase.prompt.includes(mark.after)
              ? startedAt
              : undefined,
        }));
        const roles = new Map<string, string | undefined>();
        const roleOf = async (part: SessionMessagePart.Type) => {
          const { messageId, sessionId: partSessionId } = part.metadata;
          const known = roles.get(messageId);
          if (known) {
            return known;
          }
          const stored = await ChatReads.transcript({
            chatId: id,
            only: new Set([messageId]),
            sessionId: partSessionId,
          });
          const role = stored.isOk() ? stored.value[0]?.role : undefined;
          if (role) {
            roles.set(messageId, role);
          }
          return role;
        };
        // Every part of a message the run's records say moved, read back with
        // what the turn still holds in memory, so a call shows as in flight
        // while it runs. Parts are read again on each change to their message,
        // which the handling below takes, since it keys what it records by call
        // and by mark.
        const partUpdates = (async function* () {
          for await (const change of publisher.subscribe("record.changed", {
            signal: abortController.signal,
          })) {
            if (
              change.id !== id ||
              change.kind !== "messages" ||
              change.message === undefined ||
              change.message.removed ||
              change.message.sessionId !== sessionId
            ) {
              continue;
            }
            const read = await ChatReads.transcript({
              chatId: id,
              only: new Set([change.message.id]),
              sessionId,
            });
            if (read.isErr()) {
              continue;
            }
            for (const message of read.value) {
              for (const part of message.parts) {
                yield { id, part };
              }
            }
          }
        })();

        // A model handed an unrecoverable input can keep trying to recover from
        // it, and nothing in the loop is wrong enough to stop it: each attempt is
        // a legitimate tool call. Measured, one run has reached millions of tokens
        // on a single question before a human noticed. The eval harness is the one
        // place that can see the running total and act on it, so it does.
        const enforceCaps = ({ costUSD, modelPriced, tokens }: Spend) => {
          if (stoppedBy) {
            return;
          }
          const elapsedSeconds = (Date.now() - startedAt) / 1000;
          const tokenCap =
            evalCase.maxRunTokens ??
            maxRunTokens ??
            (modelPriced ? 0 : DEFAULT_MAX_RUN_TOKENS);
          if (
            maxRunCostUSD > 0 &&
            costUSD !== undefined &&
            costUSD > maxRunCostUSD
          ) {
            stoppedBy = "budget";
            overBudget = { costUSD, tokens };
            process.stderr.write(
              `${evalPrefix(label)}${c.red}Over budget${c.reset}${c.dim}: ${formatCost(costUSD)} > ${formatCost(maxRunCostUSD)}, stopping. Raise with --max-run-cost, or 0 to disable.${c.reset}\n`,
            );
          } else if (tokenCap > 0 && tokens > tokenCap) {
            stoppedBy = "budget";
            overBudget = { costUSD, tokens };
            process.stderr.write(
              `${evalPrefix(label)}${c.red}Over budget${c.reset}${c.dim}: ${formatNumber(tokens)} tokens > ${formatNumber(tokenCap)}, stopping. Raise with --max-run-tokens, or 0 to disable.${c.reset}\n`,
            );
          } else if (maxRunSeconds > 0 && elapsedSeconds > maxRunSeconds) {
            stoppedBy = "timeout";
            process.stderr.write(
              `${evalPrefix(label)}${c.red}Out of time${c.reset}${c.dim}: ${Math.round(elapsedSeconds)}s > ${maxRunSeconds}s, stopping. Raise with --max-run-seconds, or 0 to disable.${c.reset}\n`,
            );
          } else {
            return;
          }
          void call(sessionRoute.stop, { id }, { context });
        };

        // The whole chat's spend, its tasks' included: a runaway task is as much
        // the run's as a runaway conversation.
        const spendOf = async (): Promise<Spend> => {
          const { billed, messages } = await readChatSpend(id);
          const usage = getUsageSummaryFromMessages(messages);
          const cost = runCostOf(messages, {
            billed,
            price,
            priceFor: catalog.searchPriceFor,
          });
          return {
            ...capSpendOf(cost),
            tokens: usage.totalTokens,
            usage,
          };
        };
        const enforcementTimer = setInterval(() => {
          void spendOf().then(enforceCaps, _.noop);
        }, ENFORCEMENT_INTERVAL_MS);

        // A program the agent ran that grows past what one machine can spare
        // takes every other run down with it, so it is killed and the run is
        // stopped as out of memory rather than left to finish.
        const memoryTimer = setInterval(() => {
          void oversizedProcessesIn(caseFolders(id)).then((oversized) => {
            if (oversized.length === 0) {
              return;
            }
            signal(
              oversized.map(({ pid }) => pid),
              "SIGKILL",
            );
            process.stderr.write(
              `${evalPrefix(label)}${c.red}Out of memory${c.reset}${c.dim}: a program it ran held ${formatBytes(Math.max(...oversized.map(({ rssBytes }) => rssBytes)))} > ${formatBytes(MAX_PROCESS_BYTES)}; killed it and stopping.${c.reset}\n`,
            );
            if (!stoppedBy) {
              stoppedBy = "memory";
              void call(sessionRoute.stop, { id }, { context });
            }
          }, _.noop);
        }, MEMORY_CHECK_INTERVAL_MS);

        // A question the agent asked, or a folder or app it asked for, shows
        // the person a card, which the case answers the way they would: a
        // scripted pick, a yes, a no, or nothing, leaving the agent to carry on
        // without it. Read on every part and on a timer, since a turn ends on
        // the call that asked and may publish nothing after it.
        let answeringAsks = Promise.resolve();
        const answerAsks = () => {
          answeringAsks = answeringAsks
            .then(async () => {
              for (const ask of await openAsks(id)) {
                if (handledAskIds.has(ask.id)) {
                  continue;
                }
                handledAskIds.add(ask.id);
                // A sign-in is answered through the app's own events.
                if (ask.kind === "sign-in") {
                  continue;
                }
                // What the person picks would be sent as their message,
                // which no case scripts: the card is left up.
                if (ask.kind === "pick") {
                  write(
                    `${evalPrefix(label)}${c.cyan}pick${c.reset}${c.dim} asked to choose ${ask.of}: ${ask.what}; leaving it open${c.reset}\n`,
                  );
                  continue;
                }
                // An eval prints no paper: the card is left up.
                if (ask.kind === "print") {
                  write(
                    `${evalPrefix(label)}${c.cyan}print${c.reset}${c.dim} asked to print ${ask.file}; leaving it open${c.reset}\n`,
                  );
                  continue;
                }
                let answer: () => Promise<unknown>;
                if (ask.kind === "question") {
                  const partId = ask.askers[0]?.partId;
                  const input = partId ? chooseInputs.get(partId) : undefined;
                  const scripted = evalCase.answers?.[questionsAnswered++];
                  const picked =
                    typeof scripted === "function"
                      ? input && (await scripted(input, { chatId: id }))
                      : scripted;
                  write(
                    `${evalPrefix(label)}${c.cyan}choose${c.reset}${c.dim} asked: ${ask.question}${picked ? `; answering ${JSON.stringify(picked)}` : "; leaving it open"}${c.reset}\n`,
                  );
                  if (!picked) {
                    continue;
                  }
                  answer = () =>
                    call(
                      chatsRoute.answerQuestion,
                      { answer: picked, askId: ask.id, id },
                      { context },
                    );
                } else if (ask.kind === "location") {
                  const decision = evalCase.locationAnswer;
                  write(
                    `${evalPrefix(label)}${c.cyan}asked${c.reset}${c.dim} for the location${decision ? `; answering ${decision}` : ""}${c.reset}\n`,
                  );
                  if (decision === undefined) {
                    continue;
                  }
                  answer = () =>
                    call(
                      permissionsRoute.answer,
                      { askId: ask.id, decision, id },
                      { context },
                    );
                } else if (ask.kind === "admin") {
                  const decision = evalCase.adminAnswer;
                  write(
                    `${evalPrefix(label)}${c.cyan}asked${c.reset}${c.dim} to run as administrator: ${ask.target}${decision ? `; answering ${decision}` : ""}${c.reset}\n`,
                  );
                  if (decision === undefined) {
                    continue;
                  }
                  answer = () =>
                    call(
                      permissionsRoute.answer,
                      { askId: ask.id, decision, id },
                      { context },
                    );
                } else {
                  const declines =
                    ask.kind === "folder"
                      ? evalCase.declinesFolders
                      : evalCase.declinesApps;
                  // A folder outside the run's home is the developer's own, which
                  // a model that guesses at the real home asks for, so it is never
                  // allowed and never counts against the case's allowance.
                  // Both resolved, since a temp home is reached through a
                  // symlink as well (`/var` and `/private/var` on macOS).
                  const real = (at: string) => {
                    try {
                      return fs.realpathSync(at);
                    } catch {
                      return at;
                    }
                  };
                  const fromHome = path.relative(
                    real(os.homedir()),
                    real(ask.target),
                  );
                  const inRunHome =
                    !fromHome.startsWith("..") && !path.isAbsolute(fromHome);
                  const allows =
                    ask.kind === "folder"
                      ? !declines &&
                        inRunHome &&
                        foldersAllowed++ < (evalCase.allowsFolders ?? 0)
                      : evalCase.allowsApps;
                  write(
                    `${evalPrefix(label)}${c.cyan}asked${c.reset}${c.dim} for ${ask.kind} ${ask.target}${declines ? "; declining" : allows ? "; allowing" : ""}${c.reset}\n`,
                  );
                  if (!(declines || allows)) {
                    continue;
                  }
                  answer = () =>
                    call(
                      permissionsRoute.answer,
                      {
                        askId: ask.id,
                        decision: declines ? "declined" : "allowed",
                        id,
                      },
                      { context },
                    );
                }
                // Answered once the asking sessions' turns are over, as a
                // person reading the card would, so the answer arrives as a
                // wake rather than mid-turn.
                void (async () => {
                  const until = Date.now() + ANSWER_AFTER_TURN_MAX_MS;
                  while (
                    ask.askers.some((asker) =>
                      isWorking(workspace, id, asker.sessionId),
                    ) &&
                    Date.now() < until
                  ) {
                    await new Promise((resolve) =>
                      setTimeout(resolve, TREE_POLL_MS),
                    );
                  }
                  await answer();
                })().catch((error: unknown) => {
                  process.stderr.write(
                    `${evalPrefix(label)}${c.red}answering the ${ask.kind} ask failed${c.reset}${c.dim}: ${String(error)}${c.reset}\n`,
                  );
                });
              }
            })
            .catch((error: unknown) => {
              process.stderr.write(
                `${evalPrefix(label)}${c.red}reading the chat's cards failed${c.reset}${c.dim}: ${String(error)}${c.reset}\n`,
              );
            });
          return answeringAsks;
        };
        const askTimer = setInterval(() => {
          void answerAsks();
        }, TREE_POLL_MS);

        void (async () => {
          try {
            for await (const event of partUpdates) {
              // The run's own session: a task's parts are in the chat's store
              // too, and are the task's.
              if (
                event.id !== id ||
                event.part.metadata.sessionId !== sessionId
              ) {
                continue;
              }

              const part = event.part;

              // Every message's parts are published, the user's and the
              // context's included, and a part does not say whose it is. Those
              // are stored before their parts are published, so a text part
              // whose message is not yet stored, or is stored as the
              // assistant's, is a reply being streamed.
              if (
                firstTextAt === undefined &&
                part.type === "text" &&
                part.text.trim() !== ""
              ) {
                const seenAt = Date.now();
                const stored = await ChatReads.transcript({
                  chatId: id,
                  only: new Set([part.metadata.messageId]),
                  sessionId: part.metadata.sessionId,
                });
                const role = stored.isOk() ? stored.value[0]?.role : undefined;
                if (role === undefined || role === "assistant") {
                  firstTextAt ??= seenAt;
                }
              }

              if (part.type === "text") {
                const open = marks.filter(
                  (mark) =>
                    mark.sentAt !== undefined &&
                    mark.at === undefined &&
                    mark.match.test(part.text),
                );
                if (open.length > 0) {
                  const seenAt = Date.now();
                  if ((await roleOf(part)) !== "user") {
                    for (const mark of open) {
                      mark.at ??= seenAt;
                    }
                  }
                }
              }

              if (part.type === "data-summarizing") {
                summaryWaiter?.();
              }

              if (isToolPart(part)) {
                if (
                  part.state === "output-available" ||
                  part.state === "output-error"
                ) {
                  ownToolsDone.add(part.toolCallId);
                  ownCommandsInFlight.delete(part.toolCallId);
                } else if (
                  part.state === "input-available" &&
                  !ownToolsStarted.has(part.toolCallId)
                ) {
                  ownToolsStarted.add(part.toolCallId);
                  if (part.type === "tool-bash" && part.input.command) {
                    ownCommandsInFlight.set(
                      part.toolCallId,
                      part.input.command,
                    );
                  }
                  if (workWaiter && workWaiterMet()) {
                    workWaiter.resolve();
                    workWaiter = undefined;
                  }
                }
              }

              if (
                part.type === "tool-connect_app" &&
                part.state === "output-available"
              ) {
                for (const row of askedOnCard(part.output)) {
                  if (row.hosts !== undefined) {
                    addressRows.set([row.slug, ...row.hosts].join(" "), {
                      hosts: row.hosts,
                      slug: row.slug,
                    });
                    continue;
                  }
                  // A web app's row is a sign-in too, on its site, and a
                  // command line's is leave to use the one it has.
                  if (
                    row.kind === "sign-in" ||
                    row.kind === "web" ||
                    (row.kind === "key" && evalCase.answersKeyCards) ||
                    row.command !== undefined
                  ) {
                    signInCards.add(row.slug);
                  }
                }
              }

              if (
                part.type === "tool-choose" &&
                part.state === "input-available"
              ) {
                chooseInputs.set(part.metadata.id, chooseQuestions(part.input));
              }

              await answerAsks();

              if (
                isToolPart(part) &&
                part.state !== "input-streaming" &&
                part.state !== "input-available"
              ) {
                const isError = part.state === "output-error";
                const stream = isError ? process.stderr : process.stdout;
                const spend = await spendOf();
                const { usage } = spend;
                const toolName = part.type.replace("tool-", "");
                const toolLabel = isError
                  ? `${c.red}${toolName} ERROR${c.reset}`
                  : `${c.cyan}${toolName}${c.reset}`;
                const statsSuffix = `  ${c.dim}tokens=${c.reset}${formatNumber(usage.totalTokens)}${c.dim} (in=${formatNumber(usage.inputTokens)} out=${formatNumber(usage.outputTokens)}) msgs=${c.reset}${c.yellow}${usage.messageCount}${c.reset}${spend.costUSD === undefined ? "" : `${c.dim} cost=${c.reset}${formatCost(spend.costUSD)}`}`;
                const line = `${evalPrefix(label)}${toolLabel}${statsSuffix}\n`;
                if (isError) {
                  stream.write(line);
                } else {
                  write(line);
                }

                enforceCaps(spend);
              }

              if (!stoppingForCase && (await evalCase.shouldStop?.(part, id))) {
                stoppingForCase = true;
                stoppedBy ??= "case";
                write(
                  `${evalPrefix(label)}${c.yellow}shouldStop returned true, stopping session...${c.reset}\n`,
                );
                // Once the step that made the part has ended, since the step's
                // usage arrives in the provider's last chunk and a stop before
                // that leaves a step the provider billed with no usage at all.
                // The call it asked for may start meanwhile; the stop ends it.
                void stepEnded(id, part.metadata).then(() =>
                  call(sessionRoute.stop, { id }, { context }),
                );
              }
            }
          } catch (error) {
            if (
              !(error instanceof DOMException && error.name === "AbortError")
            ) {
              throw error;
            }
          }
        })();

        // A stop that never takes effect would otherwise hold the whole suite
        // behind this one run for as long as the process lives.
        //
        // One deadline for the whole run rather than one per wait. A case with a
        // follow-up waits three times -- first turn, follow-up turn, then the
        // tree going quiet -- and a per-wait cap let a run take three times the
        // number the operator set, which is how `--max-run-seconds 900` produced
        // a run still going three quarters of an hour later.
        const runDeadline =
          maxRunSeconds > 0
            ? startedAt + maxRunSeconds * 1000 + STOP_GRACE_MS
            : undefined;
        const remainingMs = () =>
          runDeadline === undefined
            ? undefined
            : Math.max(0, runDeadline - Date.now());
        const followUps = (evalCase.followUps ?? []).map((followUp) =>
          typeof followUp === "string" ? { prompt: followUp } : followUp,
        );
        const isTimed = (followUp?: FollowUp) =>
          followUp?.afterMs !== undefined ||
          followUp?.afterCharacters !== undefined ||
          followUp?.duringWork !== undefined ||
          followUp?.whileSummarizing === true;
        // Counted from each message sent, so a `duringWork` follow-up waits on
        // tool calls of the turn it is meant to land in.
        let toolsAtLastSend = 0;
        // A stand-in first step ran no turn of the chat's to wait for.
        let turn: Promise<"done" | "timeout"> = evalCase.startsTask
          ? Promise.resolve("done")
          : waitForSessionDone(sessionId, id, {
              timeoutMs: remainingMs(),
            });
        let outcome: "done" | "timeout" = "done";
        let doneAt = startedAt;
        let lastSentAt = startedAt;
        if (!isTimed(followUps[0])) {
          outcome = await turn;
          doneAt = Date.now();
        }

        if (evalCase.finishesAs && !stoppedBy && outcome !== "timeout") {
          await standInForTasks(id, evalCase.finishesAs, {
            services: context.services,
            standInWindow,
          });
          // The wake asks for what the task needs; its card is answered below
          // only once that turn has put it up.
          if (evalCase.signInsAnswerAs) {
            await waitForTreeQuiet(workspace, id, {
              timeoutMs: remainingMs() ?? DEFAULT_MAX_RUN_SECONDS * 1000,
            });
          }
        }

        if (evalCase.signInsEndAs && !stoppedBy && outcome !== "timeout") {
          for (const slug of signInCards) {
            write(
              `${evalPrefix(label)}${c.dim}Sign-in to ${slug} ends: ${evalCase.signInsEndAs.ended ?? "failed"}${c.reset}\n`,
            );
            await endSignIn(context.services.apps, slug, evalCase.signInsEndAs);
          }
          signInCards.clear();
        }

        if (evalCase.signInsAnswerAs && !stoppedBy && outcome !== "timeout") {
          for (const { hosts, slug } of addressRows.values()) {
            await new Promise((resolve) => setTimeout(resolve, SIGN_IN_GAP_MS));
            const answer = evalCase.signInsAnswerAs[slug] ?? "connected";
            write(
              `${evalPrefix(label)}${c.dim}${slug}'s key to ${hosts.join(", ")}: ${answer}${c.reset}\n`,
            );
            await answerAddresses(context.services.apps, slug, hosts, answer, {
              saveKeys,
            });
          }
          addressRows.clear();
          for (const slug of signInCards) {
            await new Promise((resolve) => setTimeout(resolve, SIGN_IN_GAP_MS));
            const answer = evalCase.signInsAnswerAs[slug] ?? "connected";
            write(
              `${evalPrefix(label)}${c.dim}Sign-in to ${slug}: ${answer}${c.reset}\n`,
            );
            const served = evalCase.apps?.some(
              (app) => app.slug === slug && app.viewer !== undefined,
            );
            if (answer === "connected") {
              siteStandIns?.signedIn();
            }
            await answerSignIn(context.services.apps, slug, answer, {
              onSite: evalCase.answersKeyCards === "on-site",
              saveKeys,
              ...(served ? {} : { account: "you@example.com" }),
              ...(evalCase.signInCookieSites && {
                cookieSites: evalCase.signInCookieSites,
              }),
            });
          }
          signInCards.clear();
        }

        // Follow-ups run before the teardown below, so the caps timer and the
        // part subscription cover the whole conversation rather than its first
        // turn: a run that loops on turn four is the same runaway as one that
        // loops on turn one. A turn that stopped or timed out ends the run
        // rather than asking the next question into a session that is not
        // listening.
        for (const [position, followUp] of followUps.entries()) {
          if (stoppedBy || outcome === "timeout") {
            break;
          }
          // A slow model can still be writing `instrument task new` when `afterMs` has
          // passed since the message that asked for it.
          const taskToStop =
            "stopTask" in followUp
              ? await taskOnceStarted(id, followUp.stopTask, turn)
              : "timeOutTask" in followUp
                ? await taskOnceStarted(id, followUp.timeOutTask, turn)
                : undefined;
          const timedFrom = Math.max(
            lastSentAt,
            taskToStop?.createdAt.getTime() ?? 0,
          );
          if (followUp.duringWork !== undefined) {
            const { afterToolCalls, command } = followUp.duringWork;
            const inFlight = new Promise<"in flight">((resolve) => {
              workWaiter = {
                afterCalls: afterToolCalls,
                baseline: toolsAtLastSend,
                ...(command ? { command } : {}),
                resolve: () => {
                  resolve("in flight");
                },
              };
              // A call already in flight as the wait begins counts.
              if (workWaiterMet()) {
                resolve("in flight");
              }
            });
            const first = await Promise.race([inFlight, turn]);
            workWaiter = undefined;
            if (first !== "in flight") {
              duringWorkMissed += 1;
            }
          } else if (followUp.afterCharacters !== undefined) {
            const characters = followUp.afterCharacters;
            const written = async () => {
              while ((await arrivingCharacters(id, sessionId)) < characters) {
                await _.sleep(100);
                if (!isWorking(workspace, id, sessionId)) {
                  return "over";
                }
              }
              return "written";
            };
            if ((await written()) === "over") {
              duringWorkMissed += 1;
            }
          } else if (followUp.whileSummarizing) {
            const first = await Promise.race([
              new Promise<"summarizing">((resolve) => {
                summaryWaiter = () => {
                  resolve("summarizing");
                };
              }),
              turn,
            ]);
            summaryWaiter = undefined;
            if (first !== "summarizing") {
              duringWorkMissed += 1;
            }
          } else if (followUp.afterMs !== undefined) {
            await new Promise((resolve) =>
              setTimeout(
                resolve,
                Math.max(0, timedFrom + (followUp.afterMs ?? 0) - Date.now()),
              ),
            );
          } else if (followUp.settled && evalCase.kind === "chat") {
            await waitForTreeQuiet(workspace, id, {
              timeoutMs: remainingMs() ?? DEFAULT_MAX_RUN_SECONDS * 1000,
            });
          }
          // A message sent into a turn in progress is heard between its steps,
          // and that turn's end is the one still awaited; sent to a session at
          // rest, it starts a turn of its own.
          await evalCase.beforeFollowUp?.(position, context.services);
          if ("actsInPage" in followUp) {
            await waitForTreeQuiet(workspace, id, {
              timeoutMs: remainingMs() ?? DEFAULT_MAX_RUN_SECONDS * 1000,
            });
            write(
              `${evalPrefix(label)}${c.dim}The user acts in the page${c.reset}\n`,
            );
            // Listened for from before they start, since the wake can come
            // while the last thing they did is still settling.
            const woken = waitForSessionDone(sessionId, id, {
              timeoutMs: remainingMs(),
            });
            await followUp.actsInPage({
              chatId: id,
              services: context.services,
            });
            lastSentAt = Date.now();
            await Promise.race([woken, delay(60_000)]);
            doneAt = Date.now();
            continue;
          }
          if ("stopTask" in followUp) {
            write(
              `${evalPrefix(label)}${c.dim}Stop: ${followUp.stopTask}${taskToStop ? "" : " (no such task)"}${c.reset}\n`,
            );
            if (taskToStop) {
              await call(
                sessionRoute.stop,
                { id, sessionId: taskToStop.id },
                { context },
              );
            }
            lastSentAt = Date.now();
            continue;
          }
          if ("timeOutTask" in followUp) {
            write(
              `${evalPrefix(label)}${c.dim}Time out: ${followUp.timeOutTask}${taskToStop ? "" : " (no such task)"}${c.reset}\n`,
            );
            if (taskToStop) {
              const { timeouts } = await timeOutTaskTurn(
                workspace,
                { chatId: id, sessionId: taskToStop.id },
                Date.now() + (remainingMs() ?? DEFAULT_MAX_RUN_SECONDS * 1000),
              );
              write(
                `${evalPrefix(label)}${c.dim}Timed out ${String(timeouts)} requests of ${followUp.timeOutTask}${c.reset}\n`,
              );
            }
            lastSentAt = Date.now();
            continue;
          }
          if ("stopChat" in followUp) {
            // A person presses Stop on a command they have watched start, not
            // on one still being written.
            await new Promise((resolve) =>
              setTimeout(resolve, STOP_CHAT_AFTER_MS),
            );
            write(
              `${evalPrefix(label)}${c.dim}Stop: the chat's turn${c.reset}\n`,
            );
            await call(sessionRoute.stop, { id, sessionId }, { context });
            lastSentAt = Date.now();
            continue;
          }
          if ("quitThenContinue" in followUp) {
            write(
              `${evalPrefix(label)}${c.dim}Quit, then Continue${c.reset}\n`,
            );
            await stopAgentsForQuit(workspace);
            await killAllBackgroundProcesses();
            await call(
              sessionRoute.run,
              { id, ifIdle: true, modelURI: uri, sessionId },
              { context },
            );
            lastSentAt = Date.now();
            turn = waitForSessionDone(sessionId, id, {
              timeoutMs: remainingMs(),
            });
            outcome = await turn;
            doneAt = Date.now();
            continue;
          }
          const steering =
            isTimed(followUp) && isWorking(workspace, id, sessionId);
          write(
            `${evalPrefix(label)}${c.dim}Follow-up${steering ? " (mid-turn)" : ""}: ${followUp.prompt.slice(0, 60)}${c.reset}\n`,
          );
          await followUp.before?.();
          const sendingAt = Date.now();
          if (followUp.actions) {
            writeActions(followUp.actions, {
              after: lastSentAt,
              sentAt: sendingAt,
            });
          }
          for (const mark of marks) {
            if (
              mark.sentAt === undefined &&
              mark.after !== undefined &&
              followUp.prompt.includes(mark.after)
            ) {
              mark.sentAt = sendingAt;
            }
          }
          await call(
            messageRoute.create,
            {
              id,
              ...(followUp.layout ? { layout: followUp.layout } : {}),
              modelURI: uri,
              prompt: followUp.prompt,
              sessionId,
              ...(followUp.viewing
                ? {
                    viewing:
                      typeof followUp.viewing === "function"
                        ? followUp.viewing([...chooseInputs.values()])
                        : followUp.viewing,
                  }
                : evalCase.sharedBrowser && evalCase.viewing
                  ? { viewing: viewingNow(evalCase.viewing, sharedChrome) }
                  : {}),
            },
            { context },
          );
          lastSentAt = Date.now();
          toolsAtLastSend = ownToolsDone.size;
          if (!steering) {
            turn = waitForSessionDone(sessionId, id, {
              timeoutMs: remainingMs(),
            });
          }
          if (!isTimed(followUps[position + 1])) {
            outcome = await turn;
            doneAt = Date.now();
          }
        }

        // The children and the wake they trigger are the rest of a chat
        // run. Everything above this line has only watched the conversation.
        // A message sent mid-turn that the turn ended before hearing runs as a
        // turn of its own, so a timed follow-up waits the same way.
        if (
          (evalCase.kind === "chat" ||
            followUps.some(isTimed) ||
            evalCase.outlivesTurn) &&
          !stoppedBy
        ) {
          const settled = await waitForTreeQuiet(workspace, id, {
            timeoutMs: remainingMs() ?? DEFAULT_MAX_RUN_SECONDS * 1000,
            untilBackgroundEnds: evalCase.outlivesTurn,
          });
          if (settled.status === "timeout") {
            stoppedBy = "timeout";
            process.stderr.write(
              `${evalPrefix(label)}${c.red}Tree never settled${c.reset}${c.dim}: a task in this run was still working when time ran out.${c.reset}\n`,
            );
          } else {
            doneAt = Math.max(doneAt, settled.quietSince);
          }
        }

        clearInterval(enforcementTimer);
        clearInterval(memoryTimer);
        clearInterval(askTimer);
        abortController.abort();
        await evalCase.teardown?.({ chatId: id });
        // Every session's agent-browser daemon, as trashing a chat closes them.
        // Nothing else does for a chat's own session, and each one holds a
        // headless Chrome for the daemon's idle timeout after this process has
        // exited, which across a run of many cases exhausts the machine.
        await closeAgentBrowserSessionsForSessions(
          [
            sessionOfChat(id),
            ...(await listChildTasks(id)).map((task) => task.id),
          ].filter((session) => session !== undefined),
        );
        // And whatever else the chat left running, which outlives this process
        // otherwise: what it started in the background, then anything still
        // working in its folders.
        await killChatBackgroundProcesses(id);
        const leftRunning = await stopProcessesIn(caseFolders(id));
        if (leftRunning > 0) {
          write(
            `${evalPrefix(label)}${c.dim}Stopped ${leftRunning} program(s) still running in its folders.${c.reset}\n`,
          );
        }

        if (outcome === "timeout") {
          stoppedBy = "timeout";
          process.stderr.write(
            `${evalPrefix(label)}${c.red}Abandoned${c.reset}${c.dim}: the session never reported itself done.${c.reset}\n`,
          );
        }

        const usage = await getUsageSummary(id, { sessionId });
        // What a forking run actually spent is the conversation plus every
        // task it started; the conversation's own total is a fraction of it, and
        // reporting only that would make forking look free.
        const childSessionIds = await childTasksOf(id, sessionId);
        const childUsages = await Promise.all(
          childSessionIds.map((childId) =>
            getUsageSummary(id, { sessionId: childId }),
          ),
        );
        const treeUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
        for (const one of [usage, ...childUsages]) {
          treeUsage.inputTokens += one.inputTokens;
          treeUsage.outputTokens += one.outputTokens;
          treeUsage.totalTokens += one.totalTokens;
        }
        const markTimes =
          marks.length > 0
            ? Object.fromEntries(
                marks.map((mark) => [
                  mark.name,
                  mark.at === undefined || mark.sentAt === undefined
                    ? null
                    : mark.at - mark.sentAt,
                ]),
              )
            : undefined;
        if (markTimes) {
          const marksDir = path.join(os.homedir(), ".eval-marks");
          fs.mkdirSync(marksDir, { recursive: true });
          fs.writeFileSync(
            path.join(marksDir, `${id}.json`),
            JSON.stringify(markTimes),
          );
        }
        const metrics = {
          ...(await metricsFor(id, sessionId, childSessionIds, {
            doneAt,
            firstTextAt,
            startedAt,
          })),
          ...(markTimes ? { marks: markTimes } : {}),
          ...(evalCase.followUps?.some(
            (followUp) =>
              typeof followUp !== "string" &&
              (followUp.afterCharacters !== undefined ||
                followUp.duringWork !== undefined ||
                followUp.whileSummarizing === true),
          )
            ? { duringWorkMissed }
            : {}),
          cacheReadTokens: [usage, ...childUsages].reduce(
            (sum, one) => sum + one.inputTokenDetails.cacheReadTokens,
            0,
          ),
        };
        const spent = await readChatSpend(id, [sessionId, ...childSessionIds]);
        const cost = runCostOf(spent.messages, {
          billed: spent.billed,
          price,
          priceFor: catalog.searchPriceFor,
        });
        const costUSD = modelCostUSD(cost);
        const costLine = describeCost(cost);

        finishedRuns += 1;
        write(
          `${evalPrefix(label)}${c.green}Done.${c.reset}${c.dim} (${finishedRuns}/${totalRuns} complete, ${formatNumber(treeUsage.totalTokens)} tokens${childSessionIds.length > 0 ? ` across ${childSessionIds.length + 1} tasks` : ""}${costLine === undefined ? "" : `, ${costLine}`})${c.reset}\n`,
        );

        return {
          childSessionIds,
          cost,
          costSource: costSourceOf(cost),
          costUSD,
          label,
          metrics,
          modelLabel,
          modelURI: uri,
          name: evalCase.name,
          overBudget,
          resolvedModelId: catalog.aliasTargets.get(uri.split("?")[0] ?? uri),
          searchCostUSD:
            cost.search.searches > 0 ? cost.search.estimatedUSD : undefined,
          sessionId,
          stoppedBy,
          chatId: id,
          treeUsage,
          trial,
          usage: {
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            totalTokens: usage.totalTokens,
          },
        };
      },
    );

    await appFixtures.close();
    stop();

    return { runs: completed, workspaceRootDir };
  } finally {
    await closeBrowsers();
  }
}

/**
 * The note a follow-up of a shared-browser case carries: the case's own,
 * with each tab's address and title as the shared Chrome has them now, since
 * a task may have taken the page somewhere else since the first message.
 */
function viewingNow(
  viewing: SessionMessageDataPart.ViewContextDataPart,
  chrome: SharedChrome | undefined,
): SessionMessageDataPart.ViewContextDataPart {
  const live = new Map(chrome?.pages().map((page) => [page.id, page]));
  const { page } = viewing;
  const shown = page?.tab === undefined ? undefined : live.get(page.tab);
  return {
    ...viewing,
    ...(shown && { url: shown.url }),
    ...(page && {
      page: {
        ...page,
        ...(shown && { title: shown.title || page.title, url: shown.url }),
        ...(page.tabs && {
          tabs: page.tabs.map((tab) => {
            const now = live.get(tab.id);
            return now
              ? { ...tab, title: now.title || tab.title, url: now.url }
              : tab;
          }),
        }),
      },
    }),
  };
}

/** The label and the results path a run is filed under. */
export function runKey(run: {
  modelLabel: string;
  name: string;
  trial: number;
}): { dir: string; label: string } {
  const suffix = run.trial > 1 ? `-trial-${run.trial}` : "";
  return {
    dir: path.join(run.name, `${run.modelLabel}${suffix}`),
    label: `${run.name}/${run.modelLabel}${suffix}`,
  };
}

/**
 * A run's session, parts included, which is what an assertion reads and what
 * a suite needs to render anything of its own afterwards: the one named, or a
 * chat's own conversation. A task's comes with only its own messages, never
 * the conversation it carries on from. Exported because each standalone
 * runner had otherwise written this same function privately.
 */
export async function sessionsFor(
  chatId: ChatId,
  sessionId?: StoreId.Session,
): Promise<Session.WithMessagesAndParts[]> {
  const ids = sessionId
    ? [sessionId]
    : (await ChatReads.sessions({ chatId })).map((list) =>
        list.map((session) => session.id),
      );
  if (!Array.isArray(ids) && ids.isErr()) {
    return [];
  }
  const sessions: Session.WithMessagesAndParts[] = [];
  for (const id of Array.isArray(ids) ? ids : ids.value) {
    const session = await ChatReads.session({ chatId, sessionId: id });
    const messages = await ChatReads.transcript({
      bytes: true,
      chatId,
      inherited: false,
      sessionId: id,
    });
    if (session.isOk() && messages.isOk()) {
      sessions.push({ ...session.value, messages: messages.value });
    }
  }
  return sessions;
}

/**
 * The tasks a run started: those of its chat when the run is the chat's own
 * conversation, and none for a task case, whose session starts nothing.
 */
export async function childTasksOf(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<StoreId.Session[]> {
  if (!resolveChat(chatId) || sessionOfChat(chatId) !== sessionId) {
    return [];
  }
  return (await listChildTasks(chatId)).map((task) => task.id);
}

/**
 * The tasks a run's chat started, each with its own messages: what a chat
 * case is scored on when the work happened in them.
 */
export async function childSessionsOf(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<ChildTaskSessions[]> {
  if (!resolveChat(chatId) || sessionOfChat(chatId) !== sessionId) {
    return [];
  }
  return Promise.all(
    (await listChildTasks(chatId)).map(async (child) => ({
      sessionId: child.id,
      sessions: await sessionsFor(chatId, child.id),
      title: child.title,
    })),
  );
}

/**
 * The workspace folder results go to when nobody said where, made the way
 * `window.ensure` makes it in the app. A chat reaches it and the home folder
 * without being sent either (folder-reach.ts), so neither rides on a message:
 * sent, they would arrive as folders the user attached, which the app never
 * says.
 *
 * Both derive from `$HOME`, sandboxed away from the developer's real files by
 * `evals/lib/sandbox-home` and one per process: `pnpm eval` starts a process
 * for each run of a suite, so no two runs see each other's output.
 */
function ensureWorkspaceFolder() {
  fs.mkdirSync(outputFolderPath(), { recursive: true });
}

/**
 * A run's own copy of each folder the case attaches, in the run's home, where
 * a person keeps their folders ({@link homeFolderFor}).
 *
 * One case runs against every model at once, and they would otherwise share a
 * single directory: a read-write attachment means each run sees the files the
 * others just wrote, and a model that finds three charts it did not make
 * behaves nothing like one working in the folder the user actually has.
 *
 * A folder marked `inPlace` is attached where it is instead: one `setup`
 * made under the run's home, or one too large to copy for every run. A
 * granted folder is the chat's to write, so a committed fixture is never
 * attached in place.
 *
 * The basename is preserved because it becomes the mount name, which the case's
 * own prompt refers to ("my Reports folder").
 */
function privateFoldersFor(evalCase: EvalCase) {
  return evalCase.folders?.map(({ inPlace, ...folder }) => {
    if (inPlace) {
      return folder;
    }
    const root = homeFolderFor(path.basename(folder.path));
    fs.cpSync(folder.path, root, { recursive: true });
    return { ...folder, path: root };
  });
}

/**
 * This computer's `uv`, linked in a folder with nothing else in it, as the
 * app ships it: the shell looks for programs beside `uv` first, and beside
 * Homebrew's is everything Homebrew installed, ahead of a case's stand-ins.
 *
 * The folder is in the system's temp folder, one for every run, since the
 * sandbox closes other drives and the home folder, where `INSTRUMENT_EVAL_TMPDIR`
 * may point: a `uv` there is refused, and every `pip install` with it.
 */
async function uvInItsOwnFolder(): Promise<string> {
  const { stdout } = await execa({ reject: false })`which uv`;
  const found = stdout.trim();
  if (!found) {
    return "uv";
  }
  const folder = path.join(systemTmpdir(), `${APP_NAME_SLUG}-eval-uv`);
  fs.mkdirSync(folder, { recursive: true });
  const link = path.join(folder, path.basename(found));
  // Swapped in whole, since another run may be starting `uv` by it.
  const fresh = `${folder}-${process.pid}`;
  fs.rmSync(fresh, { force: true });
  fs.symlinkSync(fs.realpathSync(found), fresh);
  fs.renameSync(fresh, link);
  return link;
}

/**
 * Where a copy of a folder named `name` goes in `home`: at its top level, or
 * else in the first of Documents, Desktop and Downloads where the name is
 * free, so a second run in the process or a folder the case planted keeps
 * its own.
 */
export function homeFolderFor(name: string, home = os.homedir()): string {
  const places = ["", "Documents", "Desktop", "Downloads"].map((parent) =>
    path.join(home, parent, name),
  );
  const free = places.find((place) => !fs.existsSync(place));
  if (free === undefined) {
    throw new Error(
      `Every place for a copy of ${name} in ${home} is taken: ${places.join(", ")}`,
    );
  }
  return free;
}

/**
 * Opens a chat filed under `project` the way the window's first send from a
 * project does: the chat's record, then its first message with the project id,
 * which files the chat before that message is written, so its note carries
 * the project's instructions.
 */
async function openChatUnderProject(
  evalCase: EvalCase,
  { instructions, name }: NonNullable<EvalCase["project"]>,
  {
    context,
    folders,
    uri,
  }: {
    context: WorkspaceRPCContext;
    folders: { path: string }[];
    uri: string;
  },
): Promise<{ id: ChatId; sessionId: StoreId.Session }> {
  const project = await createProject({ name });
  await updateProject(project.id, { instructions });
  const newSessionId = StoreId.newSessionId();
  const id = await ensureChat(newSessionId, evalCase.prompt);
  await grantCaseFolders(id, folders);
  await evalCase.history?.({
    chatId: id,
    modelURI: uri,
    services: context.services,
    sessionId: newSessionId,
  });
  const { sessionId } = await call(
    messageRoute.create,
    {
      files: evalCase.files,
      folders: folders.length > 0 ? folders : undefined,
      id,
      ...(evalCase.layout ? { layout: evalCase.layout } : {}),
      modelURI: uri,
      prompt: evalCase.prompt,
      project: project.id,
      viewing: evalCase.viewing,
    },
    { context },
  );
  return { id, sessionId };
}

/**
 * What a shell says when it turns a call down: the product's own refusals
 * ("refuses", "refused") and a command line it could not parse.
 */
const REFUSED =
  /\brefus(?:es|ed|ing)\b|unknown (?:flag|option|command|subcommand|argument)|unrecognized (?:option|argument|command)|invalid (?:flag|option)/i;

/** See `RunMetrics`. */
async function metricsFor(
  chatId: ChatId,
  sessionId: StoreId.Session,
  childSessionIds: StoreId.Session[],
  {
    doneAt,
    firstTextAt,
    startedAt,
  }: { doneAt: number; firstTextAt?: number; startedAt: number },
): Promise<Omit<RunMetrics, "cacheReadTokens">> {
  let visibleChars = 0;
  const taskCommands = { new: 0 };
  const turns: NonNullable<RunMetrics["turns"]> = [];
  const turnShapes: TurnShape[] = [];
  for (const session of await sessionsFor(chatId, sessionId)) {
    turns.push(...turnsOf(session.messages));
    turnShapes.push(...turnShapesOf(session.messages));
    for (const message of session.messages) {
      if (message.role !== "assistant") {
        continue;
      }
      for (const part of message.parts) {
        if (part.type === "text") {
          visibleChars += part.text.trim().length;
        }
        if (part.type === "tool-bash" && part.input?.command) {
          const command: string = part.input.command;
          taskCommands.new += [
            ...command.matchAll(/(?:^|[\n;&|])\s*instrument task new\b/g),
          ].length;
        }
      }
    }
  }
  let toolCalls = 0;
  const refusals = { all: 0, task: 0 };
  for (const one of [sessionId, ...childSessionIds]) {
    for (const session of await sessionsFor(chatId, one)) {
      for (const message of session.messages) {
        toolCalls += message.parts.filter((part) => isToolPart(part)).length;
        for (const part of message.parts) {
          if (part.type !== "tool-bash") {
            continue;
          }
          const said =
            part.state === "output-available"
              ? part.output.output
              : part.state === "output-error"
                ? part.errorText
                : "";
          if (REFUSED.test(said)) {
            refusals.all += 1;
            if (
              /(?:^|[\n;&|(])\s*instrument\s+task\s+[a-z]/.test(
                part.input?.command ?? "",
              )
            ) {
              refusals.task += 1;
            }
          }
        }
      }
    }
  }
  return {
    doneMs: doneAt - startedAt,
    firstTextMs:
      firstTextAt === undefined ? undefined : firstTextAt - startedAt,
    refusals,
    taskCommands,
    tasksCreated: childSessionIds.length,
    toolCalls,
    turns,
    turnShapes,
    visibleChars,
  };
}

/** See `TurnShape`. */
function turnShapesOf(
  messages: Session.WithMessagesAndParts["messages"],
): TurnShape[] {
  const shapes: TurnShape[] = [];
  messages.forEach((message, index) => {
    if (message.role !== "user" || !isTypedByUser(message)) {
      return;
    }
    const next = messages.findIndex(
      (later, at) => at > index && later.role === "user",
    );
    const replies = messages
      .slice(index + 1, next === -1 ? undefined : next)
      .filter((reply) => reply.role === "assistant");
    const parts = replies.flatMap((reply) => reply.parts);
    const texts = parts.filter(
      (part) => part.type === "text" && part.text.trim() !== "",
    );
    const firstText = parts.findIndex(
      (part) => part.type === "text" && part.text.trim() !== "",
    );
    const firstTool = parts.findIndex((part) => isToolPart(part));
    const first = parts[firstText];
    shapes.push({
      ...(first?.type === "text" ? { firstText: first.text.trim() } : {}),
      steps: replies.map((reply) => ({
        cacheReadTokens:
          reply.metadata.usage?.inputTokenDetails.cacheReadTokens ?? 0,
        inputTokens: reply.metadata.usage?.inputTokens ?? 0,
        outputTokens: reply.metadata.usage?.outputTokens ?? 0,
        text: reply.parts.some(
          (part) => part.type === "text" && part.text.trim() !== "",
        ),
        toolCalls: reply.parts.filter((part) => isToolPart(part)).length,
      })),
      ...(firstTool === -1
        ? {}
        : { textBeforeTool: firstText !== -1 && firstText < firstTool }),
      textParts: texts.length,
      texts: texts.flatMap((part) =>
        part.type === "text" ? [part.text.trim()] : [],
      ),
      toolCalls: parts.filter((part) => isToolPart(part)).length,
    });
  });
  return shapes;
}

/**
 * Each message the user typed and the replies that answered it: the
 * assistant messages after it up to the next message of the user's or of the
 * harness (a wake), timed to the last of them finishing. See `RunMetrics`.
 */
function turnsOf(
  messages: Session.WithMessagesAndParts["messages"],
): NonNullable<RunMetrics["turns"]> {
  const turns: NonNullable<RunMetrics["turns"]> = [];
  messages.forEach((message, index) => {
    if (message.role !== "user" || !isTypedByUser(message)) {
      return;
    }
    const next = messages.findIndex(
      (later, at) => at > index && later.role === "user",
    );
    const replies = messages
      .slice(index + 1, next === -1 ? undefined : next)
      .filter((reply) => reply.role === "assistant");
    const last = replies.at(-1);
    const endedAt = last
      ? (last.metadata.finishedAt ?? last.metadata.createdAt).getTime()
      : message.metadata.createdAt.getTime();
    turns.push({
      chars: replies.reduce(
        (sum, reply) =>
          sum +
          reply.parts.reduce(
            (chars, part) =>
              chars + (part.type === "text" ? part.text.trim().length : 0),
            0,
          ),
        0,
      ),
      ms: endedAt - message.metadata.createdAt.getTime(),
      tokens: replies.reduce(
        (sum, reply) => sum + (reply.metadata.usage?.totalTokens ?? 0),
        0,
      ),
    });
  });
  return turns;
}

function sanitizeCanonicalId(canonicalId: string): string {
  return canonicalId.replaceAll(/[^a-z0-9-]/gi, "-");
}

/**
 * Stops each task the conversation started and wakes it as though the task
 * had finished: see `EvalCase.finishesAs`. The stop is one the conversation
 * expects, so it wakes nothing of its own.
 */
async function standInForTasks(
  chatId: ChatId,
  { leavesOpen = [], needs, said }: NonNullable<EvalCase["finishesAs"]>,
  {
    services,
    standInWindow,
  }: {
    services: WorkspaceServices;
    standInWindow: ReturnType<typeof createStandInWindow>;
  },
) {
  const resolved = resolveChat(chatId);
  for (const child of resolved ? await listChildTasks(resolved) : []) {
    services.workspace.stopSessions({
      id: chatId,
      notice: { by: "agent", wakesChat: false },
      sessionId: child.id,
    });
    while (isWorking(services.workspace, chatId, child.id)) {
      await new Promise((resolve) => setTimeout(resolve, TREE_POLL_MS));
    }
    for (const tab of leavesOpen) {
      standInWindow.openPage(tab);
    }
    wakeChatWithTaskEvent(
      child.chatId,
      {
        status: "done",
        summary: said,
        ...(needs !== undefined && needs.length > 0 ? { needs } : {}),
        ...(leavesOpen.length > 0
          ? {
              tabs: leavesOpen.map(({ at, id, theirs }) => ({
                id,
                ...(theirs && { theirs }),
                url: at,
              })),
            }
          : {}),
        handle: child.handle,
        sessionId: child.id,
        title: child.title,
      },
      services,
    );
  }
}

/**
 * The chat's task by its handle, once the chat has started it; none when
 * `turn`, the chat's turn that would start it, ends first.
 */
async function taskOnceStarted(
  chatId: ChatId,
  handle: string,
  turn: Promise<unknown>,
): Promise<ChatTask | undefined> {
  let turnOver = false;
  void turn.then(() => {
    turnOver = true;
  });
  for (;;) {
    const task = (await listChildTasks(chatId)).find(
      (child) => child.handle === handle,
    );
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set when the turn settles while the list was awaited
    if (task || turnOver) {
      return task;
    }
    await Promise.race([
      turn,
      new Promise((resolve) => setTimeout(resolve, TREE_POLL_MS)),
    ]);
  }
}

/**
 * Resolves once the assistant message `messageId` has finished, stopped or
 * failed, or after `STEP_END_WAIT_MS` regardless.
 */
async function stepEnded(
  chatId: ChatId,
  {
    messageId,
    sessionId,
  }: { messageId: StoreId.Message; sessionId: StoreId.Session },
): Promise<void> {
  const deadline = Date.now() + STEP_END_WAIT_MS;
  while (Date.now() < deadline) {
    const read = await ChatReads.transcript({
      chatId,
      only: new Set([messageId]),
      sessionId,
    });
    const message = read.isOk() ? read.value[0] : undefined;
    if (message?.role !== "assistant" || message.metadata.finishedAt) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, STEP_END_POLL_MS));
  }
}

async function waitForSessionDone(
  sessionId: StoreId.Session,
  id: string,
  { timeoutMs }: { timeoutMs?: number } = {},
): Promise<"done" | "timeout"> {
  return new Promise((resolve) => {
    const abortController = new AbortController();
    const unsubscribe = publisher.subscribe("session.done", {
      signal: abortController.signal,
    });

    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            abortController.abort();
            resolve("timeout");
          }, timeoutMs);

    void (async () => {
      try {
        for await (const event of unsubscribe) {
          if (event.sessionId === sessionId && event.id === id) {
            clearTimeout(timer);
            abortController.abort();
            resolve("done");
            return;
          }
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          throw error;
        }
      }
    })();
  });
}

/**
 * Waits until no session of this run's chat, its own or a task's, has been
 * working for a continuous stretch, so a lull between a child finishing and
 * its wake reaching the chat is not mistaken for the end.
 *
 * Scoped to the chat rather than the workspace because one workspace holds
 * every concurrent run of a suite, and waiting on all of them would make each
 * run as long as the slowest.
 */
async function waitForTreeQuiet(
  workspace: Workspace,
  rootChatId: ChatId,
  {
    timeoutMs,
    untilBackgroundEnds = false,
  }: {
    timeoutMs: number;
    /** Count a background process still running as work under way. */
    untilBackgroundEnds?: boolean;
  },
): Promise<{ quietSince: number; status: "quiet" } | { status: "timeout" }> {
  const deadline = Date.now() + timeoutMs;
  let quietSince: number | undefined;
  while (Date.now() < deadline) {
    const working =
      isWorking(workspace, rootChatId) ||
      // A wake that has written its note and is still finding the chat's
      // model has a turn to start yet.
      hasWakeOnItsWay(rootChatId) ||
      (untilBackgroundEnds &&
        listChatBackgroundProcesses(rootChatId).some(
          (process) => process.status === "running",
        ));
    if (working) {
      quietSince = undefined;
    } else {
      quietSince ??= Date.now();
      if (Date.now() - quietSince >= TREE_QUIET_MS) {
        return { quietSince, status: "quiet" };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, TREE_POLL_MS));
  }
  return { status: "timeout" };
}
