import { APP_NAME } from "@instrument-org/shared";
import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { getPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import {
  knownSignedInPeople,
  signedInPeople,
  subscriptionAddress,
} from "@/electron-main/lib/get-signed-in-user";
import { hasToken } from "@/electron-main/platform-api/utils";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway/electron";
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getProblemsStore } from "@/electron-main/stores/machine/problems";
import { lastKnownSystemProxyFor } from "@/electron-main/lib/system-proxy";
import {
  FEEDBACK_ACTIONS_MS,
  FEEDBACK_TOO_LARGE,
  type FeedbackDescription,
  type FeedbackItem,
  type FeedbackTag,
  MAX_REPORT_BYTES,
  MAX_REPORT_DETAILS,
  MAX_REPORT_EVENTS,
  MAX_REPORT_FILES,
  MAX_REPORT_TITLE,
  type OnScreen,
  type PendingProblem,
  type ReportInput,
} from "@/shared/problem-reports";
import {
  checkFeedbackImages,
  type FeedbackImageType,
} from "@/shared/feedback-images";
import { osConventionsFor } from "@/shared/os-conventions";
import { app, net } from "electron";
import {
  type ExceptionEvent,
  formatExceptionEvent,
} from "@instrument-org/shared/exceptions";
import { type Action } from "@instrument-org/workspace/actions";
import { connectedAccountsIn } from "@instrument-org/workspace/apps";
import { memoryTextsIn } from "@instrument-org/workspace/files";
import { type ChatId } from "@instrument-org/workspace/schemas";
import { type HostClient } from "@instrument-org/workspace/workspace-host-protocol";
import ms from "ms";
import { sleep } from "radashi";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { createScopedLogger, getMainLogFilePath } from "./electron-logger";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { mainDevicesFolder } from "./main-place";
import {
  hostClientNow,
  isWorkspaceNotStarted,
  startedHost,
} from "./workspace-host-client";
import { workspaceCloudService } from "./workspace-cloud";
import { listExceptionEvents } from "./exception-store";
import { describeGpuDrawing, gpuFallbackAt } from "./gpu-drawing";
import { describeFreeze, type Freeze } from "./main-thread-freezes";
import {
  type CrashDump,
  crashSignature,
  describeDump,
  endingDump,
  isOtherLaunch,
} from "./minidump";
import { type PastLaunch } from "./startup-history";
import {
  STARTUP_REPORT_TITLE,
  startupFingerprint,
  startupLogText,
} from "./startup-log-report";
import {
  createReportRedactor,
  type ReportKnownValues,
  type ReportRedactor,
} from "./report-redaction";
import {
  describeInWorker,
  FEEDBACK_LOG_PATH,
  jsonBytes,
  redactEvent,
} from "./feedback-report";
import createFeedbackWorker from "./feedback-description-worker?nodeWorker";

const log = createScopedLogger("ProblemReports");

/** How many of the log's last lines a report carries. */
const LOG_TAIL_LINES = 30;

/** How much of the log's end is read to find those lines. */
const LOG_TAIL_BYTES = 16 * 1024;

/**
 * How long a report waits on what one of its parts asks the workspace, or
 * reads from its folder, before it goes without that part.
 */
const REPORT_PART_MS = ms("5 seconds");

/**
 * Asks the workspace for a part of a report. Nothing where no run answers,
 * as before setup places a workspace or while chats are stopped, and where
 * the one asked is up and has not answered within `REPORT_PART_MS`. A run
 * still starting is waited for first, which the supervisor bounds, unless
 * `atOnce`.
 */
async function askForReport<T>(
  ask: (host: HostClient, signal: AbortSignal) => Promise<T>,
  { atOnce = false }: { atOnce?: boolean } = {},
): Promise<T | undefined> {
  let signal: AbortSignal | undefined;
  try {
    const client = atOnce ? hostClientNow() : (await startedHost()).client;
    signal = AbortSignal.timeout(REPORT_PART_MS);
    return await ask(client, signal);
  } catch (error) {
    if (isWorkspaceNotStarted(error) || signal?.aborted) {
      return undefined;
    }
    throw error;
  }
}

/** A problem as it is met, before it is counted among the ones waiting. */
type NewProblem = Omit<PendingProblem, "count" | "firstAt">;

/** The problems still waiting on the person: from earlier sessions, windows that crashed, and errors they could not have seen. */
export function listPendingProblems(): PendingProblem[] {
  return getProblemsStore().get("pending");
}

/**
 * The waiting problems as Help offers them and a report sends them,
 * redacted again with everyone signed in now. A problem is recorded at
 * launch, before the Instrument account has been asked who it is, so what
 * was taken out then may have missed an account; what the dialog shows is
 * what this answers, and so is what it sends. A slowdown this run is still in
 * is left out until the app has restarted, which is what its notice asks for.
 */
export async function pendingProblemsAsShown(): Promise<PendingProblem[]> {
  const pending = listPendingProblems();
  const shown = pending.filter(
    (problem) => !(problem.slowOnly && gpuFallbackAt()),
  );
  if (shown.length === 0) {
    return shown;
  }
  const known = await reportAccounts();
  return await Promise.all(
    shown.map((problem) => redactProblem(problem, known)),
  );
}

