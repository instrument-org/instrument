import { TrackpadSwipeSchema } from "@/shared/trackpad-swipe";
import { MAC_BRIDGE_FILES, PACKAGED_RESOURCES } from "@instrument-org/shared";
// From `launch`: the iCloud check reaches this file before the window is up,
// where the rest of the workspace package must not load (check-startup-bundle.ts).
import {
  type FinderEntry,
  FinderEntrySchema,
} from "@instrument-org/workspace/launch";
import { app } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { z } from "zod";

/**
 * The Mac bridge, in two halves behind one door, macOS only.
 *
 * - The module (`instrument-mac.node`), loaded into this process, answers what
 *   macOS keys to the app itself: notification permission belongs to the
 *   bundle that shows the notification, so a separate process would be asked
 *   about the wrong app.
 *   It also answers what the file browser asks of every folder it lists,
 *   and what Open With asks of Launch Services, which come too often to
 *   start a process for.
 * - The helper (`instrument-mac`), run as a child, answers about data:
 *   Calendar, Reminders, Contacts. macOS asks on the app's behalf, so a
 *   grant covers both the Calendar, Reminders and Contacts apps' MCP server,
 *   which runs it, and the setup page that asks ahead of them.
 *
 * To add a capability: a block in `FUNCTIONS` (native/mac-helper/addon/
 * addon.m) and its arguments in `MacCalls` here, or a command in the helper
 * (native/mac-helper/Sources); a wrapper here that parses its JSON (`ask`
 * for the module); and a route in rpc/routes/mac.ts where a page asks.
 * Both halves are built by `pnpm build:mac-helper` and land in
 * Resources/bin when packaged.
 */

const BUILD_DIR = path.resolve(
  import.meta.dirname,
  "../../native/mac-helper/.build/bridge",
);

/** A file of the bridge: in the app's resources when packaged, from the build in a checkout. */
function bridgeFile(
  name: (typeof MAC_BRIDGE_FILES)[keyof typeof MAC_BRIDGE_FILES],
): string | undefined {
  if (process.platform !== "darwin") {
    return undefined;
  }
  const file = app.isPackaged
    ? path.join(process.resourcesPath, PACKAGED_RESOURCES.bin, name)
    : path.join(BUILD_DIR, name);
  return existsSync(file) ? file : undefined;
}

/**
 * The helper behind the Calendar, Reminders and Contacts apps, when this
 * build carries it and this Mac can run it: it is built for macOS 14 (Darwin
 * 23), and an older loader refuses it outright.
 */
export function macHelperBinPath(): string | undefined {
  if (Number.parseInt(os.release(), 10) < 23) {
    return undefined;
  }
  return bridgeFile(MAC_BRIDGE_FILES.helper);
}

/**
 * The Mac apps' MCP server, one of the workspace's programs
 * (`electron.vite.config.ts`), which the app runs as Node by its own
 * executable.
 */
export function macAppsServerPath(): string {
  return path.join(app.getAppPath(), "out", "workspace", "mac-apps-server.js");
}

/**
 * The launcher the copier of the workspace's records starts through
 * (`native/mac-helper/records-copier`), which keeps its reads from
 * downloading a file iCloud evicted, when this build carries it.
 */
export function recordsCopierLauncherPath(): string | undefined {
  return bridgeFile(MAC_BRIDGE_FILES.recordsCopier);
}

/**
 * Asks the service syncing a folder to download a file it keeps by name
 * only, without reading it, through the records copier's launcher
 * (`download`); nothing where this build carries none.
 */
export async function requestDownload(file: string): Promise<void> {
  const launcher = recordsCopierLauncherPath();
  if (launcher) {
    await execFileAsync(launcher, ["download", file]);
  }
}

/**
 * The launcher every native command starts through under Seatbelt
 * (`native/mac-helper/seatbelt`), when this build carries it.
 */
export function seatbeltHelperPath(): string | undefined {
  return bridgeFile(MAC_BRIDGE_FILES.seatbelt);
}

/**
 * The module's functions that answer a Promise of JSON (`FUNCTIONS` in
 * addon.m), by their arguments.
 */
interface MacCalls {
  appForBundleId: [bundleId: string];
  appLastOpened: [bundleId: string];
  appWindows: [bundleId: string];
  automationStatus: [bundleId: string, request: string];
  bundleIdentifier: [];
  caseSensitivity: [path: string];
  cloneFile: [from: string, to: string];
  currentPosition: [latitude?: string, longitude?: string];
  defaultApp: [target: string];
  downloadPercent: [path: string];
  deleteNotice: [recordName: string];
  dragFiles: [];
  fileIcon: [path: string, pixels: string];
  finderEntries: [folder: string];
  isUbiquitousItem: [path: string];
  locationAccess: [request: string];
  notificationStatus: [];
  openWithApps: [path: string];
  pasteboardFiles: [];
  postQuietNotification: [
    id: string,
    chat: string,
    title: string,
    subtitle: string,
    body: string,
  ];
  pathOfFileId: [folder: string, fileId: string];
  preventActivation: [windowNumber: number];
  promptOnScreen: [];
  renameExclusive: [from: string, to: string];
  requestNotifications: [];
  resolveAlias: [path: string];
  saveNotice: [recordName: string, fieldsJson: string];
  setFileIcon: [path: string, imageBase64: string];
  startWindowDrag: [windowNumber: number];
  trashItem: [path: string];
  recycleItem: [path: string];
}

