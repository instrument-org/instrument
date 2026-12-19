import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { getPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import {
  knownSignedInPeople,
  signedInPeople,
  subscriptionAddress,
} from "@/electron-main/lib/get-signed-in-user";
import { hasToken } from "@/electron-main/platform-api/utils";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { getProblemsStore } from "@/electron-main/stores/machine/problems";
import { lastKnownSystemProxyFor } from "@/electron-main/lib/system-proxy";
import { appsReady } from "@/electron-main/lib/apps";
import {
  type ChatFeedbackDescription,
  type ChatTrim,
  FEEDBACK_ACTIONS_MS,
  FEEDBACK_TOO_LARGE,
  type FeedbackDescription,
  type FeedbackFile,
  type FeedbackItem,
  type FeedbackTag,
  MAX_REPORT_BYTES,
  MAX_REPORT_DETAILS,
  MAX_REPORT_EVENTS,
  MAX_REPORT_FILES,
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
  ExceptionEventSchema,
  formatExceptionEvent,
} from "@instrument-org/shared/exceptions";
import {
  type Action,
  chatDir,
  type ChatId,
  chatIds,
  chatModelURI,
  chatSessions,
  chatStartedWithApp,
  listApps,
  listMemories,
  memoryDir,
  readActions,
  runningDevicesFolder,
} from "@instrument-org/workspace/electron";
import { parseRecordFileName } from "@instrument-org/workspace/record-file-names";
import { outlineSessionLog } from "@instrument-org/workspace/report-outline";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { createScopedLogger, getMainLogFilePath } from "./electron-logger";
import { workspaceCloudService } from "./workspace-cloud";
import { listExceptionEvents } from "./exception-store";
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
} from "./report-redaction";

const log = createScopedLogger("ProblemReports");

/** How many of the log's last lines a report carries. */
const LOG_TAIL_LINES = 30;

/** How much of the log's end is read to find those lines. */
const LOG_TAIL_BYTES = 16 * 1024;

/** The problems from earlier sessions still waiting on the person. */
export function listPendingProblems(): PendingProblem[] {
  return getProblemsStore().get("pending");
}

/**
 * The waiting problems as Help offers them and a report sends them,
 * redacted again with everyone signed in now. A problem is recorded at
 * launch, before the Instrument account has been asked who it is, so what
 * was taken out then may have missed an account; what the dialog shows is
 * what this answers, and so is what it sends.
 */
export async function pendingProblemsAsShown(): Promise<PendingProblem[]> {
  const pending = listPendingProblems();
  if (pending.length === 0) {
    return pending;
  }
  return redactPending(pending, await reportAccounts());
}

/**
 * An error report's title as it is sent. It is the error's own message,
 * which can name the home folder, an email, a key or an address with its
 * query, and Show details never shows it, so it is redacted as the log is.
 */