/**
 * An error report's title as it is sent. It is the error's own message,
 * which can name the home folder, an email, a key or an address with its
 * query, and Show details never shows it, so it is redacted as the log is.
 */
export async function reportTitleAsSent(title: string): Promise<string> {
  return titleAsSent(await reportRedactor(await reportAccounts()), title);
}

/**
 * Feedback's write-ups as they are sent. One can carry an error in a
 * provider's own words, or what the agent wrote of the person's files, so
 * each is redacted as the log is; the dialog shows what this answers.
 */
export async function writeupsAsSent(
  writeups: readonly { text: string; title: string }[],
): Promise<{ text: string; title: string }[]> {
  const redactor = await reportRedactor(await reportAccounts());
  return writeups.map(({ text, title }) => ({
    text: redactor.log(text),
    title: titleAsSent(redactor, title),
  }));
}

/** Cut once it is redacted, since what is left of a key cut short is no longer known as one. */
function titleAsSent(
  redactor: Awaited<ReturnType<typeof reportRedactor>>,
  title: string,
) {
  return redactor.log(title).slice(0, MAX_REPORT_TITLE);
}

/**
 * What feedback was given, with its write-ups redacted, and its title where
 * the person wrote no note, since it is then a write-up's. Their own note,
 * and the title taken from it, go as typed.
 */
export async function feedbackAsSent<
  T extends { items: readonly FeedbackItem[]; note?: string; title: string },
>(feedback: T): Promise<T & { items: FeedbackItem[] }> {
  const redactor = await reportRedactor(await reportAccounts());
  return {
    ...feedback,
    items: feedback.items.map((item) =>
      item.kind === "writeup"
        ? {
            ...item,
            files: item.files.map((file) => ({
              ...file,
              content: redactor.log(file.content),
            })),
          }
        : item,
    ),
    title: feedback.note
      ? feedback.title
      : titleAsSent(redactor, feedback.title),
  };
}

/**
 * Everyone signed in and the accounts the workspace's apps are signed in
 * as, which every report takes out. `unknownAccount` while the Instrument
 * account has not said who it is.
 */
export async function reportAccounts(): Promise<
  Pick<ReportKnownValues, "accounts" | "people"> & { unknownAccount: boolean }
> {
  const [{ people, unknownAccount }, apps] = await Promise.all([
    signedInPeople(),
    appAccounts(),
  ]);
  return {
    accounts: apps.names,
    people: [...people, ...apps.people],
    unknownAccount,
  };
}

async function redactProblem<T extends NewProblem>(
  problem: T,
  { accounts, people }: Pick<ReportKnownValues, "accounts" | "people">,
): Promise<T> {
  const redactor = await reportRedactor({ accounts, people });
  return {
    ...problem,
    details: redactor.log(problem.details),
    title: redactor.log(problem.title),
    ...(problem.events && {
      events: problem.events.map((event) => redactEvent(redactor, event)),
    }),
  };
}

function writePendingProblems(problems: PendingProblem[]) {
  getProblemsStore().set("pending", problems);
}

/** Takes a problem off the list, sent or dismissed. */
export function clearPendingProblem(fingerprint: string) {
  writePendingProblems(
    listPendingProblems().filter((p) => p.fingerprint !== fingerprint),
  );
}

/** Takes out the problems that said something was not working, once it works again. */
export function clearProblemsUntil(
  works: NonNullable<NonNullable<PendingProblem["shown"]>["until"]>,
) {
  const problems = listPendingProblems();
  const left = problems.filter((p) => p.shown?.until !== works);
  if (left.length < problems.length) {
    writePendingProblems(left);
  }
}

/**
 * Adds a problem to the list, or counts it again when one with the same
 * fingerprint is already waiting, so a crash on every launch stays one item.
 */
export function addPendingProblem(problem: NewProblem) {
  const problems = listPendingProblems();
  const same = problems.find((p) => p.fingerprint === problem.fingerprint);
  writePendingProblems(
    same
      ? problems.map((p) =>
          p === same
            ? { ...problem, count: same.count + 1, firstAt: same.firstAt }
            : p,
        )
      : [...problems, { ...problem, count: 1, firstAt: problem.lastAt }],
  );
}

/**
 * How the last session ended, as the crash diagnostics found it at this
 * start: whether it never exited, the uncaught throw it wrote down, the
 * native crash dumps written since, and the freeze its main thread was in
 * when it ended.
 */
export type EndedSession = {
  crashRecord: ExceptionEvent | undefined;
  dumps: CrashDump[];
  endedAt: number;
  freeze: Freeze | undefined;
  previousPid: number | undefined;
  previousVersion: string | undefined;
  unclean: boolean;
};