type MacAsyncCalls = {
  [Name in keyof MacCalls]: (...args: MacCalls[Name]) => Promise<string>;
};

type MacModule = MacAsyncCalls & {
  isDataless: (path: string) => boolean;
  /** Missing from a module built before it had the call. */
  isOnActiveSpace?: (windowNumber: number) => boolean | undefined;
  /** Missing from a module built before it had the call. */
  setWakeOnlyAreas?: (windowNumber: number, sides: number[]) => boolean;
  /** Missing from a module built before it had the call. */
  watchPresses?: (heard: (json: string) => void) => boolean;
  /** Missing, with the two after it, from a module built before it had the call. */
  watchSwipes?: (heard: (json: string) => void) => void;
  followSwipes?: (windowNumber: number) => boolean;
  refuseSwipe?: (windowNumber: number) => void;
};

/** What a function of the module answers when it could not do what it was asked. */
const FailedSchema = z.object({ error: z.string() });

/** An answer of `schema`'s shape, or the module's error. */
function orFailed<Schema extends z.ZodType>(schema: Schema) {
  return z.union([schema, FailedSchema]);
}

/**
 * Calls one of the module's functions and parses its JSON by `schema`.
 * Undefined off macOS and in a build without the module.
 */
async function ask<Name extends keyof MacCalls, Schema extends z.ZodType>(
  name: Name,
  schema: Schema,
  ...args: MacCalls[Name]
): Promise<undefined | z.output<Schema>> {
  const native = loadModule();
  if (!native) {
    return undefined;
  }
  const calls: MacAsyncCalls = native;
  const call = calls[name];
  return schema.parse(JSON.parse(await call(...args)));
}

/** The Mac's own apps whose data has privacy settings of its own, by bundle id. */
const APP_DATA_KINDS: Record<string, DataKind> = {
  "com.apple.AddressBook": "contacts",
  "com.apple.Music": "music",
  "com.apple.Photos": "photos",
  "com.apple.iCal": "calendars",
  "com.apple.reminders": "reminders",
};

/**
 * Where macOS stands on the app reaching `target`: Calendar, Reminders,
 * Contacts, Photos and Music by their data's privacy settings (the helper), any other app by
 * whether it may be controlled (the module, since the app's own process
 * holds the Apple Events entitlement), and one of the first five too with
 * `automation` (Photos' search). `request` raises the prompt nobody
 * answered yet and waits for the answer. A running app alone is answered
 * for under Automation, so one that is closed is `unknown`, except one
 * asked about with `automation` or `request`, which is opened hidden first
 * unless `opens` is false.
 */
export async function macAppAccess(
  target: { bundleId: string; name: string },
  {
    automation,
    opens,
    request,
  }: { automation?: true; opens?: false; request: boolean },
): Promise<"allowed" | "denied" | "not-asked" | "unknown"> {
  const kind =
    !automation && Object.hasOwn(APP_DATA_KINDS, target.bundleId)
      ? APP_DATA_KINDS[target.bundleId]
      : undefined;
  if (kind !== undefined) {
    const { status } = await dataAccess(kind, { request });
    switch (status) {
      case "allowed":
      case "not-asked":
        return status;
      case "denied":
      case "restricted":
      case "write-only":
        return "denied";
      case "unknown":
      case "unsupported":
        return "unknown";
    }
  }
  let status = await automationStatus(target.bundleId, request);
  if (opens !== false && (automation || request) && status === "not-running") {
    // The call this asks ahead of would open the app anyway; opened hidden
    // and in the background, it takes nobody's focus.
    await execFileAsync("/usr/bin/open", ["-g", "-j", "-b", target.bundleId]);
    for (
      let tries = 0;
      status === "not-running" && tries < LAUNCH_POLLS;
      tries++
    ) {
      await sleep(LAUNCH_POLL_MS);
      status = await automationStatus(target.bundleId, request);
    }
  }
  return status === "not-running" ? "unknown" : status;
}

/** How often, and how many times, an app opened to be asked about is looked for. */
const LAUNCH_POLL_MS = 250;
const LAUNCH_POLLS = 20;

/**
 * The module's answer on whether the app may control `bundleId`; `unknown`
 * in a build without the module.
 */
