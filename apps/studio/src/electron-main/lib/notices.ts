import { platformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { getPlatformApiHeaders } from "@/electron-main/platform-api/headers";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  getNoticesStore,
  type NoticesStore,
} from "@/electron-main/stores/machine/notices";
import {
  type BellNotice,
  NoticeSchema,
  NoticesResponseSchema,
  SIGN_IN_ACCOUNT_NAMES,
  type SignedOutAccount,
  type SignInAccountType,
} from "@/shared/notices";
import { chromiumSandboxOff } from "@/electron-main/lib/chromium-sandbox";
import { osConventionsFor } from "@/shared/os-conventions";
import { type Condition } from "@/shared/problem-reports";
import {
  BROWSER_SANDBOX_OFF_COPY,
  SANDBOX_OFF_COPY,
  WINDOWS_SANDBOX_OFF_COPY,
} from "@/shared/sandbox-off";
import {
  shownName,
  APP_NAME,
  BROWSER_SANDBOX_OFF_URL,
} from "@instrument-org/shared";
import {
  diskSizeText,
  type DiskSpace,
  diskSpaceOf,
  driveOf,
  isFillingUp,
  isLowOnSpace,
  isNearlyOutOfSpace,
  isOutOfSpace,
} from "@instrument-org/workspace/disk-space";
import { type SandboxOff } from "@instrument-org/workspace/permissions";
import { app } from "electron";
import fs from "node:fs";
import { isEqual } from "radashi";

import { hostConnections } from "./agent-facts";
import { createScopedLogger } from "./electron-logger";
import { hostClientNow, isWorkspaceNotStarted } from "./workspace-host-client";
import { gpuFallbackAt } from "./gpu-drawing";
import { canRelaunch } from "./relaunch";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
  workspaceWorkFoldersDir,
} from "./get-workspace-folder";
import { testSource } from "./test-source";
import { getWorkspaceRun } from "./workspace-run";
import { workspaceProcessStoppedAt } from "./workspace-host";

const log = createScopedLogger("Notices");

/**
 * The service's notice for a build that hasn't updated in the week since a
 * newer one came out. The Update pill says it (`stuckBuildNotice`), so the
 * Help leaves it out; a build from before the pill shows it in its bell.
 */
const STUCK_BUILD_PREFIX = "stuck-build-";

/** The least time between asks, whatever the service says. */
const MIN_POLL_SECONDS = 15 * 60;

/** How long a notice's marks are kept, past which it is long gone. */
const FORGET_AFTER_MS = 180 * 24 * 60 * 60 * 1000;

type Marks = NoticesStore["marks"][string];

let pollTimer: NodeJS.Timeout | undefined;
let inFlight: Promise<void> | undefined;
// At most one toast per launch, whatever arrives.
let toastedThisLaunch = false;

/**
 * Which builds this one updates from: the release channel set on this Mac,
 * or the one its own version names (`2.0.0-beta.58` is beta), or latest.
 */
function currentChannel(): string {
  const chosen = getMachinePreferences().get("releaseChannel");
  if (chosen) {
    return chosen;
  }
  const prerelease = /-(alpha|beta)\b/.exec(app.getVersion());
  return prerelease?.[1] ?? "latest";
}