/**
 * Turns how the last session ended into a problem for Help, or nothing.
 *
 * Only a session that never exited counts. A throw or a crash dump from a
 * session that went on to quit normally was survived, and the person saw
 * whatever came of it then, so it stays in the log alone. A session that
 * never exited while its main thread was frozen stopped responding, and is
 * its own problem whatever else it left: the freeze is what ended it. Past
 * that, a session that never exited with a throw or a dump on record
 * crashed; with neither, it most likely stopped responding and was
 * force-quit, which is a hang. A dump from a later launch that crashed while
 * starting is not the session's, and is only named in its details. A native
 * crash groups by the process, exception and module its dump names, so
 * unrelated crashes stay apart. In development, stopping the dev server or
 * reloading main ends every session that way, so a hang with no freeze on
 * record is only recorded for a packaged build.
 *
 * It waits for no host to start, since what the last session left has been
 * read and cleared by then: a launch that ends first would lose it.
 */
export async function recordEndedSession(session: EndedSession) {
  if (!session.unclean) {
    return;
  }
  const { freeze, previousPid } = session;
  const dumps = session.dumps.filter(
    (dump) => !isOtherLaunch(dump, previousPid),
  );
  const otherLaunches = session.dumps.filter((dump) =>
    isOtherLaunch(dump, previousPid),
  );
  const ending = endingDump(dumps, previousPid);
  const crashed = session.crashRecord !== undefined || dumps.length > 0;
  if (!freeze && !crashed && !app.isPackaged) {
    return;
  }
  const thrown = session.crashRecord?.exceptions.at(-1);
  const problem = freeze
    ? {
        fingerprint: fingerprintOf("main-thread-freeze", "hang"),
        kind: "hang" as const,
        title: "Instrument stopped responding",
      }
    : crashed
      ? {
          fingerprint: session.crashRecord
            ? `crash:${session.crashRecord.fingerprint}`
            : fingerprintOf(crashSignature(ending, previousPid), "crash"),
          kind: "crash" as const,
          title: thrown
            ? `${thrown.type}: ${thrown.value}`.slice(0, 300)
            : "Instrument quit unexpectedly",
        }
      : {
          fingerprint: fingerprintOf("unclean-exit", "hang"),
          kind: "hang" as const,
          title: "Instrument didn't close properly",
        };
  const { details, events } = await describeProblem({
    atOnce: true,
    ended: freeze
      ? `stopped responding, its main thread frozen for ${describeFreeze(freeze)}`
      : crashed
        ? session.crashRecord
          ? "crashed after an uncaught error"
          : `crashed (${ending ? `${describeDump(ending, previousPid)}; ` : ""}${dumps.length} crash dump${dumps.length === 1 ? "" : "s"} kept on ${osConventionsFor(process.platform).thisComputer})`
        : "ended without closing, with no crash on record",
    found: [
      ...(freeze
        ? [`frozenSince: ${new Date(freeze.startedAt).toISOString()}`]
        : []),
      ...otherLaunches.map(
        (dump) =>
          `laterLaunchCrashed: ${new Date(dump.at).toISOString()} (${describeDump(dump, previousPid)})`,
      ),
    ],
    // A throw the session survived before it froze did not end it.
    lead: freeze ? undefined : session.crashRecord,
    surface: problem.kind,
    version: session.previousVersion,
  });
  addPendingProblem({
    ...problem,
    details,
    events,
    lastAt: session.endedAt,
    title: (await reportRedactor({}, { atOnce: true })).text(problem.title),
    version: session.previousVersion,
  });
}

/** The window crashes this launch already put in Help, by fingerprint. */
const windowCrashesRecorded = new Set<string>();

/**
 * Puts an app window whose renderer crashed while the app kept running in
 * Help, as a crash grouped by its event's fingerprint (the reason and what
 * the crash's dump names). The window is reloaded without a word
 * (`renderer-loss.ts`), so unlike a crash a session survived before it
 * quit, the person may never have seen it. Once a launch for each
 * fingerprint, so a window that crashes over and over is one item counted
 * once. It waits in Help, and is sent on its own only by the launch-time
 * send when the person turned on sending error reports automatically.
 */
export async function recordWindowCrash({
  dump,
  event,
  reason,
}: {
  dump: CrashDump | undefined;
  event: ExceptionEvent;
  reason: string;
}) {
  const fingerprint = `crash:${event.fingerprint}`;
  if (windowCrashesRecorded.has(fingerprint)) {
    return;
  }
  windowCrashesRecorded.add(fingerprint);
  const crashed = `${reason}${dump ? `, ${describeDump(dump, process.pid)}` : ""}`;
  const { details, events } = await describeProblem({
    atOnce: true,
    found: [`windowCrashed: ${crashed}`],
    lead: event,
    surface: "crash",
  });
  addPendingProblem({
    details,
    events,
    fingerprint,
    kind: "crash",
    lastAt: event.lastAt,
    title: (await reportRedactor({}, { atOnce: true })).text(
      `A window crashed (${crashed})`,
    ),
    version: app.getVersion(),
    windowOnly: true,
  });
}

const hostCrashesRecorded = new Set<string>();

/**
 * Puts an end of the workspace's host process that was its own fault in
 * Help: a crash, running out of memory, or the heartbeat's kill of a host
 * that stopped answering. It carries the last lines the host wrote to
 * stderr, where V8 says what it ran out of. Once a cause a launch, since
 * the host is started again and may end the same way; Help counts the
 * launches.
 */