async function automationStatus(
  bundleId: string,
  request: boolean,
): Promise<"allowed" | "denied" | "not-asked" | "not-running" | "unknown"> {
  const answer = await ask(
    "automationStatus",
    orFailed(
      z.object({
        status: z.enum([
          "allowed",
          "denied",
          "not-asked",
          "not-running",
          "unknown",
        ]),
      }),
    ),
    bundleId,
    request ? "request" : "",
  );
  return answer === undefined || "error" in answer ? "unknown" : answer.status;
}

/**
 * Whether one of macOS's own permission prompts is on screen now, by the
 * window list: what a look macOS holds is waiting on. False in a build
 * without the module.
 */
export async function macosPromptOnScreen(): Promise<boolean> {
  const answer = await ask(
    "promptOnScreen",
    orFailed(z.object({ onScreen: z.boolean() })),
  );
  return answer !== undefined && "onScreen" in answer && answer.onScreen;
}

const FrameSchema = z.object({
  height: z.number(),
  width: z.number(),
  x: z.number(),
  y: z.number(),
});

/** Where an app stands on screen: whether it is the app in front, and its windows front to back. */
export type MacAppWindows = {
  inFront: boolean;
  running: boolean;
  windows: z.output<typeof FrameSchema>[];
};

/**
 * Where the app with `bundleId` stands on screen now, by the window list,
 * which names a window's owner and frame with no permission asked. Frames
 * are in the points Electron places its own windows by. Undefined in a build
 * without the module.
 */
export async function macAppWindows(
  bundleId: string,
): Promise<MacAppWindows | undefined> {
  const answer = await ask(
    "appWindows",
    orFailed(
      z.object({
        inFront: z.boolean(),
        running: z.boolean(),
        windows: z.array(FrameSchema),
      }),
    ),
    bundleId,
  );
  return answer === undefined || "error" in answer ? undefined : answer;
}

/**
 * Lets one of the app's own windows take a click while another app stays in
 * front, which Electron's panel type alone does not do: a click on a panel
 * still brings the app forward. `windowNumber` is the window's number in the
 * window server, the middle part of `BrowserWindow.getMediaSourceId()`.
 * False where it did not take: a build without the module, or a macOS
 * without the call it makes.
 */
export async function macPreventActivation(
  windowNumber: number,
): Promise<boolean> {
  const answer = await ask(
    "preventActivation",
    orFailed(z.object({ applied: z.boolean() })),
    windowNumber,
  );
  return answer !== undefined && "applied" in answer && answer.applied;
}

/**
 * Moves one of the app's windows, named by its window number, with the
 * pointer while the press that asked is held, as its title bar would. False
 * where it did not start: a build without the module, or a press already
 * let go.
 */
export async function macStartWindowDrag(
  windowNumber: number,
): Promise<boolean> {
  const answer = await ask(
    "startWindowDrag",
    z.object({ started: z.boolean() }),
    windowNumber,
  );
  return answer?.started ?? false;
}

/**
 * Whether one of the app's windows, named by its window number (the middle
 * part of `BrowserWindow.getMediaSourceId()`), is on the Space the person is
 * looking at, or for one not on screen, would be once shown. Answered at
 * once. Undefined off macOS, in a build without the module or one built
 * before it had the call, and for a number naming no window of the app.
 */
export function macIsOnActiveSpace(windowNumber: number): boolean | undefined {
  return loadModule()?.isOnActiveSpace?.(windowNumber);
}

/**
 * Says where a click that brings one of the app's windows forward goes no
 * further (a website, a chat, an open dialog), from the window's top left in
 * its own pixels. The window is named by its window number;
 * anywhere else it presses what is under it (`acceptFirstMouse`). Answers
 * whether it could: false where Chromium's page view goes by another name.
 * Undefined off macOS, in a build without the module or one built before it
 * had the call.
 */
export function macSetWakeOnlyAreas(
  windowNumber: number,
  areas: { height: number; width: number; x: number; y: number }[],
): boolean | undefined {
  return loadModule()?.setWakeOnlyAreas?.(
    windowNumber,
    areas.flatMap(({ height, width, x, y }) => [x, y, width, height]),
  );
}

let macModule: MacModule | null | undefined;

/**
 * The files on the clipboard, every one the Finder's Copy put there, by
 * path. Undefined off macOS and in a build without the module, where the
 * caller reads the clipboard another way.
 */
export async function pasteboardFiles(): Promise<string[] | undefined> {
  return (await ask("pasteboardFiles", PathsSchema))?.paths;
}

const PathsSchema = z.object({ paths: z.array(z.string()) });

/**
 * The files of the drag in the air, by path, which a page is told only once
 * they are let go. Undefined off macOS and in a build without the module.
 */
export async function dragFiles(): Promise<string[] | undefined> {
  return (await ask("dragFiles", PathsSchema))?.paths;
}

/**
 * Renames `from` to `to` only if nothing is at `to`, in one step the disk
 * makes (`renamex_np` with RENAME_EXCL); fails with an error whose `code`
 * is Node's errno name (`EEXIST` for a name taken). False off macOS, in a
 * build without the module, and on a disk that has no such rename (exFAT,
 * some network shares), where the caller renames another way.
 */