/** The Monday that starts the UTC week holding `day` (`YYYY-MM-DD`). */
function weekOf(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

/** How many days after install the check sends the install day, as Brave's `dtoi`. */
const INSTALL_DAY_DAYS = 30;

/**
 * The UTC day this copy was installed (`YYYY-MM-DD`), from when its data
 * folder was made, or null where the file system doesn't keep that.
 */
export function installedDay(): null | string {
  try {
    const { birthtimeMs } = fs.statSync(app.getPath("userData"));
    return birthtimeMs > 0
      ? new Date(birthtimeMs).toISOString().slice(0, 10)
      : null;
  } catch {
    return null;
  }
}

/**
 * What the day's first check adds so the service can count copies in use
 * with no id, as Brave's usage ping does
 * (docs/decisions/2026-11-30-count-copies-in-use-without-an-id.md): that it
 * is the first today, and
 * whether it is also the first this week or month, or the first ever, with
 * the month and week this copy was installed, and the day itself for its
 * first INSTALL_DAY_DAYS days. Every later check that day adds nothing.
 */
function usageParams(
  store: NoticesStore,
  today: string,
): Record<string, string> {
  const last = store.countedDay;
  if (last === today) {
    return {};
  }
  const installed = installedDay();
  const daysInstalled = installed
    ? (Date.parse(today) - Date.parse(installed)) / 86_400_000
    : Infinity;
  return {
    daily: "1",
    ...(!last || weekOf(last) !== weekOf(today) ? { weekly: "1" } : {}),
    ...(!last || last.slice(0, 7) !== today.slice(0, 7)
      ? { monthly: "1" }
      : {}),
    // An update from a build before this count has asked before.
    ...(!last && store.fetchedAt === 0 ? { new: "1" } : {}),
    ...(installed
      ? { installed: installed.slice(0, 7), installed_week: weekOf(installed) }
      : {}),
    // A data folder dated after today is a clock that moved, not an install.
    ...(installed && daysInstalled >= 0 && daysInstalled < INSTALL_DAY_DAYS
      ? { installed_day: installed }
      : {}),
  };
}

/**
 * Asks the reports service for this build's notices and keeps the answer.
 * A 304 keeps what's there; a failure is logged and the last answer stays,
 * so Help never empties because the network did.
 */
export function fetchNotices(): Promise<void> {
  inFlight ??= (async () => {
    const store = getNoticesStore();
    const url = new URL("/notices", platformApiBaseUrl());
    url.searchParams.set("version", app.getVersion());
    url.searchParams.set("platform", process.platform);
    url.searchParams.set("arch", process.arch);
    url.searchParams.set("channel", currentChannel());
    const today = new Date().toISOString().slice(0, 10);
    const source = testSource();
    // Switched off in Settings › About, the check still runs for its
    // notices but adds no flags and leaves the counted day where it was.
    const counting = !source && getMachinePreferences().get("countActiveUsers");
    const params = source
      ? { test_source: source }
      : counting
        ? usageParams(store.store, today)
        : {};
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value);
    }
    const counted = counting ? { countedDay: today } : {};
    try {
      const response = await fetch(url, {
        headers: {
          ...getPlatformApiHeaders(),
          ...(store.store.etag ? { "if-none-match": store.store.etag } : {}),
        },
      });
      if (response.status === 304) {
        store.set({ ...counted, fetchedAt: Date.now() });
        return;
      }
      if (!response.ok) {
        throw new Error(`The notices service answered ${response.status}`);
      }
      const body = NoticesResponseSchema.parse(await response.json());
      // One notice the app can't read is skipped rather than taking the rest
      // down with it, so an older build keeps working as notices grow.
      const notices = body.notices.flatMap((raw) => {
        const parsed = NoticeSchema.safeParse(raw);
        return parsed.success ? [parsed.data] : [];
      });
      const etag = response.headers.get("etag");
      store.set({
        ...(etag ? { etag } : {}),
        ...counted,
        fetchedAt: Date.now(),
        notices,
        pollAfter: body.pollAfter,
      });
      if (!etag) {
        store.delete("etag");
      }
    } catch (error) {
      log.warn(new Error("Could not fetch notices", { cause: error }));
    }
  })().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}

/** How often the disks are measured again: cheap, and space goes slowly. */
const DISK_CHECK_MS = 10 * 60 * 1000;
/** How often once one is low, so it is soon called full, and soon not. */
const LOW_DISK_CHECK_MS = 30 * 1000;

let diskTimer: NodeJS.Timeout | undefined;

/**
 * Measures the disks holding the workspace, its chats' work folders and its
 * machine folder for the notice that one is almost full or full
 * (`noteDiskSpace`), and again later. Called as well when a save finds no
 * room in a folder (`saveFailedIn`), which can be minutes before the next
 * look and with space still shown as free.
 */