export async function reportTitleAsSent(title: string): Promise<string> {
  return reportRedactor(await reportAccounts()).log(title);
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

function redactPending(
  problems: readonly PendingProblem[],
  { accounts, people }: Pick<ReportKnownValues, "accounts" | "people">,
): PendingProblem[] {
  const redactor = reportRedactor({ accounts, people });
  return problems.map((problem) => ({
    ...problem,
    details: redactor.log(problem.details),
    title: redactor.log(problem.title),
    ...(problem.events && {
      events: problem.events.map((event) => redactEvent(redactor, event)),
    }),
  }));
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

/**
 * Adds a problem to the list, or counts it again when one with the same
 * fingerprint is already waiting, so a crash on every launch stays one item.
 */
function addPendingProblem(problem: Omit<PendingProblem, "count" | "firstAt">) {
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
 */
export function recordEndedSession(session: EndedSession) {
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
  const { details, events } = describeProblem({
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
    title: reportRedactor({}).text(problem.title),
    version: session.previousVersion,
  });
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
  if (!getMachinePreferences().get("sendErrorReportsAutomatically")) {
    return;
  }
  const pending = listPendingProblems();
  if (pending.length === 0) {
    return;
  }
  const { accounts, people, unknownAccount } = await reportAccounts();
  if (unknownAccount) {
    // Sent now, the report could still name the account; it waits in
    // Help, where it is redacted again once the account is known.
    log.info("Holding reports back until the account is known");
    return;
  }
  for (const problem of redactPending(pending, { accounts, people })) {
    try {
      await sendReport(
        {
          automatic: true,
          details: problem.details,
          events: problem.events,
          fingerprint: problem.fingerprint,
          kind: problem.kind,
          surface: problem.kind,
          title: problem.title,
        },
        [],
        problem.version,
      );
      clearPendingProblem(problem.fingerprint);
    } catch (error) {
      log.warn(
        new Error("Could not send a report automatically", { cause: error }),
      );
    }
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
export function describeProblem({
  accounts,
  ended,
  found = [],
  lead,
  people,
  surface,
  version = app.getVersion(),
}: {
  /** The accounts the workspace's apps are signed in as, when the caller has asked. */
  accounts?: ReportKnownValues["accounts"];
  ended?: string;
  /** What the app found about the condition a report is about. */
  found?: string[];
  lead?: ExceptionEvent;
  /** Everyone signed in, when the caller has asked; otherwise those known now. */
  people?: ReportKnownValues["people"];
  surface: string;
  version?: string;
}): { details: string; events: ExceptionEvent[] } {
  const others = listExceptionEvents()
    .filter((event) => event.fingerprint !== lead?.fingerprint)
    .toSorted((a, b) => b.lastAt - a.lastAt);
  const head = [
    `appVersion: ${version}`,
    `platform: ${process.platform} ${process.getSystemVersion()} ${process.arch}`,
    `surface: ${surface}`,
    `proxy: ${appServerProxy()}`,
    ...workspaceCloudLine(),
    ...(ended ? [`ended: ${ended}`] : []),
    ...found,
  ].join("\n");
  const tail = readLogLines(LOG_TAIL_BYTES).slice(-LOG_TAIL_LINES);
  const redactor = reportRedactor({ accounts, people });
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

type ReportRedactor = ReturnType<typeof createReportRedactor>;

/**
 * What a report takes out: the accounts signed in (those known without
 * waiting, unless the caller asked), the home folder and the login, every
 * other chat's id, and whatever the caller adds.
 */
function reportRedactor({
  people = knownSignedInPeople(),
  ...extra
}: Pick<
  ReportKnownValues,
  "accounts" | "chatId" | "memories" | "people"
>): ReportRedactor {
  let login: string | undefined;
  try {
    login = os.userInfo().username;
  } catch {
    // No user record for this process's uid, as in some containers.
  }
  let chats: string[] = [];
  try {
    chats = chatIds();
  } catch {
    // No workspace open yet, as on a report from setup.
  }
  return createReportRedactor({
    ...extra,
    chatIds: chats,
    computers: [os.hostname(), ...workspaceComputerNames()],
    home: os.homedir(),
    login,
    people,
  });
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
    const { devicesDir } = runningDevicesFolder();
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

function redactEvent(
  redactor: ReportRedactor,
  event: ExceptionEvent,
): ExceptionEvent {
  return ExceptionEventSchema.parse(redactor.deepLog(event));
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

/** Where the app's log goes in a feedback report. */
export const FEEDBACK_LOG_PATH = "diagnostics/app.log";

/** Where what the person did in the app goes in a feedback report. */
export const FEEDBACK_ACTIONS_PATH = "diagnostics/actions.jsonl";

/**
 * The most of what the person did that feedback carries, its newest lines:
 * small beside the chat and the log, so a report trimmed to fit never has
 * to cut it.
 */
const FEEDBACK_ACTIONS_BYTES = 256 * 1024;

/**
 * The most a chat may add to a feedback report: the report's cap, less what
 * the person did in the app, which is never cut, and room for the note, the
 * title and the diagnostics' own details.
 */
const FEEDBACK_CHAT_BYTES =
  MAX_REPORT_BYTES - FEEDBACK_ACTIONS_BYTES - 64 * 1024;

/**
 * The most files a chat may add to a feedback report, leaving room for the
 * write-up, what the person did, the diagnostics and the captures.
 */
const FEEDBACK_CHAT_FILES = MAX_REPORT_FILES - 8;

/** A name that can stand in a report's path, which a sync engine's copy (`… 2.jsonl`) cannot. */
const PLAIN_NAME = /^[A-Za-z0-9._-]+$/;

type ChatFile = { content: string; name: string };

/**
 * A chat as feedback offers it: one item, every session's log as the outline
 * has it (the chat's own first, then its tasks), then the chat's settings.
 * Each file goes as `chat/<name on disk>`, so the folder can be laid out
 * again from the report. A device's state, the notes a handoff leaves,
 * blobs, attachments and the work folder never go: the state names the pages
 * its tabs had open, and the notes are the agent's summary of what it read.
 * A chat over `maxBytes` or `maxFiles` keeps its newest records
 * (`trimmedToFit`).
 */
export function chatFeedback({
  files,
  maxBytes = FEEDBACK_CHAT_BYTES,
  maxFiles = FEEDBACK_CHAT_FILES,
  sessions,
}: {
  files: readonly ChatFile[];
  maxBytes?: number;
  maxFiles?: number;
  sessions: readonly { id: string; parentId?: string; title: string }[];
}): ChatFeedbackDescription | undefined {
  const plain = files.filter((file) => PLAIN_NAME.test(file.name));
  const logs = new Map<string, ChatFile[]>();
  for (const file of plain) {
    const record = parseRecordFileName(file.name);
    if (record?.kind === "log") {
      const session = record.session;
      logs.set(session, [...(logs.get(session) ?? []), file]);
    }
  }
  const known = new Set(sessions.map((session) => session.id));
  const ordered = [
    ...sessions,
    // A log whose session the records could not name still goes.
    ...[...logs.keys()]
      .filter((id) => !known.has(id))
      .map((id) => ({ id, parentId: id, title: id })),
  ];
  const outline: FeedbackFile[] = [];
  const taskLogs: { index: number; session: string }[] = [];
  const ownLogs: number[] = [];
  for (const session of ordered) {
    for (const file of logs.get(session.id) ?? []) {
      if (session.parentId) {
        taskLogs.push({ index: outline.length, session: session.id });
      } else {
        ownLogs.push(outline.length);
      }
      outline.push({
        content: outlineSessionLog(newestRecordsOnly(file.content)).content,
        label: session.parentId
          ? `Task: ${session.title}`
          : `“${session.title}”`,
        path: `chat/${file.name}`,
      });
    }
  }
  if (outline.length === 0) {
    return undefined;
  }
  for (const file of plain.filter(
    (each) => parseRecordFileName(each.name)?.kind === "settings",
  )) {
    outline.push({
      content: file.content,
      label: "Chat settings",
      path: `chat/${file.name}`,
    });
  }
  const own = ordered.find((session) => !session.parentId);
  const fit = trimmedToFit({
    files: outline,
    maxBytes,
    maxFiles,
    ownLogs,
    // Session ids sort by when the session started, so the oldest tasks go first.
    taskLogs: taskLogs
      .toSorted((a, b) => a.session.localeCompare(b.session))
      .map((taskLog) => taskLog.index),
  });
  return {
    item: feedbackItem({
      files: fit.files,
      id: "chat",
      kind: "chat",
      label: "This chat",
    }),
    title: own ? `“${own.title}”` : "This chat",
    ...(fit.trimmed && { trimmed: fit.trimmed }),
  };
}

/**
 * A session log with only the newest record of each message and part. A
 * streamed message or tool call writes itself again at each stage, and a
 * reader keeps only the newest of each id (`fold.ts`), so the earlier
 * copies add bytes and nothing the chat shows; leaving them out lets a long
 * chat fit a report before `trimmedToFit` drops anything a reader would see.
 */
export function newestRecordsOnly(content: string): string {
  const lines = content.split(/(?<=\n)/);
  const keys = lines.map(recordKey);
  const newest = new Map<string, number>();
  for (const [index, key] of keys.entries()) {
    if (key !== undefined) {
      newest.set(key, index);
    }
  }
  return lines
    .filter((_, index) => {
      const key = keys[index];
      return key === undefined || newest.get(key) === index;
    })
    .join("");
}

const KeyedRecordSchema = z.union([
  z.object({ message: z.object({ id: z.string() }), t: z.literal("message") }),
  z.object({
    part: z.object({ metadata: z.object({ id: z.string() }) }),
    t: z.literal("part"),
  }),
]);

/** The id a reader keeps only the newest record of, for a message or a part. */
function recordKey(line: string): string | undefined {
  let record: unknown;
  try {
    record = JSON.parse(line);
  } catch {
    return undefined;
  }
  const parsed = KeyedRecordSchema.safeParse(record);
  if (!parsed.success) {
    return undefined;
  }
  return parsed.data.t === "message"
    ? `message ${parsed.data.message.id}`
    : `part ${parsed.data.part.metadata.id}`;
}

/**
 * A chat's files cut to fit a report. Over `maxFiles`, whole task logs go,
 * oldest first. Over `maxBytes`, the oldest records go from the tasks' logs,
 * then the chat's own, each log keeping its first line, the session's
 * header, so every file is still whole records and the folder still lays
 * out as a shorter chat. `trimmed` counts what went, for the diagnostics.
 */
function trimmedToFit({
  files,
  maxBytes,
  maxFiles,
  ownLogs,
  taskLogs,
}: {
  files: readonly FeedbackFile[];
  maxBytes: number;
  maxFiles: number;
  ownLogs: readonly number[];
  /** Oldest first. */
  taskLogs: readonly number[];
}): { files: FeedbackFile[]; trimmed?: ChatTrim } {
  const records = (content: string) =>
    content.split("\n").filter(Boolean).length;
  const droppedLogs = new Set(
    taskLogs.slice(0, Math.max(0, files.length - maxFiles)),
  );
  let droppedRecords = 0;
  const kept = files.map((file, index) => {
    if (droppedLogs.has(index)) {
      droppedRecords += records(file.content);
      return undefined;
    }
    return file;
  });
  let over =
    itemBytes({ files: kept.filter((file) => file !== undefined) }) - maxBytes;
  for (const index of [...taskLogs, ...ownLogs]) {
    const file = kept[index];
    if (over <= 0) {
      break;
    }
    if (!file) {
      continue;
    }
    // A line's share of the body is its own JSON escaping.
    const lines = file.content.split(/(?<=\n)/);
    let drop = 1;
    while (drop < lines.length && over > 0) {
      over -= jsonBytes(lines[drop]) - 2;
      drop += 1;
    }
    droppedRecords += drop - 1;
    kept[index] = {
      ...file,
      content: [lines[0] ?? "", ...lines.slice(drop)].join(""),
    };
  }
  return {
    files: kept.filter((file) => file !== undefined),
    ...(droppedRecords > 0 && {
      trimmed: { droppedLogs: droppedLogs.size, droppedRecords },
    }),
  };
}

function feedbackItem(item: Omit<FeedbackItem, "bytes">): FeedbackItem {
  return { ...item, bytes: itemBytes(item) };
}

/** What an item adds to a report's body: its files and events as JSON. */
function itemBytes({
  events = [],
  files,
}: Pick<FeedbackItem, "events" | "files">) {
  return (
    files.reduce(
      (sum, file) =>
        sum + jsonBytes({ content: file.content, path: file.path }) + 1,
      0,
    ) + events.reduce((sum, event) => sum + jsonBytes(event) + 1, 0)
  );
}

function jsonBytes(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}

/**
 * What feedback can carry, for the dialog to offer: the chat it is about,
 * when there is one, read from its record folder, what the person did in
 * the app in the half hour before, and the diagnostics. Each is redacted
 * here, before the dialog sees it, so what Show details shows is what is
 * sent.
 */
export async function describeFeedback(
  chatId: ChatId | undefined,
  onScreen?: OnScreen,
): Promise<FeedbackDescription> {
  const { accounts, people } = await reportAccounts();
  const known = {
    accounts,
    memories: await listMemories(memoryDir()),
    people,
  };
  const redactor = reportRedactor({ ...known, chatId });
  const chat = chatId
    ? await describeChatFeedback(chatId, redactor)
    : undefined;
  return {
    actions: actionsFeedback(await recentActions(), redactor),
    chat: chat?.chat,
    diagnostics: diagnosticsItem(
      chatId && {
        id: chatId,
        startedWith: chat?.startedWith,
        trimmed: chat?.chat?.trimmed,
      },
      onScreen,
      redactor,
    ),
    // A chat id spells out its title, which goes only with the chat.
    ...(chatId && {
      diagnosticsWithoutChat: diagnosticsItem(
        { startedWith: chat?.startedWith },
        onScreen,
        reportRedactor(known),
      ),
    }),
  };
}

/** What the person did in the app in the last `FEEDBACK_ACTIONS_MS`, oldest first; none before a workspace runs. */
async function recentActions(): Promise<Action[]> {
  try {
    return await readActions({ since: Date.now() - FEEDBACK_ACTIONS_MS });
  } catch {
    return [];
  }
}

/** What follows a name's last dot when it is an extension, lowercased: a few letters and digits, which a part of the name after a dot rarely is. */
const EXTENSION = /^[a-z0-9]{1,8}$/;

/**
 * A file or folder as feedback names it: what kind of file, never its name
 * or where it is. A name whose last dot is followed by anything but an
 * extension (`Dr. Patel records`) is named as a folder is.
 */
function pathKind(filePath: string): string {
  const name = path.basename(filePath.replace(/[\\/]+$/, ""));
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return EXTENSION.test(extension) ? `a .${extension} file` : "a folder";
}

/** A page's address as feedback names it: its site alone. */
function siteAddress(url: string): string {
  const parsed = URL.parse(url);
  return parsed && parsed.origin !== "null" ? parsed.origin : "a page";
}

/**
 * One thing the person did as feedback sends it: enough to tell how they
 * used the app and nothing about what it was used on. A file or folder is
 * its kind (`a .pdf file`, `a folder`), a page its site, a chat and a
 * task go without their titles, and an error's quoted names are taken
 * out. Apps, settings, screens and versions are the app's own words and
 * stay.
 */
export function redactedAction(action: Action): Action {
  switch (action.kind) {
    case "folder": {
      const { selected: _, ...rest } = action;
      return { ...rest, path: "a folder" };
    }
    case "file":
    case "open-with":
    case "edit":
    case "new-folder": {
      return { ...action, path: pathKind(action.path) };
    }
    case "download": {
      return {
        at: action.at,
        kind: "download",
        path: pathKind(action.path),
        ...(action.url === undefined ? {} : { url: siteAddress(action.url) }),
      };
    }
    case "move":
    case "copy": {
      return {
        ...action,
        from: "a folder",
        names: action.names.map(pathKind),
        to: "a folder",
      };
    }
    case "rename": {
      return {
        ...action,
        from: pathKind(action.from),
        to: pathKind(action.to),
      };
    }
    case "trash":
    case "put-back": {
      return { ...action, paths: action.paths.map(pathKind) };
    }
    case "change": {
      return redactedChange(action);
    }
    case "page": {
      return { at: action.at, kind: "page", url: siteAddress(action.url) };
    }
    case "chat": {
      return { ...action, id: "", title: "another chat" };
    }
    case "permission": {
      return {
        ...action,
        ...(action.id === undefined ? {} : { id: "", title: "a chat" }),
        ...(action.path === undefined ? {} : { path: "a folder" }),
      };
    }
    case "error": {
      return {
        ...action,
        message: action.message.replaceAll(/“[^”]*”|"[^"]*"/g, "“…”"),
      };
    }
    case "screen": {
      // A task's screen names the task, which is the person's own words.
      return action.name.startsWith("Tasks ›")
        ? { ...action, name: "Tasks" }
        : action;
    }
    default: {
      return action;
    }
  }
}

/**
 * A change to one of the app's own things without the person's names for
 * them: a chat's, project's, memory's, workspace's or bookmark's name
 * becomes its kind, the name a project had before a rename is dropped, the
 * folder a workspace moved to becomes `a folder`, and the project a folder
 * was added to or removed from `a project`.
 * An extension, what browsing data was cleared, how many bookmarks and a
 * model are no one's own words and stay.
 */
function redactedChange(action: Extract<Action, { kind: "change" }>): Action {
  // Each thing and what was done to it is listed, with no default, so a new
  // one does not compile until it is said here which of its words are the
  // person's.
  switch (action.thing) {
    case "chat": {
      switch (action.did) {
        case "undone": {
          return { ...action, name: "a chat" };
        }
        case "renamed": {
          const { from: _from, ...rest } = action;
          return { ...rest, id: "", name: "a chat" };
        }
        case "moved": {
          return {
            ...action,
            id: "",
            name: "a chat",
            ...(action.to === undefined ? {} : { to: "a project" }),
          };
        }
        case "archived":
        case "model changed":
        case "put back":
        case "trashed":
        case "unarchived": {
          return { ...action, id: "", name: "a chat" };
        }
      }
    }
    case "bookmark": {
      switch (action.did) {
        case "added":
        case "removed": {
          return { ...action, name: "a bookmark" };
        }
      }
    }
    case "memory": {
      switch (action.did) {
        case "forgotten":
        case "put back":
        case "undone": {
          return { ...action, name: "a memory" };
        }
      }
    }
    case "project": {
      switch (action.did) {
        case "renamed": {
          const { from: _from, ...rest } = action;
          return { ...rest, name: "a project" };
        }
        case "created":
        case "removed":
        case "restored":
        case "undone": {
          return { ...action, name: "a project" };
        }
      }
    }
    case "workspace": {
      switch (action.did) {
        case "moved": {
          return { ...action, name: "a workspace", to: "a folder" };
        }
        case "created":
        case "opened":
        case "removed": {
          return { ...action, name: "a workspace" };
        }
      }
    }
    case "folder": {
      switch (action.did) {
        case "added": {
          return { ...action, name: "a folder", to: "a project" };
        }
        case "removed": {
          return {
            ...action,
            name: "a folder",
            ...(action.from === undefined ? {} : { from: "a project" }),
          };
        }
        case "loaded": {
          return { ...action, name: "a folder" };
        }
      }
    }
    case "bookmarks": {
      switch (action.did) {
        case "added":
        case "removed":
        case "undone": {
          return action;
        }
      }
    }
    case "browsing data": {
      return action satisfies { did: "cleared" };
    }
    case "extension": {
      switch (action.did) {
        case "added":
        case "removed":
        case "turned off":
        case "turned on": {
          return action;
        }
      }
    }
  }
}

/**
 * What the person did in the app as one item of feedback, a JSON line per
 * action, each with its names and places taken out (`redactedAction`) and
 * then redacted as the rest of the report is: the newest that fit
 * `FEEDBACK_ACTIONS_BYTES`, or nothing when they did nothing.
 */
export function actionsFeedback(
  actions: readonly Action[],
  redactor: Pick<ReportRedactor, "deep">,
): FeedbackItem | undefined {
  const lines: string[] = [];
  let bytes = 0;
  for (const action of actions.toReversed()) {
    const line = `${JSON.stringify(redactor.deep(redactedAction(action)))}\n`;
    bytes += Buffer.byteLength(line);
    if (bytes > FEEDBACK_ACTIONS_BYTES) {
      break;
    }
    lines.push(line);
  }
  if (lines.length === 0) {
    return undefined;
  }
  return feedbackItem({
    files: [
      {
        content: lines.toReversed().join(""),
        label: "Your activity",
        path: FEEDBACK_ACTIONS_PATH,
      },
    ],
    id: "actions",
    kind: "actions",
    label: "Your activity",
  });
}

/**
 * The accounts the workspace's apps are signed in as, which the prompt
 * names, for the redactor to take out with the person's own: an address as
 * one of `people`, any other account name (a handle, a workspace) in `names`.
 */
async function appAccounts(): Promise<{
  names: string[];
  people: { email: string }[];
}> {
  const none = { names: [], people: [] };
  if (!appsReady()) {
    return none;
  }
  try {
    const { apps } = await listApps();
    const accounts = apps.flatMap(({ manifest }) =>
      manifest.account ? [manifest.account] : [],
    );
    return {
      names: accounts.filter((account) => !account.includes("@")),
      people: accounts
        .filter((account) => account.includes("@"))
        .map((email) => ({ email })),
    };
  } catch {
    return none;
  }
}

async function describeChatFeedback(chatId: ChatId, redactor: ReportRedactor) {
  const dir = chatDir(chatId);
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries
      .filter(
        (entry) =>
          entry.isFile() && parseRecordFileName(entry.name) !== undefined,
      )
      .map(async (entry) => {
        const content = await fs.promises.readFile(
          path.join(dir, entry.name),
          "utf8",
        );
        return { content, name: entry.name };
      }),
  );
  return {
    chat: chatFeedback({
      files: redactor.chatFiles(files),
      sessions: await chatSessions(chatId),
    }),
    startedWith: await chatStartedWithApp(chatId),
  };
}

/**
 * The diagnostics feedback offers, as one item: what app and computer it
 * came from, the errors recorded lately, and the end of the app's log,
 * redacted as the chat is.
 */
function diagnosticsItem(
  chat:
    | undefined
    | {
        id?: ChatId;
        startedWith: string | undefined;
        trimmed?: ChatTrim;
      },
  onScreen: OnScreen | undefined,
  redactor: ReportRedactor,
): FeedbackItem {
  const about = {
    app: { version: app.getVersion(), packaged: app.isPackaged },
    ...(chat && {
      chat: {
        ...(chat.id && { id: chat.id }),
        startedWith: chat.startedWith ?? null,
        // A chat cut to fit the report, so whoever reads it knows it is partial.
        ...(chat.trimmed && { trimmed: chat.trimmed }),
      },
    }),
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
  };
  const events = listExceptionEvents()
    .toSorted((a, b) => b.lastAt - a.lastAt)
    .slice(0, MAX_REPORT_EVENTS)
    .map((event) => redactEvent(redactor, withProblemBreadcrumbs(event)));
  const logLines = logLinesSince(
    readLogLines(FEEDBACK_LOG_BYTES),
    Date.now() - FEEDBACK_LOG_MAX_AGE_MS,
  );
  return feedbackItem({
    ...(events.length > 0 && { events }),
    files: [
      {
        content: JSON.stringify(about, null, 2),
        label: `About ${osConventionsFor(process.platform).thisComputer} and app`,
        path: "diagnostics/about.json",
      },
      ...(logLines.length > 0
        ? [
            {
              content: redactor.log(`${logLines.join("\n")}\n`),
              label: "App log",
              path: FEEDBACK_LOG_PATH,
            },
          ]
        : []),
    ],
    id: "diagnostics",
    kind: "diagnostics",
    label: "Diagnostics",
  });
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
  const model = chatId
    ? await chatModelURI(chatId).catch(() => undefined)
    : undefined;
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
  surface,
  tag,
  title,
}: {
  answerTo?: string;
  items: readonly FeedbackItem[];
  note?: string;
  /** Where to answer feedback sent signed out, when the person left an address. */
  replyTo?: string;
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