export async function renameExclusive(
  from: string,
  to: string,
): Promise<boolean> {
  const answer = await ask(
    "renameExclusive",
    z.union([
      z.object({ renamed: z.literal(true) }),
      z.object({ code: z.string(), error: z.string() }),
    ]),
    from,
    to,
  );
  if (
    answer === undefined ||
    ("error" in answer && answer.code === "ENOTSUP")
  ) {
    return false;
  }
  if ("error" in answer) {
    throw Object.assign(new Error(`${answer.error}: ${to}`), {
      code: answer.code,
    });
  }
  return true;
}

/**
 * Clones a file to a name nothing is at, in no longer for a large one, which
 * Node's own clone flag does not do on macOS. The clone has the original's
 * permissions and none of its flags, extended attributes or dates, as a copy
 * by Node has. False, with nothing left at `to`, wherever that could not be
 * done: another disk or one that cannot clone, off macOS and in a build
 * without the module. The caller copies it then.
 */
export async function cloneFile(from: string, to: string): Promise<boolean> {
  const answer = await ask(
    "cloneFile",
    orFailed(z.object({ cloned: z.literal(true) })),
    from,
    to,
  );
  return answer !== undefined && !("error" in answer);
}

/**
 * Whether the disk under `folder` tells names apart by case, as the disk
 * itself says. Undefined off macOS, in a build without the module, and for
 * a disk that does not say.
 */
export async function caseSensitivity(
  folder: string,
): Promise<boolean | undefined> {
  const answer = await ask(
    "caseSensitivity",
    orFailed(z.object({ caseSensitive: z.boolean() })),
    folder,
  );
  return answer === undefined || "error" in answer
    ? undefined
    : answer.caseSensitive;
}

/**
 * Where the file with an id (its inode number) is now, on the disk `folder`
 * is on. Undefined when it has been deleted, off macOS, on a disk that finds
 * no file by its id, and in a build without the module or without the call.
 */
export async function pathOfFileId(
  folder: string,
  fileId: string,
): Promise<string | undefined> {
  if (!loadModule()?.pathOfFileId) {
    return undefined;
  }
  const answer = await ask(
    "pathOfFileId",
    orFailed(z.object({ path: z.string() })),
    folder,
    fileId,
  );
  return answer === undefined || "error" in answer ? undefined : answer.path;
}

/**
 * How much of a file iCloud is downloading is here, 0 to 100, as Spotlight
 * says. Undefined off macOS, in a build without the module or without the
 * call, and for a file Spotlight says nothing of (one another cloud service
 * keeps).
 */
export async function downloadPercent(
  file: string,
): Promise<number | undefined> {
  try {
    const answer = await ask(
      "downloadPercent",
      orFailed(z.object({ percent: z.number().nullable() })),
      file,
    );
    return answer === undefined || "error" in answer || answer.percent === null
      ? undefined
      : answer.percent;
  } catch {
    // A module built before it had the call.
    return undefined;
  }
}

/**
 * Whether iCloud keeps `target` in step, as the system says
 * (`NSURLIsUbiquitousItemKey`), asked of the path alone. Undefined off
 * macOS, in a build without the module or without the call, and where the
 * system does not say.
 */
export async function isUbiquitousItem(
  target: string,
): Promise<boolean | undefined> {
  try {
    const answer = await ask(
      "isUbiquitousItem",
      orFailed(z.object({ ubiquitous: z.boolean() })),
      target,
    );
    return answer === undefined || "error" in answer
      ? undefined
      : answer.ubiquitous;
  } catch {
    // A module built before it had the call.
    return undefined;
  }
}

/**
 * Moves a thing to the Trash and answers where it landed, or null when the
 * system does not say. Undefined off macOS and in a build without the
 * module, where the caller trashes another way.
 */
export async function trashItem(
  at: string,
): Promise<null | string | undefined> {
  const answer = await ask(
    "trashItem",
    z.union([
      z.object({ trashed: z.string().nullable() }),
      FailedSchema.extend({
        code: z.number().optional(),
        domain: z.string().optional(),
      }),
    ]),
    at,
  );
  if (answer === undefined) {
    return undefined;
  }
  if ("error" in answer) {
    throw answer.domain === "NSCocoaErrorDomain" &&
      answer.code === NS_FILE_WRITE_NO_PERMISSION
      ? new TrashNoPermissionError(answer.error)
      : new Error(answer.error);
  }
  return answer.trashed;
}

/**
 * Moves a thing to the Trash through NSWorkspace, which takes a file iCloud
 * Drive keeps where `trashItem` is refused, and answers where it landed:
 * null where the system does not say. Undefined off macOS and in a build
 * without the module.
 */
export async function recycleItem(
  at: string,
): Promise<null | string | undefined> {
  const answer = await ask(
    "recycleItem",
    orFailed(z.object({ trashed: z.string().nullable() })),
    at,
  );
  if (answer === undefined) {
    return undefined;
  }
  if ("error" in answer) {
    throw new Error(answer.error);
  }
  return answer.trashed;
}