export async function checkDisks({
  saveFailedIn,
}: { saveFailedIn?: string } = {}): Promise<void> {
  clearTimeout(diskTimer);
  // A first launch has no workspace folder until setup's folder step
  // places it; the next check measures it.
  if (getWorkspaceRun().kind !== "unplaced") {
    try {
      noteDiskSpace(
        await diskSpaceOf([
          ...(saveFailedIn === undefined ? [] : [saveFailedIn]),
          getWorkspaceFolder(),
          workspaceWorkFoldersDir(),
          workspaceMachineDir(),
        ]),
        { saveFailed: saveFailedIn !== undefined },
      );
    } catch (error) {
      log.warn("Could not measure the disks", error);
    }
  }
  clearTimeout(diskTimer);
  diskTimer = setTimeout(
    () => void checkDisks(),
    getNoticesStore().store.diskLow ? LOW_DISK_CHECK_MS : DISK_CHECK_MS,
  ).unref();
}

/**
 * Asks at launch and then every `pollAfter` seconds, and again when the
 * window comes back after the answer has gone stale. Starts the disk checks
 * too ({@link checkDisks}).
 */
export function startNotices() {
  void checkDisks();

  const schedule = () => {
    clearTimeout(pollTimer);
    const seconds = Math.max(
      MIN_POLL_SECONDS,
      getNoticesStore().get("pollAfter"),
    );
    pollTimer = setTimeout(() => {
      void fetchNotices().then(schedule);
    }, seconds * 1000);
  };
  void fetchNotices().then(schedule);
  app.on("browser-window-focus", () => {
    const { fetchedAt, pollAfter } = getNoticesStore().store;
    const staleAfter = Math.max(MIN_POLL_SECONDS, pollAfter) * 1000;
    if (Date.now() - fetchedAt > staleAfter) {
      void fetchNotices().then(schedule);
    }
  });
}

/** How long Help waits for the workspace to say whether a sandbox holds the agent's programs. */
const SANDBOX_OFF_WAIT_MS = 2000;

/**
 * Why no system sandbox holds the agent's programs, if none does. Where no
 * workspace answers now (`isWorkspaceNotStarted`) nothing is reported:
 * before it starts, nothing has run a command, and between two runs of the
 * host process Help does not wait for the next. Nor does it wait past
 * `SANDBOX_OFF_WAIT_MS` on a run that answers nothing, as one whose
 * thread is held does until the heartbeat ends it.
 */