export async function recordHostCrash({
  exitCode,
  lines,
  reason,
  run,
}: {
  exitCode: number | null;
  lines: readonly string[];
  reason: string;
  run: number;
}) {
  const fingerprint = `crash:workspace-host:${reason}`;
  if (hostCrashesRecorded.has(fingerprint)) {
    return;
  }
  hostCrashesRecorded.add(fingerprint);
  const ended = `${reason}${exitCode === null ? "" : `, code ${exitCode}`}`;
  const { details, events } = await describeProblem({
    atOnce: true,
    found: [
      `workspaceProcessEnded: ${ended}, run ${run}`,
      ...(lines.length > 0
        ? [`Last workspace process lines:\n${lines.join("\n")}`]
        : []),
    ],
    surface: "crash",
  });
  addPendingProblem({
    details,
    events,
    fingerprint,
    hostOnly: true,
    kind: "crash",
    lastAt: Date.now(),
    title:
      reason === "unresponsive" || reason === "waited-too-long"
        ? `${APP_NAME} stopped responding`
        : `${APP_NAME} ran into a problem (${ended})`,
    version: app.getVersion(),
  });
}

/**
 * Puts a run that fell back to drawing in software in Help, as a crash the
 * app ran on after, and has the notice that asks for a restart shown. Help
 * offers the report once the app has started again
 * (`pendingProblemsAsShown`), so it never competes with the restart.
 */
export async function recordSlowdown(event: ExceptionEvent) {
  const { details, events } = await describeProblem({
    atOnce: true,
    lead: event,
    surface: "crash",
  });
  addPendingProblem({
    details,
    events,
    fingerprint: `crash:${event.fingerprint}`,
    kind: "crash",
    lastAt: event.lastAt,
    slowOnly: true,
    title: "Instrument was running slowly",
    version: app.getVersion(),
  });
  publisher.publish("notices.updated", null);
}

/**
 * Keep the launch before this one for Help to offer, when it stopped before
 * the app opened. Its details are its steps alone, as the recovery window
 * sends them, since the rest of a report is about this launch.
 */
export function recordFailedStart(launch: PastLaunch) {
  addPendingProblem({
    details: startupLogText([launch]),
    events: [],
    fingerprint: startupFingerprint(launch),
    kind: "crash",
    lastAt: Date.parse(launch.lines.at(-1)?.at ?? launch.startedAt),
    title: STARTUP_REPORT_TITLE,
    version: launch.version,
    whileStarting: true,
  });
}

/**
 * Sends what is waiting when the person chose to have error reports sent
 * automatically. Called once the app is ready, since sending needs the
 * network and the account, and again when the person turns sending on.
 */
export async function sendPendingAutomatically() {
  for (const problem of listPendingProblems()) {
    if (problem.sent || !(await sendAutomatically(problem))) {
      continue;
    }
    if (problem.shown?.evenIfSent) {
      writePendingProblems(
        listPendingProblems().map((p) =>
          p.fingerprint === problem.fingerprint ? { ...p, sent: true } : p,
        ),
      );
    } else {
      clearPendingProblem(problem.fingerprint);
    }
  }
}

/**
 * Sends a problem without asking, only where the person chose to have error
 * reports sent automatically. Answers whether it went.
 */
export async function sendAutomatically(problem: NewProblem): Promise<boolean> {
  if (!getMachinePreferences().get("sendErrorReportsAutomatically")) {
    return false;
  }
  const { accounts, people, unknownAccount } = await reportAccounts();
  if (unknownAccount) {
    // Sent now, the report could still name the account; it waits in
    // Help, where it is redacted again once the account is known.
    log.info("Holding a report back until the account is known");
    return false;
  }
  const redacted = await redactProblem(problem, { accounts, people });
  try {
    await sendReport(
      {
        automatic: true,
        details: redacted.details,
        events: redacted.events,
        fingerprint: redacted.fingerprint,
        kind: redacted.kind,
        surface: redacted.kind,
        title: redacted.title,
      },
      [],
      redacted.version,
    );
    return true;
  } catch (error) {
    log.warn(
      new Error("Could not send a report automatically", { cause: error }),
    );
    return false;
  }
}

/**
 * What a report carries, which is also exactly what Show details shows: the
 * details text (versions, where it came from, the recent exceptions in
 * readable form, and the last lines of the log) and those exceptions' events
 * whole. `lead` is the exception the report is about, first; the others are
 * the recorded problems seen most recently. The oldest are left out until
 * the details fit their cap and the whole report fits the service's. The
 * home folder reads `~`, and the person's name, email and login and any
 * secret are taken out of the details and the events. Which account sent it is the reports service's to
 * know, from the token the request carries.
 */