/** NSFileWriteNoPermissionError, in NSCocoaErrorDomain. */
const NS_FILE_WRITE_NO_PERMISSION = 513;

/**
 * The Mac's own call refused a move to the Trash for want of permission,
 * as it does for a file iCloud Drive keeps (Desktop and Documents while
 * iCloud syncs them) though the file itself is open to the app.
 * `recycleItem` still moves it.
 */
export class TrashNoPermissionError extends Error {
  override name = "TrashNoPermissionError";
}

/**
 * The Mac's own module (`instrument-mac.node`) this process loads, for the
 * workspace's host process to load too. Undefined off macOS and in a build
 * without it.
 */
export function macModulePath(): string | undefined {
  return bridgeFile(MAC_BRIDGE_FILES.module);
}

function loadModule(): MacModule | null {
  if (macModule === undefined) {
    const file = macModulePath();
    // `as`: a native module's exports are untyped; the shape is FUNCTIONS in
    // addon.m, and every answer is parsed by `ask` before it is trusted.
    macModule = file
      ? (createRequire(import.meta.url)(file) as MacModule)
      : null;
  }
  return macModule;
}

/**
 * The identifier macOS files this app's settings under: the build's own in a
 * packaged app, the dev Electron clone's own (`com.github.Electron.…`) in a
 * development run.
 * Undefined off macOS and in a build without the module.
 */
export async function bundleIdentifier(): Promise<string | undefined> {
  return (
    await ask("bundleIdentifier", z.object({ bundleId: z.string().optional() }))
  )?.bundleId;
}

const NotificationStatusSchema = z.object({
  /** Whether banners show, when the user has allowed them at all. */
  alerts: z.boolean().optional(),
  status: z.enum([
    "allowed",
    "denied",
    "not-asked",
    "provisional",
    "unknown",
    "unsupported",
  ]),
});

export type NotificationStatus = z.output<typeof NotificationStatusSchema>;

/**
 * What the prompt answered in a development build that stands in for macOS
 * (`INSTRUMENT_NOTIFICATION_ANSWER`), which the status then reports.
 */
let devNotificationAnswer: "allowed" | "denied" | undefined;

/**
 * Whether a development build has put the request to macOS itself, after
 * which macOS's own status is the answer, not `INSTRUMENT_NOTIFICATION_STATUS`.
 */
let devAskedMacOS = false;

/**
 * How a development build's prompt answers in place of macOS, beside
 * `INSTRUMENT_NOTIFICATION_STATUS`: `allowed`, `denied`, or `clicked`,
 * which is allowed with the test notification clicked as soon as it shows.
 */
export function devNotificationOverride():
  | "allowed"
  | "clicked"
  | "denied"
  | undefined {
  const answer = z
    .enum(["allowed", "clicked", "denied"])
    .safeParse(process.env.INSTRUMENT_NOTIFICATION_ANSWER);
  return !app.isPackaged && answer.success ? answer.data : undefined;
}

/**
 * Where the user stands on notifications: never asked, allowed, denied.
 * `unsupported` off macOS, in a build without the module, and in a dev run
 * that is not an app bundle. A development build takes
 * `INSTRUMENT_NOTIFICATION_STATUS` in its place, so a scenario can set what
 * macOS would say, until it puts the request to macOS itself.
 */
export async function notificationStatus(): Promise<NotificationStatus> {
  const override = NotificationStatusSchema.shape.status.safeParse(
    process.env.INSTRUMENT_NOTIFICATION_STATUS,
  );
  if (!app.isPackaged && override.success && !devAskedMacOS) {
    return { status: devNotificationAnswer ?? override.data };
  }
  return (
    (await ask("notificationStatus", NotificationStatusSchema)) ?? {
      status: "unsupported",
    }
  );
}

/**
 * Asks macOS to let the app notify: the system's prompt when nobody has
 * answered it, the standing answer otherwise. A refusal macOS gives without
 * asking anyone (an unsigned build, notifications managed by a profile) is
 * an answer too, with its reason, not an error: the page that asked has
 * something to say about it.
 */
export async function requestNotifications(): Promise<{
  error?: string;
  granted: boolean;
}> {
  const devAnswer = devNotificationOverride();
  if (devAnswer !== undefined) {
    devNotificationAnswer = devAnswer === "denied" ? "denied" : "allowed";
    return { granted: devNotificationAnswer === "allowed" };
  }
  if (!loadModule()) {
    return { granted: false };
  }
  devAskedMacOS = true;
  const answer = await ask(
    "requestNotifications",
    orFailed(z.object({ granted: z.boolean() })),
  );
  if (answer === undefined) {
    return { granted: false };
  }
  return "error" in answer ? { error: answer.error, granted: false } : answer;
}

let devLocationAsked = false;