async function sandboxOff(): Promise<SandboxOff | undefined> {
  const wait = new AbortController();
  const timer = setTimeout(() => {
    wait.abort();
  }, SANDBOX_OFF_WAIT_MS);
  try {
    return await hostClientNow().internal.settings.sandboxOff(undefined, {
      signal: wait.signal,
    });
  } catch (error) {
    if (isWorkspaceNotStarted(error) || wait.signal.aborted) {
      return undefined;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** The notices Help shows: not dismissed and not past their end. */
export async function listNotices(now = Date.now()): Promise<BellNotice[]> {
  const off = await sandboxOff();
  const { installFailed, marks, notices } = getNoticesStore().store;
  const all: Omit<BellNotice, "seen">[] = notices
    .filter((notice) => !notice.id.startsWith(STUCK_BUILD_PREFIX))
    .map((notice) => ({ ...notice, fromTeam: true }));
  if (installFailed && installFailed.from === app.getVersion()) {
    all.push(installFailedNotice(installFailed));
  }
  if (off === "windows") {
    all.push(windowsSandboxOffNotice());
  } else if (off) {
    all.push(sandboxOffNotice(off));
  }
  if (chromiumSandboxOff()) {
    all.push(browserSandboxOffNotice());
  }
  const slowSince = gpuFallbackAt();
  if (slowSince) {
    all.push(runningSlowlyNotice(slowSince));
  }
  const chatsStoppedAt = workspaceProcessStoppedAt();
  if (chatsStoppedAt) {
    all.push(chatsStoppedNotice(chatsStoppedAt));
  }
  const { diskLow, startedOver } = getNoticesStore().store;
  if (diskLow) {
    all.push(
      diskLow.full === undefined
        ? diskLowNotice(diskLow)
        : diskFullNotice(diskLow.full.at, diskLow.drive),
    );
  }
  if (startedOver) {
    all.push(startedOverNotice(startedOver));
  }
  all.push(...signedOutAccounts().map(signedOutNotice));
  return all
    .filter(
      (notice) =>
        !marks[notice.id]?.dismissedAt &&
        !(notice.endsAt && Date.parse(notice.endsAt) <= now),
    )
    .map((notice) => ({ ...notice, seen: !!marks[notice.id]?.seenAt }))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

/** The service's word that this build is stuck, for the Update pill. */
export function stuckBuildNotice(now = Date.now()) {
  return getNoticesStore()
    .get("notices")
    .find(
      (notice) =>
        notice.id.startsWith(STUCK_BUILD_PREFIX) &&
        !(notice.endsAt && Date.parse(notice.endsAt) <= now),
    );
}

/**
 * The update this computer launched into, for the What's new card at the
 * foot of the sidebar, until it's dismissed. Its id carries when, so the same
 * version installed again after a downgrade is new rather than already
 * dismissed. Only while it's still the build running, so a later downgrade
 * or a simulated bump in development doesn't leave it behind.
 */
export function updateCard(): null | {
  from: string;
  id: string;
  restarted: boolean;
  to: string;
} {
  const { marks, updated } = getNoticesStore().store;
  if (!updated || updated.to !== app.getVersion()) {
    return null;
  }
  const id = updatedNoticeId(updated);
  if (marks[id]?.dismissedAt) {
    return null;
  }
  return {
    from: updated.from,
    id,
    restarted: updated.restarted === true,
    to: updated.to,
  };
}

/** Whether the What's new card was opened or closed in this launch. */
export function updateCardClosedSinceLaunch(): boolean {
  const { marks, updated } = getNoticesStore().store;
  const closedAt = updated && marks[updatedNoticeId(updated)]?.dismissedAt;
  return closedAt !== undefined && closedAt >= Date.parse(LAUNCHED_AT);
}

/**
 * The notice for an install the person asked for that came back on the
 * version it was replacing, which the app makes itself.
 */
function installFailedNotice({
  at,
  from,
  to,
}: NonNullable<NoticesStore["installFailed"]>): Omit<BellNotice, "seen"> {
  return {
    body: `You’re still on version ${from}.`,
    id: `install-failed-${to}-${at}`,
    kind: "update",
    publishedAt: new Date(at).toISOString(),
    severity: "important",
    title: `Version ${to} didn’t install`,
  };
}

/** When this process started, which a notice about this launch is dated by. */
const LAUNCHED_AT = new Date().toISOString();

/**
 * The notice for programs the agent runs having no sandbox on macOS or Linux,
 * which the app makes itself while none holds them. Until the person decides,
 * it is critical: it toasts, stays until closed, and keeps the ?'s dot
 * red. Its id carries the reason, the choice and the build, so a dismissed
 * one comes back with the next update while the cause is still there.
 */
function sandboxOffNotice(
  off: Exclude<SandboxOff, "windows">,
): Omit<BellNotice, "seen"> {
  // Once the person chose to run the programs anyway there is nothing left
  // to decide, so it stays in Help without toasting again.
  const allowed = getMachinePreferences().get("runProgramsWithoutSandbox");
  const copy = SANDBOX_OFF_COPY[allowed ? "allowed" : "refused"];
  return {
    action: { label: "Open Settings", settings: "Permissions" },
    body: copy.notice,
    id: `sandbox-off-${off}-${allowed ? "allowed" : "refused"}-${app.getVersion()}`,
    kind: "security",
    publishedAt: LAUNCHED_AT,
    severity: allowed ? "info" : "critical",
    title: copy.title,
  };
}

/**
 * The notice for programs the agent runs having no sandbox on Windows, where
 * they run anyway. It is critical, so it toasts and stays until closed, and
 * its id carries the build, so a dismissed one comes back with the next
 * update while Windows' sandbox still can't hold them.
 */
function windowsSandboxOffNotice(): Omit<BellNotice, "seen"> {
  return {
    action: { label: "Open Settings", settings: "Permissions" },
    body: WINDOWS_SANDBOX_OFF_COPY.notice,
    id: `sandbox-off-windows-${app.getVersion()}`,
    kind: "security",
    publishedAt: LAUNCHED_AT,
    severity: "critical",
    title: WINDOWS_SANDBOX_OFF_COPY.title,
  };
}

/**
 * The notice for a run that fell back to drawing in software, which stays
 * slow until the app restarts. Critical, so it toasts and stays until closed.
 * It offers the restart alone: the report of it waits in Help until after
 * (`recordSlowdown`).
 */
function runningSlowlyNotice(since: string): Omit<BellNotice, "seen"> {
  return {
    ...(canRelaunch() && { action: { label: "Restart", restart: true } }),
    // copy: jeremy
    body: `Restart ${APP_NAME} to speed it up.`,
    id: `running-slowly-${since}`,
    kind: "slowdown",
    publishedAt: since,
    severity: "critical",
    // copy: jeremy
    title: `${APP_NAME} is running slowly`,
  };
}

/**
 * The notice for a workspace host process that stopped for good this run
 * (`workspaceProcessStoppedAt`): no chat runs until the app restarts.
 * Critical, so it toasts and stays until closed. Its report, if the host
 * crashed, waits in Help (`recordHostCrash`).
 */
function chatsStoppedNotice(since: string): Omit<BellNotice, "seen"> {
  return {
    ...(canRelaunch() && { action: { label: "Restart", restart: true } }),
    body: `${APP_NAME} ran into a problem and can’t continue your chats until it restarts.`,
    id: `chats-stopped-${since}`,
    kind: "slowdown",
    publishedAt: since,
    severity: "critical",
    title: `${APP_NAME} needs to restart`,
  };
}

/**
 * What a report about a condition says the app found, read here at the time
 * of the report, and the fingerprint that makes every report of the same
 * cause one problem.
 */
export async function describeCondition(condition: Condition): Promise<{
  fingerprint: string;
  found: string[];
}> {
  switch (condition) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- one condition so far; the switch takes the next
    case "sandbox-off": {
      const off = (await sandboxOff()) ?? "none";
      return {
        fingerprint: `condition:sandbox-off:${off}`,
        found: [
          `sandboxOff: ${off}`,
          `runProgramsWithoutSandbox: ${String(getMachinePreferences().get("runProgramsWithoutSandbox"))}`,
          ...(process.platform === "linux"
            ? [`appImage: ${String(!!process.env.APPIMAGE)}`]
            : []),
        ],
      };
    }
  }
}

/**
 * The notice for a ChatGPT, Claude or Grok account signed out without the person
 * asking, which the app makes itself. Critical when new chats start on one of
 * its models, so it toasts and stays until closed, since nothing new can be
 * sent until it is fixed; otherwise a dot on the ?, for an account the
 * person may not use any more. Its action lights the account's row in
 * Settings, where signing in again, signing out and every other provider are.
 *
 * Its id carries when, so an account signed out again after the person
 * dismissed the last notice is a notice of its own.
 */
function signedOutNotice({
  at,
  id,
  label,
  type,
}: SignedOutAccount): Omit<BellNotice, "seen"> {
  const name = SIGN_IN_ACCOUNT_NAMES[type];
  const newChatsRunOn = hostConnections()?.newChatsRunOn;
  const isDefault = newChatsRunOn?.id === id;
  const signIn = label ? `Sign in to ${label} again` : "Sign in again";
  return {
    action: { label: "Sign in again", setting: type, settings: "Providers" },
    body: isDefault
      ? `${signIn} to keep using ${newChatsRunOn.model ?? `${name}’s models`}.`
      : `${signIn} to use ${label ? "its" : `${name}’s`} models.`,
    id: `signed-out-${id}-${at.toString()}`,
    kind: "account",
    publishedAt: new Date(at).toISOString(),
    severity: isDefault ? "critical" : "info",
    title: `You’re signed out of ${name}`,
  };
}

/** The accounts signed out without the person asking, first seen first. */
export function signedOutAccounts(): SignedOutAccount[] {
  return Object.entries(getNoticesStore().store.signedOut)
    .map(([id, account]) => ({ ...account, id }))
    .toSorted((a, b) => a.at - b.at);
}

/**
 * Records which accounts of one type are signed out without the person
 * asking, replacing what was recorded for that type. One still signed out
 * keeps when it was first seen, so the same answer again changes nothing and
 * a dismissed notice stays dismissed.
 */
export function noteSignedOut(
  type: SignInAccountType,
  accounts: { id: string; label?: string }[],
): void {
  const held = getNoticesStore().store.signedOut;
  const next = Object.fromEntries(
    Object.entries(held).filter(([, account]) => account.type !== type),
  );
  for (const { id, label } of accounts) {
    next[id] = {
      at: held[id]?.at ?? Date.now(),
      ...(label && { label }),
      type,
    };
  }
  // Compared in one key order, since the entries are rebuilt in another.
  const sorted = (record: typeof held) =>
    JSON.stringify(
      Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)),
    );
  if (sorted(next) !== sorted(held)) {
    getNoticesStore().set("signedOut", next);
  }
}

/**
 * The notice for web pages in the browser running without Chromium's
 * sandbox, which the AppImage starts without where Linux blocks it. Nothing
 * in the app turns it back on, so it says where to get a build that has it,
 * toasts once per build and stays in Help.
 */
function browserSandboxOffNotice(): Omit<BellNotice, "seen"> {
  return {
    action: { label: "Learn more", url: BROWSER_SANDBOX_OFF_URL },
    body: BROWSER_SANDBOX_OFF_COPY.notice,
    id: `browser-sandbox-off-${app.getVersion()}`,
    kind: "security",
    publishedAt: LAUNCHED_AT,
    severity: "important",
    title: BROWSER_SANDBOX_OFF_COPY.title,
  };
}

/**
 * The notice for a workspace folder a launch found with no `.instrument/` in
 * it, which started as a new workspace there. Its id carries when, so a
 * later one is new rather than already dismissed.
 */
function startedOverNotice({
  at,
  path: dir,
}: NonNullable<NoticesStore["startedOver"]>): Omit<BellNotice, "seen"> {
  const { trash } = osConventionsFor(process.platform);
  return {
    body: `${APP_NAME} couldn’t find your chats in “${shownName(dir)}”, so it started fresh there. If you deleted its .instrument folder by mistake, quit ${APP_NAME}, restore the folder from the ${trash}, and open ${APP_NAME} again.`,
    id: `started-over-${at}`,
    kind: "announcement",
    publishedAt: new Date(at).toISOString(),
    severity: "important",
    title: `Your chats weren’t in your ${APP_NAME} folder`,
  };
}

/** What to call a disk: its drive on Windows, where there is often more than one. */
function diskName(drive: string | undefined) {
  return drive ? `${drive} drive` : "disk";
}

/** The request that finds what to delete, and offers to look again each month. */
function diskPrompt(
  state: "almost full" | "filling up",
  drive: string | undefined,
) {
  return `My ${diskName(drive)} is ${state}. Find what's taking up the most space on ${drive ? "it" : "this computer"} and suggest what I could safely remove. Then offer to check it every month and tell me when it's getting full.`;
}

/**
 * A disk the app writes to is low on space. Only a dot on the ? until it is
 * nearly full (`isNearlyOutOfSpace`), when it is a new notice that toasts, so
 * having dismissed the first does not hide it. Each says so once each time the
 * disk runs low, and goes by itself once there is room again: the id carries
 * when it began, so dismissing it holds until then.
 */
function diskLowNotice({
  at,
  drive,
  free,
  nearlyFull,
  total,
}: NonNullable<NoticesStore["diskLow"]>): Omit<BellNotice, "seen"> {
  const storage = osConventionsFor(process.platform).storageSettings;
  const since = nearlyFull ?? at;
  return {
    ...(storage && { action: storage }),
    ask: {
      label: "Find what’s taking up space",
      prompt: diskPrompt("almost full", drive),
    },
    body: `${diskSizeText(free)} of ${diskSizeText(total)} is free. Chats can fail to save files until you free up space.`,
    id: `${nearlyFull === undefined ? "disk-low" : "disk-nearly-full"}-${since}`,
    kind: "disk",
    publishedAt: new Date(since).toISOString(),
    severity: nearlyFull === undefined ? "info" : "important",
    title: `Your ${diskName(drive)} is almost full`,
  };
}

/**
 * A disk the app writes to is full, so nothing it saves is kept: messages,
 * drafts, settings. This one notice says so for all of them. Critical, so it
 * toasts, stays until closed, and goes once there is room. It offers no chat
 * to find what is taking up space, since that chat could not be saved.
 */
function diskFullNotice(
  fullAt: number,
  drive: string | undefined,
): Omit<BellNotice, "seen"> {
  const storage = osConventionsFor(process.platform).storageSettings;
  return {
    ...(storage && { action: storage }),
    body: `${APP_NAME} can’t save your work until you free up space. If you quit before then, you could lose what you just wrote.`,
    id: `disk-full-${fullAt}`,
    kind: "disk",
    publishedAt: new Date(fullAt).toISOString(),
    severity: "critical",
    title: `Your ${diskName(drive)} is full`,
  };
}

/**
 * What a new tab says about a disk over its box, with the request its button
 * writes: Help's own notice while one is almost full, until it is dismissed
 * there, and otherwise that one is filling up, weeks before. Nothing while a
 * disk is full, as the chat could not be saved.
 */
export function newTabDiskNotice() {
  const { diskLow, freeSpace, marks } = getNoticesStore().store;
  if (diskLow) {
    const { ask, body, id, title } = diskLowNotice(diskLow);
    return diskLow.full || marks[id]?.dismissedAt !== undefined || !ask
      ? null
      : { body, id, isInHelp: true, prompt: ask.prompt, title };
  }
  const [lowest] = Object.entries(freeSpace)
    .flatMap(([folder, { filling }]) =>
      filling ? [{ folder, ...filling }] : [],
    )
    .toSorted((a, b) => a.free - b.free);
  if (!lowest) {
    return null;
  }
  const { folder, free, monthAgo, total } = lowest;
  const drive = driveOf({ folder });
  return {
    body: `${diskSizeText(free)} of ${diskSizeText(total)} is free, down from ${diskSizeText(monthAgo)} a month ago.`,
    id: "disk-filling",
    isInHelp: false,
    prompt: diskPrompt("filling up", drive),
    title: `Your ${diskName(drive)} is filling up`,
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** How old a reading is to be called a month ago, in days: near enough to a month to say so, with room for days the app was closed. */
const MONTH_AGO_DAYS = { max: 35, min: 26 };

/** Keeps the day's first reading of each disk, and says which are filling up. */
function noteFreeSpace(disks: readonly DiskSpace[]) {
  const now = Date.now();
  const kept = getNoticesStore().store.freeSpace;
  const next: NoticesStore["freeSpace"] = {};
  for (const [folder, { readings }] of Object.entries(kept)) {
    const recent = readings.filter(
      ({ at }) => now - at <= MONTH_AGO_DAYS.max * DAY_MS,
    );
    if (recent.length > 0) {
      next[folder] = { readings: recent };
    }
  }
  for (const disk of disks) {
    const { free, total } = disk;
    const readings = next[disk.folder]?.readings ?? [];
    const last = readings.at(-1);
    const isRead =
      last && new Date(last.at).toDateString() === new Date(now).toDateString();
    const monthAgo = readings
      .filter(({ at }) => now - at >= MONTH_AGO_DAYS.min * DAY_MS)
      .at(-1)?.free;
    const isFilling =
      monthAgo !== undefined &&
      isFillingUp(disk, {
        monthAgo,
        wasFilling: kept[disk.folder]?.filling !== undefined,
      });
    next[disk.folder] = {
      ...(isFilling && { filling: { free, monthAgo, total } }),
      readings: isRead ? readings : [...readings, { at: now, free }],
    };
  }
  if (!isEqual(next, kept)) {
    getNoticesStore().set("freeSpace", next);
  }
}

/**
 * Records the disks the app writes to as just measured: the lowest one that
 * is low on space, or none once every one has room again. A disk counted
 * low stays low until it has twice the line free (`isLowOnSpace`), and one
 * counted full until it has clearly more than then (`isOutOfSpace`); once
 * nearly full, it counts as that for as long as it is low. With
 * `saveFailed`, the first disk, the one a save just failed on, is full
 * whatever it says.
 */
export function noteDiskSpace(
  disks: readonly DiskSpace[],
  { saveFailed = false } = {},
): void {
  if (!saveFailed) {
    noteFreeSpace(disks);
  }
  const held = getNoticesStore().store.diskLow;
  const low = saveFailed
    ? disks.at(0)
    : disks
        .filter((disk) => isLowOnSpace(disk, held !== undefined))
        .toSorted((a, b) => a.free - b.free)
        .at(0);
  if (low === undefined) {
    if (held) {
      getNoticesStore().delete("diskLow");
    }
    return;
  }
  const isFull = saveFailed || isOutOfSpace(low, held?.full?.free);
  const full = isFull
    ? (held?.full ?? { at: Date.now(), free: low.free })
    : undefined;
  const nearlyFull =
    held?.nearlyFull ??
    (isFull || isNearlyOutOfSpace(low) ? Date.now() : undefined);
  const drive = driveOf(low);
  if (
    held?.free === low.free &&
    held.total === low.total &&
    held.drive === drive &&
    held.full?.at === full?.at &&
    held.nearlyFull === nearlyFull
  ) {
    return;
  }
  getNoticesStore().set("diskLow", {
    at: held?.at ?? Date.now(),
    ...(drive && { drive }),
    free: low.free,
    ...(full && { full }),
    ...(nearlyFull !== undefined && { nearlyFull }),
    total: low.total,
  });
}

/** Records that the launch opened `dir` with no `.instrument/` in it. */
export function noteStartedOver(dir: string): void {
  getNoticesStore().set("startedOver", { at: Date.now(), path: dir });
}

/**
 * Records that this computer launched into a newer build, replacing whatever
 * update it recorded before, so the What's new card shows one at most. One the
 * person has not seen or dismissed yet hands on the version it counted from, so
 * several updates in a row read as one change since the last notes they saw.
 */
export function noteUpdate({
  asked,
  from,
  restarted,
  to,
}: {
  asked?: boolean;
  from: string;
  restarted?: boolean;
  to: string;
}) {
  const { marks, updated } = getNoticesStore().store;
  getNoticesStore().set("updated", {
    asked,
    at: Date.now(),
    from: updatedSince({ from, marks, updated }),
    restarted,
    to,
  });
  getNoticesStore().delete("installFailed");
}

/**
 * The version a new updated notice counts from: the one it replaces counted
 * from, while that one is still unread, else the version just left.
 */
export function updatedSince({
  from,
  marks,
  updated,
}: {
  from: string;
  marks: NoticesStore["marks"];
  updated: NoticesStore["updated"];
}): string {
  if (!updated) {
    return from;
  }
  const read = marks[updatedNoticeId(updated)];
  return read?.seenAt || read?.dismissedAt ? from : updated.from;
}

function updatedNoticeId({ at, to }: { at: number; to: string }) {
  return `updated-${to}-${at}`;
}

/**
 * Records that an install the person asked for relaunched on `from` rather
 * than `to`.
 */
export function noteInstallFailed({ from, to }: { from: string; to: string }) {
  getNoticesStore().set("installFailed", { at: Date.now(), from, to });
}

export function dismissNotice(id: string) {
  mark([id], "dismissedAt");
}

/** Help has shown these, so their dot goes. */
export function markNoticesSeen(ids: string[]) {
  const { marks } = getNoticesStore().store;
  const unseen = ids.filter((id) => !marks[id]?.seenAt);
  if (unseen.length > 0) {
    mark(unseen, "seenAt");
  }
}

/**
 * Whether the window may toast this notice now: it is loud enough, has never
 * been toasted or dismissed, and nothing else has been toasted this launch,
 * which a critical one goes ahead of, as does a disk nearly full, since it
 * can't wait for the next launch. The notices the app makes itself count
 * as the service's do. Saying yes records it, so each notice toasts once,
 * ever.
 */
export async function claimNoticeToast(id: string): Promise<boolean> {
  const notice = (await listNotices()).find((n) => n.id === id);
  const { marks } = getNoticesStore().store;
  if (
    !notice ||
    notice.severity === "info" ||
    (toastedThisLaunch &&
      notice.severity !== "critical" &&
      notice.kind !== "disk") ||
    marks[id]?.toastedAt ||
    marks[id]?.dismissedAt
  ) {
    return false;
  }
  toastedThisLaunch = true;
  mark([id], "toastedAt");
  return true;
}

/**
 * Stamps `key` now on each of these notices' marks, and drops the marks of
 * any notice untouched for six months, which is long gone.
 */
function mark(ids: string[], key: keyof Marks) {
  const store = getNoticesStore();
  const now = Date.now();
  const cutoff = now - FORGET_AFTER_MS;
  const kept = Object.entries(store.get("marks")).filter(([, marks]) =>
    Object.values(marks).some((at) => at > cutoff),
  );
  const marks: Record<string, Marks> = Object.fromEntries(kept);
  for (const id of ids) {
    marks[id] = { ...marks[id], [key]: now };
  }
  store.set("marks", marks);
}