export async function describeProblem({
  accounts,
  atOnce,
  ended,
  found = [],
  lead,
  people,
  surface,
  version = app.getVersion(),
}: {
  /** The accounts the workspace's apps are signed in as, when the caller has asked. */
  accounts?: ReportKnownValues["accounts"];
  /**
   * For a problem put among the waiting ones, which waits for no run of the
   * host: it is redacted again when it is shown and when it is sent.
   */
  atOnce?: boolean;
  ended?: string;
  /** What the app found about the condition a report is about. */
  found?: string[];
  lead?: ExceptionEvent;
  /** Everyone signed in, when the caller has asked; otherwise those known now. */
  people?: ReportKnownValues["people"];
  surface: string;
  version?: string;
}): Promise<{ details: string; events: ExceptionEvent[] }> {
  const others = listExceptionEvents()
    .filter((event) => event.fingerprint !== lead?.fingerprint)
    .toSorted((a, b) => b.lastAt - a.lastAt);
  const drawing = describeGpuDrawing();
  const head = [
    `appVersion: ${version}`,
    `platform: ${process.platform} ${process.getSystemVersion()} ${process.arch}`,
    `surface: ${surface}`,
    `proxy: ${appServerProxy()}`,
    ...workspaceCloudLine(),
    // Where this launch draws, which says nothing of one that ended before it.
    ...(ended || !drawing ? [] : [`drawing: ${drawing}`]),
    ...(ended ? [`ended: ${ended}`] : []),
    ...found,
  ].join("\n");
  const tail = readLogLines(LOG_TAIL_BYTES).slice(-LOG_TAIL_LINES);
  const redactor = await reportRedactor({ accounts, people }, { atOnce });
  const logLines =
    tail.length > 0
      ? ["Last log lines:", redactor.log(tail.join("\n"))].join("\n")
      : undefined;
  const compose = (events: readonly ExceptionEvent[]) =>
    redactor.log(
      [
        head,
        ...events.map((event, index) =>
          [
            index === 0 && lead ? "The error:" : "Another recent error:",
            formatExceptionEvent(event, {
              breadcrumbs: index === 0 ? undefined : 0,
            }),
          ].join("\n"),
        ),
        ...(logLines ? [logLines] : []),
      ].join("\n\n"),
    );

  const events = [...(lead ? [lead] : []), ...others].slice(
    0,
    MAX_REPORT_EVENTS,
  );
  let details = compose(events);
  while (
    events.length > 0 &&
    (details.length > MAX_REPORT_DETAILS ||
      reportBytes(details, events) > REPORT_BUDGET_BYTES)
  ) {
    events.pop();
    details = compose(events);
  }
  return {
    details: details.slice(0, MAX_REPORT_DETAILS),
    events: events.map((event) => redactEvent(redactor, event)),
  };
}

/**
 * What a report takes out: the accounts signed in (those known without
 * waiting, unless the caller asked), the home folder and the login, every
 * chat's id, the workspace's memories, and whatever the caller adds.
 */
async function reportKnownValues(
  {
    people = knownSignedInPeople(),
    ...extra
  }: Pick<ReportKnownValues, "accounts" | "people">,
  waits: { atOnce?: boolean } = {},
): Promise<Omit<ReportKnownValues, "chatId">> {
  let login: string | undefined;
  try {
    login = os.userInfo().username;
  } catch {
    // No user record for this process's uid, as in some containers.
  }
  const [chats, memories] = await Promise.all([
    askForReport(async ({ internal }, signal) => {
      const [listed, deleted] = await Promise.all([
        internal.activity.chatIds(undefined, { signal }),
        internal.activity.deletedChats(undefined, { signal }),
      ]);
      return [...listed, ...deleted];
    }, waits).catch(() => undefined),
    workspaceMemories(),
  ]);
  return {
    ...extra,
    ...(chats ? { chatIds: chats } : { chatIdsUnread: true }),
    computers: [os.hostname(), ...workspaceComputerNames()],
    home: os.homedir(),
    login,
    memories,
    people,
  };
}

async function reportRedactor(
  values: Pick<ReportKnownValues, "accounts" | "people">,
  waits: { atOnce?: boolean } = {},
): Promise<ReportRedactor> {
  return createReportRedactor(await reportKnownValues(values, waits));
}

/**
 * How the app last reached its server: `direct`, or the proxy the system
 * names for it as scheme, host and port, any name and password left out.
 */
function appServerProxy(): string {
  const proxy = lastKnownSystemProxyFor(platformApiBaseUrl());
  if (proxy === undefined) {
    return "direct";
  }
  try {
    const url = new URL(proxy);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "a proxy";
  }
}

/** The report's line naming the cloud service that syncs the workspace's folder; none before a workspace is open. */
function workspaceCloudLine(): string[] {
  const { workspace } = workspaceCloudField();
  return workspace === undefined
    ? []
    : [`workspaceSyncedBy: ${workspace.syncedBy}`];
}

/** The cloud service that syncs the workspace's folder, for feedback's about file; none before a workspace is open. */
function workspaceCloudField(): { workspace?: { syncedBy: string } } {
  try {
    return { workspace: { syncedBy: workspaceCloudService() ?? "none" } };
  } catch {
    // No workspace open yet, as on a report from setup.
    return {};
  }
}

/**
 * The names the workspace's devices give their computers (`device.json`),
 * which a chat's context states; none before a workspace is open.
 */