/**
 * Whether the Mac lets the app use its location, for a page that asks for it.
 * With `request`, macOS asks the person first when nobody has answered, and
 * the answer waits for theirs. `unsupported` where macOS would show no
 * prompt: off macOS and in a build without the module. In a development
 * build, `INSTRUMENT_LOCATION_ANSWER` answers in macOS's place where it is set:
 * `allowed-on-ask` is not asked until something asks.
 */
export async function locationAccess({
  request,
}: {
  request: boolean;
}): Promise<"allowed" | "denied" | "not-asked" | "unsupported"> {
  const dev = z
    .enum(["allowed", "allowed-on-ask", "denied"])
    .safeParse(process.env.INSTRUMENT_LOCATION_ANSWER);
  if (!app.isPackaged && dev.success) {
    if (dev.data !== "allowed-on-ask") {
      return dev.data;
    }
    devLocationAsked ||= request;
    return devLocationAsked ? "allowed" : "not-asked";
  }
  const answer = await ask(
    "locationAccess",
    orFailed(z.object({ status: z.enum(["allowed", "denied", "not-asked"]) })),
    request ? "request" : "",
  );
  return answer === undefined || "error" in answer
    ? "unsupported"
    : answer.status;
}

/**
 * Where the Mac is, by its own location services, and the place Apple names
 * there: undefined where macOS does not already let the app have it, which
 * this never asks for, or finds none. A development build is wherever
 * `INSTRUMENT_LOCATION_AT` says ("38.7139,-9.1394") where it is set.
 */
export async function currentPosition() {
  const at = app.isPackaged
    ? undefined
    : process.env.INSTRUMENT_LOCATION_AT?.split(",");
  const answer = await ask(
    "currentPosition",
    orFailed(
      z.object({
        accuracyMeters: z.number(),
        city: z.string().optional(),
        country: z.string().optional(),
        latitude: z.number(),
        longitude: z.number(),
        region: z.string().optional(),
        timezone: z.string().optional(),
      }),
    ),
    ...(at?.length === 2 ? ([at[0], at[1]] as const) : ([] as const)),
  );
  return answer === undefined || "error" in answer ? undefined : answer;
}

export type DataKind =
  | "calendars"
  | "contacts"
  | "music"
  | "photos"
  | "reminders";

const DataAccessSchema = z.object({
  status: z.enum([
    "allowed",
    "denied",
    "not-asked",
    "restricted",
    "unknown",
    "unsupported",
    "write-only",
  ]),
});

export type DataAccess = z.output<typeof DataAccessSchema>;

const execFileAsync = promisify(execFile);

/**
 * Where the user stands on one kind of the Mac's data, read by the helper;
 * with `request`, the system's prompt is raised when nobody has answered it.
 */
export async function dataAccess(
  kind: DataKind,
  { request = false }: { request?: boolean } = {},
): Promise<DataAccess> {
  const helper = macHelperBinPath();
  if (helper === undefined) {
    return { status: "unsupported" };
  }
  const { stdout } = await execFileAsync(
    helper,
    ["access", kind, ...(request ? ["--request"] : [])],
    // Long enough for a person to read the prompt and answer it.
    { timeout: 5 * 60_000 },
  );
  return DataAccessSchema.parse(JSON.parse(stdout));
}

/**
 * The folders under Favorites in the Finder's sidebar, in its order, read by
 * the helper without a permission. Nothing in a build without the helper.
 */
export async function finderFavorites(): Promise<string[] | undefined> {
  const helper = macHelperBinPath();
  if (helper === undefined) {
    return undefined;
  }
  const { stdout } = await execFileAsync(helper, ["finder-favorites"], {
    timeout: 10_000,
  });
  return z.object({ folders: z.string().array() }).parse(JSON.parse(stdout))
    .folders;
}

/**
 * Apple's Photos picker, from the helper, in a window over the app: the
 * person chooses any number of photos and videos, and copies of them are
 * written into `folder`. Takes no Photos permission. Answers the copies, in
 * the order chosen, none when the person cancels; undefined in a build
 * without the helper.
 */
export async function pickPhotos({
  folder,
  title,
}: {
  folder: string;
  title: string;
}): Promise<{ name: string; path: string }[] | undefined> {
  const helper = macHelperBinPath();
  if (helper === undefined) {
    return undefined;
  }
  const { stdout } = await execFileAsync(
    helper,
    ["pick-photos", "--to", folder, "--title", title],
    // As long as a person may take to choose, and to copy long videos.
    { maxBuffer: 16 * 1024 * 1024, timeout: 60 * 60_000 },
  );
  return z
    .object({
      files: z.array(z.object({ name: z.string(), path: z.string() })),
    })
    .parse(JSON.parse(stdout)).files;
}

/**
 * The system's print dialog for a PDF or picture, run by the helper in its
 * own process: Chromium's runs app-modal and stops every window until it
 * closes. A PDF prints at its own size unless `fit`; a picture is always
 * fitted to the paper. Undefined in a build without the helper.
 */