function workspaceComputerNames(): string[] {
  try {
    // The local copy, on this computer's disk.
    const { devicesDir } = mainDevicesFolder();
    return fs.readdirSync(devicesDir).flatMap((device) => {
      try {
        const file: unknown = JSON.parse(
          fs.readFileSync(path.join(devicesDir, device, "device.json"), "utf8"),
        );
        const { success, data } = z
          .object({ name: z.string().min(1) })
          .safeParse(file);
        return success ? [data.name] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

// Room left in the service's cap for the note, the title, and the rest.
const REPORT_BUDGET_BYTES = MAX_REPORT_BYTES - 64 * 1024;

function reportBytes(details: string, events: readonly ExceptionEvent[]) {
  return Buffer.byteLength(JSON.stringify({ details, events }));
}

/** The log's last `bytes`, as the whole lines in them. */
function readLogLines(bytes: number): string[] {
  try {
    const file = getMainLogFilePath();
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - bytes);
    const handle = fs.openSync(file, "r");
    try {
      const buffer = Buffer.alloc(size - start);
      fs.readSync(handle, buffer, 0, buffer.length, start);
      const lines = buffer.toString("utf8").split("\n").filter(Boolean);
      // The first line read may start mid-line, unless the read began at the top.
      return start > 0 ? lines.slice(1) : lines;
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    // No log in development, or none written yet.
    return [];
  }
}

export function fingerprintOf(signature: string, kind: string) {
  return `${kind}:${createHash("sha256").update(signature).digest("hex").slice(0, 16)}`;
}

/**
 * A report as JSON, its oldest events left out while it is over the
 * service's cap. A report described here already fits; this is for one
 * waiting since an earlier build, or a note that tipped it over.
 */
function reportBody(input: ReportInput): string {
  const events = [...(input.events ?? [])];
  let body = JSON.stringify({ ...input, events });
  while (events.length > 0 && Buffer.byteLength(body) > MAX_REPORT_BYTES) {
    events.pop();
    body = JSON.stringify({ ...input, events });
  }
  return body;
}

/** An image feedback can't carry, said in the dialog's words. */
export class FeedbackImageRefusedError extends Error {}

/** An image a report carries beside its JSON, its type read from its bytes. */
export type ReportImage = {
  bytes: Uint8Array<ArrayBuffer>;
  name: string;
  type: FeedbackImageType;
};

/**
 * A report's body and headers: the JSON alone, or, when it has images, a
 * multipart body with the JSON as its `report` part and each image as an
 * `image` part, `fetch` setting the boundary.
 */
export function reportRequestBody(
  json: string,
  images: readonly ReportImage[],
): { body: FormData | string; headers: Record<string, string> } {
  if (images.length === 0) {
    return {
      body: json,
      headers: {
        ...getPlatformApiHeaders(),
        "content-type": "application/json",
      },
    };
  }
  const form = new FormData();
  form.append("report", json);
  for (const image of images) {
    form.append(
      "image",
      new Blob([image.bytes], { type: image.type }),
      image.name,
    );
  }
  return { body: form, headers: getPlatformApiHeaders() };
}

/**
 * The images the dialog sent, read and checked again here: at most four,
 * each a PNG, JPEG, WebP or GIF by its own bytes and within the size cap.
 * Throws the dialog's words for the first one refused.
 */
export async function readFeedbackImages(
  images: readonly { data: Blob; name: string }[],
): Promise<ReportImage[]> {
  const read = await Promise.all(
    images.map(async (image) => {
      const bytes = new Uint8Array(await image.data.arrayBuffer());
      return { bytes, head: bytes, name: image.name, size: bytes.byteLength };
    }),
  );
  const { accepted, problems } = checkFeedbackImages(0, read);
  if (problems[0]) {
    throw new FeedbackImageRefusedError(problems[0]);
  }
  return accepted.map(({ bytes, name, type }) => ({ bytes, name, type }));
}

/**
 * Sends one report to the API, which hands it to the reports service, and
 * answers its id. A signed-in report carries the account's token, the way every request to us does, so
 * it can be answered; one from someone not signed in goes without. Images
 * make it a multipart request; without them it is JSON. `version` is the
 * build a problem from an earlier session happened in, sent as the client
 * version so the report is filed under that build rather than this one.
 */
export async function sendReport(
  input: ReportInput,
  images: readonly ReportImage[] = [],
  version?: string,
): Promise<{ id: string }> {
  // Chromium's network stack rather than Node's: undici gives up on a body
  // it writes in one piece once 300 s pass without response headers, which a
  // 2 MB report on a slow link reaches before it has finished uploading.
  // Without cookies, which the API never reads from the app.
  let response: Response;
  try {
    const { body, headers } = reportRequestBody(reportBody(input), images);
    response = await net.fetch(new URL("/reports", platformApiBaseUrl()).href, {
      body,
      headers: version ? { ...headers, "x-client-version": version } : headers,
      credentials: "omit",
      method: "POST",
    });
  } catch (error) {
    // Chromium's failures read as `net::ERR_INTERNET_DISCONNECTED` and the like.
    throw new Error("Check your connection and try again.", {
      cause: error,
    });
  }
  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "Too many reports were sent just now. Try again in a minute."
        : `The report wasn't accepted (${response.status}).`,
    );
  }
  const { id } = z.object({ id: z.string() }).parse(await response.json());
  log.info(`Sent ${input.kind} report ${id} from ${input.surface}`);
  return { id };
}

/** How much of the log's end feedback carries, in whole lines. */
const FEEDBACK_LOG_BYTES = 512 * 1024;

/**
 * How far back feedback's log goes. A quiet install's last 512 KB reaches
 * back months, to builds whose log kept what this one's takes out.
 */
const FEEDBACK_LOG_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** When a log line was written, from its `[2026-11-13T13:55:29.697Z]` or `[2026-10-27 13:24:43.886]` stamp. */
const LOG_STAMP =
  /^\[(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z?)\]/;

/**
 * The log lines written since `since`. A line with no stamp of its own (a
 * stack frame, the rest of a long message) goes with the line before it.
 */
export function logLinesSince(lines: readonly string[], since: number) {
  let keep = true;
  return lines.filter((line) => {
    const stamp = LOG_STAMP.exec(line);
    if (stamp) {
      const [, day = "", time = "", utc = ""] = stamp;
      const at = Date.parse(`${day}T${time}${utc}`);
      keep = Number.isNaN(at) || at >= since;
    }
    return keep;
  });
}

/**
 * What feedback can carry, for the dialog to offer: the chat it is about,
 * when there is one, read from its record folder, what the person did in
 * the app in the half hour before, and the diagnostics. Each is redacted
 * before the dialog sees it, so what Show details shows is what is sent,
 * in a worker (`describeFeedbackSources`), since a long chat takes seconds
 * to read and redact.
 */
export async function describeFeedback(
  chatId: ChatId | undefined,
  onScreen?: OnScreen,
): Promise<FeedbackDescription> {
  const [{ accounts, people }, actions] = await Promise.all([
    reportAccounts(),
    recentActions(),
  ]);
  const drawing = describeGpuDrawing();
  const chat = chatId && (await chatOfFeedback(chatId));
  return describeInWorker(createFeedbackWorker, {
    about: {
      app: { version: app.getVersion(), packaged: app.isPackaged },
      ...(drawing && { drawing }),
      locale: app.getLocale(),
      network: { proxy: appServerProxy() },
      ...(onScreen && { onScreen }),
      ...workspaceCloudField(),
      os: {
        arch: process.arch,
        platform: process.platform,
        release: os.release(),
        version: process.getSystemVersion(),
      },
      versions: {
        chrome: process.versions.chrome,
        electron: process.versions.electron,
        node: process.versions.node,
      },
    },
    actions,
    chat,
    events: listExceptionEvents()
      .toSorted((a, b) => b.lastAt - a.lastAt)
      .slice(0, MAX_REPORT_EVENTS)
      .map(withProblemBreadcrumbs),
    known: await reportKnownValues({ accounts, people }),
    logLines: logLinesSince(
      readLogLines(FEEDBACK_LOG_BYTES),
      Date.now() - FEEDBACK_LOG_MAX_AGE_MS,
    ),
    thisComputer: osConventionsFor(process.platform).thisComputer,
  });
}

/**
 * The workspace's memories, for the redactor to take out, since an error's
 * details in the log can repeat a prompt that has them. Read from their
 * files, as chats may be stopped, when a report is most likely about that.
 * None before setup places a workspace, or where the folder can't be read in
 * time.
 */
async function workspaceMemories(): Promise<{ name: string; text: string }[]> {
  try {
    const memories = await Promise.race([
      memoryTextsIn(getWorkspaceFolder()),
      sleep(REPORT_PART_MS),
    ]);
    return memories ?? [];
  } catch {
    return [];
  }
}

/**
 * Where feedback finds the chat it is about; none while no run of the
 * workspace answers (`askForReport`), when the rest of the report still
 * goes.
 */
function chatOfFeedback(chatId: ChatId) {
  return askForReport(async ({ internal }, signal) => ({
    dir: await internal.activity.chatDir({ chatId }, { signal }),
    id: chatId,
    sessions: await internal.activity.chatSessions({ chatId }, { signal }),
    startedWith: await internal.chatInfo.chatStartedWithApp(
      { chatId },
      { signal },
    ),
  }));
}

/** The model a chat runs on; none for a chat with no model set, or while no workspace answers. */
function chatModelOf(
  chatId: ChatId,
): Promise<AIGatewayModelURI.Type | undefined> {
  return askForReport(({ internal }, signal) =>
    internal.chatInfo.chatModelURI({ chatId }, { signal }),
  ).catch(() => undefined);
}

/** What the person did in the app in the last `FEEDBACK_ACTIONS_MS`, oldest first; none while no workspace answers. */
async function recentActions(): Promise<Action[]> {
  const actions = await askForReport(({ internal }, signal) =>
    internal.activity.readActions(
      { since: Date.now() - FEEDBACK_ACTIONS_MS },
      { signal },
    ),
  ).catch(() => undefined);
  return actions ?? [];
}

/** The accounts the host last named for the workspace's apps, this launch. */
let lastNamedAppAccounts: string[] = [];

/**
 * The accounts the workspace's apps are named with, on this computer and the
 * others, which the prompt names, for the redactor to take out with the person's own: an address as
 * one of `people`, any other account name (a handle, a workspace) in `names`.
 * While no run of the host answers (`askForReport`), the ones it last named
 * and those read from the workspace's files on this computer
 * (`connectedAccountsIn`).
 */
async function appAccounts(): Promise<{
  names: string[];
  people: { email: string }[];
}> {
  const named = await askForReport(({ internal }, signal) =>
    internal.appConnections.namedAppAccounts(undefined, { signal }),
  ).catch(() => undefined);
  lastNamedAppAccounts = named ?? lastNamedAppAccounts;
  const accounts = named ?? [
    ...new Set([
      ...lastNamedAppAccounts,
      ...(await connectedAccountsIn(workspaceMachineDir())),
    ]),
  ];
  return {
    names: accounts.filter((account) => !account.includes("@")),
    people: accounts
      .filter((account) => account.includes("@"))
      .map((email) => ({ email })),
  };
}

/** The breadcrumb levels feedback's recent errors keep. */
const PROBLEM_LEVELS = new Set(["error", "fatal", "warn", "warning"]);

/**
 * An error as feedback's "Recent errors" carries it: the trail of every log
 * line and call before it cut to the warnings and failures, since the app
 * log beside it already has the rest.
 */
export function withProblemBreadcrumbs(event: ExceptionEvent): ExceptionEvent {
  return {
    ...event,
    breadcrumbs: event.breadcrumbs.filter((crumb) =>
      PROBLEM_LEVELS.has(crumb.level),
    ),
  };
}

/**
 * The address feedback offers for a reply while signed out of Instrument:
 * the ChatGPT, Grok or Claude account the chat's model runs on, else the
 * first one signed in. Null when signed in, since the account answers it.
 */
export async function feedbackReplyAddress(
  chatId: ChatId | undefined,
): Promise<null | { address: string | undefined }> {
  if (hasToken()) {
    return null;
  }
  const model = chatId ? await chatModelOf(chatId) : undefined;
  const parsed = model ? AIGatewayModelURI.parse(model) : undefined;
  return {
    address: subscriptionAddress(
      parsed?.ok ? parsed.value.params.providerConfigId : undefined,
    ),
  };
}

/** Feedback whose chat alone is more than one report may carry. */
export class FeedbackTooLargeError extends Error {
  constructor() {
    super(FEEDBACK_TOO_LARGE);
  }
}

/**
 * The report feedback sends: the person's note and the items the dialog
 * showed, their files in `files` and the recent errors in `events`. Over
 * the service's cap, the log loses lines from its top first, then the
 * oldest errors go; a chat still over it is refused whole rather than sent
 * cut short. What the person did in the app is never cut, since
 * `actionsFeedback` already keeps it small.
 */
export function feedbackReportInput({
  answerTo,
  items,
  note,
  replyTo,
  sendId,
  surface,
  tag,
  title,
}: {
  answerTo?: string;
  items: readonly FeedbackItem[];
  note?: string;
  /** Where to answer feedback sent signed out, when the person left an address. */
  replyTo?: string;
  /** The same each time this feedback is sent again unchanged. */
  sendId?: string;
  surface: string;
  tag?: FeedbackTag;
  title: string;
}): ReportInput {
  const files = items.flatMap((item) =>
    item.files.map((file) => ({ content: file.content, path: file.path })),
  );
  const events = items
    .flatMap((item) => item.events ?? [])
    .toSorted((a, b) => b.lastAt - a.lastAt)
    .slice(0, MAX_REPORT_EVENTS);
  const compose = (): ReportInput => ({
    ...(answerTo && { answer_to: answerTo }),
    automatic: false,
    ...(events.length > 0 && { events }),
    ...(files.length > 0 && { files }),
    kind: "feedback",
    ...(note && { note }),
    ...(replyTo && { reply_to: replyTo }),
    ...(sendId && { send_id: sendId }),
    surface,
    ...(tag && { tag }),
    title,
  });

  let over = jsonBytes(compose()) - MAX_REPORT_BYTES;
  const logIndex = files.findIndex((file) => file.path === FEEDBACK_LOG_PATH);
  const logFile = files[logIndex];
  if (over > 0 && logFile) {
    // A line's share of the body is its own JSON escaping, so lines come off
    // the top until the body fits or the log is gone.
    const lines = logFile.content.split(/(?<=\n)/);
    let drop = 0;
    while (drop < lines.length && over > 0) {
      over -= jsonBytes(lines[drop]) - 2;
      drop += 1;
    }
    if (drop < lines.length) {
      files[logIndex] = { ...logFile, content: lines.slice(drop).join("") };
    } else {
      files.splice(logIndex, 1);
    }
    over = jsonBytes(compose()) - MAX_REPORT_BYTES;
  }
  while (over > 0 && events.length > 0) {
    events.pop();
    over = jsonBytes(compose()) - MAX_REPORT_BYTES;
  }
  if (over > 0 || files.length > MAX_REPORT_FILES) {
    throw new FeedbackTooLargeError();
  }
  return compose();
}