export async function printWithHelper({
  file,
  fit = false,
  title,
}: {
  file: string;
  fit?: boolean;
  title: string;
}): Promise<"canceled" | "printed" | undefined> {
  const helper = macHelperBinPath();
  if (helper === undefined) {
    return undefined;
  }
  // The helper reads an argument starting with -- as an option.
  const shownTitle = title.replace(/^-+/, "").trim() || path.basename(file);
  try {
    const { stdout } = await execFileAsync(
      helper,
      [
        "print",
        "--file",
        file,
        "--title",
        shownTitle,
        ...(fit ? ["--fit"] : []),
      ],
      // As long as a person may take to set up a print.
      { timeout: 60 * 60_000 },
    );
    return z
      .object({ result: z.enum(["canceled", "printed"]) })
      .parse(JSON.parse(stdout)).result;
  } catch (error) {
    // The helper's reason, a sentence on stderr, in place of the command line.
    const { stderr } = z
      .object({ stderr: z.string() })
      .catch({ stderr: "" })
      .parse(error);
    throw stderr.trim() ? new Error(stderr.trim(), { cause: error }) : error;
  }
}

/**
 * What the Finder knows about a folder's entries beyond what `stat` says:
 * packages, hidden extensions, hidden entries and aliases. Nothing off macOS
 * or in a build without the module, which leaves the listing as `stat` has it.
 */
export async function finderEntries(folder: string): Promise<FinderEntry[]> {
  const answer = await ask(
    "finderEntries",
    orFailed(z.object({ entries: FinderEntrySchema.array() })),
    folder,
  );
  if (answer === undefined) {
    return [];
  }
  if ("error" in answer) {
    throw new Error(answer.error);
  }
  return answer.entries;
}

/**
 * The icon the Finder draws for a path, as a PNG `pixels` wide: an app's own
 * icon, a document's by its type. Null off macOS, in a build without the
 * module, or when nothing is at the path.
 */
export async function fileIcon(
  filePath: string,
  pixels: number,
): Promise<Buffer | null> {
  const answer = await ask(
    "fileIcon",
    orFailed(z.object({ png: z.string() })),
    filePath,
    String(pixels),
  );
  return answer === undefined || "error" in answer
    ? null
    : Buffer.from(answer.png, "base64");
}

/**
 * Where a Finder alias leads, without signing in to a server or mounting a
 * volume to find out. Undefined for a path that is not an alias, an alias
 * that leads nowhere, and off macOS.
 */
export async function resolveAlias(
  filePath: string,
): Promise<string | undefined> {
  const answer = await ask(
    "resolveAlias",
    orFailed(z.object({ path: z.string() })),
    filePath,
  );
  return answer === undefined || "error" in answer ? undefined : answer.path;
}

const AppSchema = z.object({
  appName: z.string(),
  appPath: z.string(),
  bundleId: z.string(),
});

/**
 * The app the system opens `target` with, a path or a URL with a scheme (an
 * https URL names the default browser): its path, display name and bundle
 * id. Null when no app opens it, off macOS, and in a build without the
 * module.
 */
export async function defaultApp(
  target: string,
): Promise<null | z.output<typeof AppSchema>> {
  const answer = await ask(
    "defaultApp",
    orFailed(z.object({ app: AppSchema.optional() })),
    target,
  );
  return answer === undefined || "error" in answer
    ? null
    : (answer.app ?? null);
}

/**
 * Every app Launch Services offers to open the file at `filePath` with, in
 * its order, each with whether it is a background agent (no window to open
 * into), and the path of the one it opens the file with by default, empty
 * when there is none. Undefined off macOS and in a build without the module.
 */
export async function openWithApps(filePath: string): Promise<
  | undefined
  | {
      apps: (z.output<typeof AppSchema> & { background: boolean })[];
      defaultPath: string;
    }
> {
  const answer = await ask(
    "openWithApps",
    orFailed(
      z.object({
        apps: z.array(AppSchema.extend({ background: z.boolean() })),
        defaultPath: z.string(),
      }),
    ),
    filePath,
  );
  if (answer !== undefined && "error" in answer) {
    throw new Error(answer.error);
  }
  return answer;
}

/**
 * Where Launch Services finds the app with `bundleId`, from its database
 * alone, so no app is opened and nothing asks for permission. Undefined when
 * no such app is installed, off macOS, and in a build without the module.
 */
export async function appForBundleId(
  bundleId: string,
): Promise<string | undefined> {
  const answer = await ask(
    "appForBundleId",
    z.object({ appPath: z.string().optional() }),
    bundleId,
  );
  return answer?.appPath;
}

/**
 * When the app with `bundleId` was last opened, in epoch milliseconds, by
 * the date Spotlight keeps with it, or now while it runs; nothing asks for
 * permission. Undefined when macOS has no date for it, off macOS, and in a
 * build without the module.
 */
export async function appLastOpened(
  bundleId: string,
): Promise<number | undefined> {
  const answer = await ask(
    "appLastOpened",
    z.object({ openedAt: z.number().optional() }),
    bundleId,
  );
  return answer?.openedAt;
}

/**
 * Gives a folder a custom icon, as the Finder's Get Info does, from image
 * data NSImage reads (SVG included). False off macOS and in a build without
 * the module; fails when the image can't be read or the icon set.
 */
export async function setFileIcon(
  filePath: string,
  image: Buffer,
): Promise<boolean> {
  const answer = await ask(
    "setFileIcon",
    orFailed(z.object({ set: z.literal(true) })),
    filePath,
    image.toString("base64"),
  );
  if (answer !== undefined && "error" in answer) {
    throw new Error(`${answer.error}: ${filePath}`);
  }
  return answer !== undefined;
}

/**
 * Whether the file at `filePath` is on this computer by name only, its
 * contents kept by a cloud service (its `SF_DATALESS` flag), read without
 * downloading it, at once. False off macOS, in a build without the module,
 * and for a file that can't be read.
 */
export function isDataless(filePath: string): boolean {
  return loadModule()?.isDataless(filePath) ?? false;
}

/**
 * Puts a notification straight in Notification Center, with no banner and no
 * sound while the app is not active. Clicks on it reach the objects
 * `Notification.getHistory` answers, and it outlives the app's quit. False
 * off macOS and in a build without the module.
 */
export async function postQuietNotification({
  body = "",
  chat,
  id,
  subtitle = "",
  title,
}: {
  body?: string;
  chat: string;
  id: string;
  subtitle?: string;
  title: string;
}): Promise<boolean> {
  const answer = await ask(
    "postQuietNotification",
    orFailed(z.object({ posted: z.literal(true) })),
    id,
    chat,
    title,
    subtitle,
    body,
  );
  if (answer !== undefined && "error" in answer) {
    throw new Error(answer.error);
  }
  return answer !== undefined;
}

const SavedNoticeSchema = z.union([
  /** The save or the delete went through. */
  z.object({ saved: z.literal(true) }),
  /** This build may not use CloudKit, so no notice ever saves. */
  z.object({ unavailable: z.literal(true) }),
  FailedSchema,
]);

/** Deletes the notice saved under a name, which has the phone take it down. */
export async function deleteNotice(
  recordName: string,
): Promise<z.output<typeof SavedNoticeSchema>> {
  return (
    (await ask("deleteNotice", SavedNoticeSchema, recordName)) ?? {
      unavailable: true,
    }
  );
}

/**
 * Saves a notice to the person's own CloudKit database, over any of the same
 * name. Unavailable off macOS and in a build not signed for CloudKit: a
 * development run, a preview.
 */
export async function saveNotice(
  recordName: string,
  fields: Record<string, string>,
): Promise<z.output<typeof SavedNoticeSchema>> {
  return (
    (await ask(
      "saveNotice",
      SavedNoticeSchema,
      recordName,
      JSON.stringify(fields),
    )) ?? { unavailable: true }
  );
}

const PressSchema = z.object({
  at: z.number(),
  isFront: z.boolean(),
  /** It only brought the window forward (`macSetWakeOnlyAreas`). */
  isWakeOnly: z.boolean(),
  view: z.string(),
  windowNumber: z.number(),
  x: z.number(),
  y: z.number(),
});

/**
 * Hears each press of the main button on a window of the app as macOS gives
 * it to the app, before Chromium sees it, for as long as the app runs. Hears
 * nothing off macOS and in a build without the module.
 */
export function watchPresses(
  heard: (press: z.output<typeof PressSchema>) => void,
): void {
  loadModule()?.watchPresses?.((json) => {
    const press = PressSchema.safeParse(JSON.parse(json));
    if (press.success) {
      heard(press.data);
    }
  });
}

const SwipeOverWindowSchema = TrackpadSwipeSchema.extend({
  windowNumber: z.number(),
});

/**
 * Hears each step of a two-finger swipe over a window `followSwipes` was told
 * of, for as long as the app runs. Hears nothing off macOS and in a build
 * without the module.
 */
export function watchSwipes(
  heard: (swipe: z.output<typeof SwipeOverWindowSchema>) => void,
): void {
  loadModule()?.watchSwipes?.((json) => {
    const swipe = SwipeOverWindowSchema.safeParse(JSON.parse(json));
    if (swipe.success) {
      heard(swipe.data);
    }
  });
}

/**
 * Watches for swipes on what a window, named by its window number, shows, and
 * answers whether it could: false where Chromium's page view goes by another
 * name or has no place for a recognizer. Undefined off macOS and in a build
 * without the module.
 */
export function followSwipes(windowNumber: number): boolean | undefined {
  return loadModule()?.followSwipes?.(windowNumber);
}

/** Ends the swipe under way over a window, and gives its scrolling back to the page. */
export function refuseSwipe(windowNumber: number): void {
  loadModule()?.refuseSwipe?.(windowNumber);
}
