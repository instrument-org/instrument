import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { APP_NAME } from "@instrument-org/shared";
import { DefenseInDepthBox } from "just-bash";

import {
  type Asker,
  type AskingCall,
  macosRefusalNote,
  recordAsk,
} from "../chat/asks";
import { listFolder } from "../chat/folder-look";
import { pathIsWithin } from "../path-is-within";
import {
  isOtherAppsContainer,
  macosKeepsOut,
  macosPrivateNote,
} from "./account-can-write";
import { type MacApp } from "./apps";
import { macosAccess } from "./macos-access";
import { macosLastAllowed, recordMacosAllowed } from "./macos-allowed";
import { reachedByPermission } from "./macos-permission-apps";
import { ABOVE_REPLY_BOX } from "../screen-words";
import {
  appleAppFolderOf,
  appleAppFoldersIn,
  isMessagesAttachments,
} from "./ask-target";

/**
 * How often the window list is read while a look macOS may be asking about
 * waits. A look that answers sooner asks nothing of it.
 */
const PROMPT_POLL_MS = 250;

/**
 * The folders in the home folder macOS asks the person about before the app
 * reads inside them: Desktop, Documents, Downloads and iCloud Drive's. None
 * off macOS.
 */
export function macosGuardedHomeFolders({
  home = os.homedir(),
  platform = process.platform,
}: { home?: string; platform?: NodeJS.Platform } = {}): string[] {
  return platform === "darwin"
    ? ["Desktop", "Documents", "Downloads", "Library/Mobile Documents"].map(
        (name) => nodePath.posix.join(home, name),
      )
    : [];
}

/**
 * The folder macOS asks the person about when the app reaches `hostPath`,
 * which the person can then open to the app from its folder panel or System
 * Settings: Desktop, Documents, Downloads, iCloud Drive, or a disk under
 * `/Volumes`. None elsewhere, and none off macOS.
 */
export function macosGuardedRoot(
  hostPath: string,
  {
    home = os.homedir(),
    platform = process.platform,
  }: { home?: string; platform?: NodeJS.Platform } = {},
): string | undefined {
  if (platform !== "darwin") {
    return undefined;
  }
  const roots = macosGuardedHomeFolders({ home, platform });
  const root = roots.find(
    (candidate) =>
      hostPath === candidate || hostPath.startsWith(`${candidate}/`),
  );
  return root ?? /^\/Volumes\/[^/]+/.exec(hostPath)?.[0];
}

/**
 * Whether a walk from `hostPath` can meet a folder in the home folder macOS
 * guards: one it is in, or one below it. A native program that opens one
 * waits behind macOS's prompt with nothing in the chat saying so.
 */
export function walkMeetsMacosGuarded(hostPath: string): boolean {
  return macosGuardedHomeFolders().some(
    (guarded) =>
      pathIsWithin(hostPath, guarded) || pathIsWithin(guarded, hostPath),
  );
}

/**
 * What macOS last answered for each folder it guards, by that folder, as the
 * app's own looks and reads found. Asking it fresh would raise its prompt
 * for a folder nobody answered yet, so a page that only shows the status
 * reads this instead.
 */
const folderAnswers = new Map<string, "allowed" | "denied">();

/**
 * Set in the bash worker, whose shell meets macOS's answers but holds
 * neither the chat's cards that windows watch, the answers Settings reads,
 * nor the window list: each goes to the main thread instead.
 */
let forward:
  | {
      folderAnswer: (hostPath: string, answer: "allowed" | "denied") => void;
      unwatch: (id: string) => void;
      watch: (id: string, asker: Asker, root: string) => void;
    }
  | undefined;

export function setMacosForwarder(next: NonNullable<typeof forward>): void {
  forward = next;
}

/**
 * Whether one of macOS's own permission prompts is on screen: a window of
 * UserNotificationCenter, the process that draws them, which the window
 * list names without the screen recording permission. False where it can't
 * be told (off macOS, a build without the Mac module).
 */
async function promptOnScreen(): Promise<boolean> {
  const check = macosAccess().macosPromptOnScreen;
  return check === undefined ? false : check().catch(() => false);
}

/**
 * Watches for macOS's prompt for as long as `pending` waits, and runs
 * `onAsking` once if it shows: what a look into a folder macOS guards, or a
 * question to macOS about an app, is then waiting on. Resolves whether it
 * showed. Only the prompt on screen counts, never how long the wait takes,
 * so a slow disk or a folder still downloading raises nothing.
 */
export async function watchMacosPrompt(
  pending: Promise<unknown>,
  onAsking: () => Promise<void>,
): Promise<boolean> {
  let settled = false;
  const done = pending.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  while (!settled) {
    await Promise.race([done, sleep(PROMPT_POLL_MS)]);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by the prompt's settling while these were awaited
    if (!settled && (await promptOnScreen()) && !settled) {
      await onAsking();
      return true;
    }
  }
  return false;
}

/**
 * Watches, while a command's look into `root` waits, for macOS's prompt
 * about it, and raises the chat's card saying macOS is asking the person
 * once the prompt shows. The returned stop is called when the look settles.
 * `command` is the command's own signal, which ends the watch too, where the
 * caller has it.
 */
export function watchForMacosAsking(
  asker: Asker,
  root: string,
  command?: AbortSignal,
): () => void {
  if (forward) {
    const id = randomUUID();
    forward.watch(id, asker, root);
    return () => {
      forward?.unwatch(id);
    };
  }
  const look = new AbortController();
  const signal = command
    ? AbortSignal.any([look.signal, command])
    : look.signal;
  if (signal.aborted) {
    return () => {};
  }
  const pending = new Promise<void>((resolve) => {
    signal.addEventListener(
      "abort",
      () => {
        resolve();
      },
      { once: true },
    );
  });
  // A command's look runs where just-bash keeps timers from being set, and
  // the watch sets the app's own.
  void DefenseInDepthBox.runTrustedAsync(() =>
    watchMacosPrompt(pending, async () => {
      await recordAsk({ ...asker, signal, waits: true }, "folder", root, {
        allowed: "allowed",
        status: "macos-asking",
      });
    }),
  ).catch(() => {});
  return () => {
    look.abort();
  };
}

/** Records what a look or read inside `hostPath` learned of macOS's answer. */
export function noteMacosFolderAnswer(
  hostPath: string,
  answer: "allowed" | "denied",
): void {
  if (forward) {
    forward.folderAnswer(hostPath, answer);
    return;
  }
  const root = macosGuardedRoot(hostPath);
  if (root !== undefined) {
    folderAnswers.set(root, answer);
  }
}

/** The folders macOS guards that it last refused the app, by that folder. */
export function macosRefusedFolders(): string[] {
  return [...folderAnswers]
    .filter(([, answer]) => answer === "denied")
    .map(([root]) => root);
}

/**
 * The card a folder macOS refused takes: one the person can open from the
 * card (another app's container and the folders of `appleAppFolderOf` among
 * them), or another of Apple's own (Mail's folder, an Apple app's container),
 * whose card offers no way in.
 */
export function macosRefusalStatus(
  hostPath: string,
): "macos-private" | "macos-refused" {
  return macosGuardedRoot(hostPath) !== undefined ||
    isOtherAppsContainer(hostPath) ||
    appleAppFolderOf(hostPath) !== undefined
    ? "macos-refused"
    : "macos-private";
}

/**
 * Whether macOS keeps the app out of `hostPath` with no way for the person
 * to let it in, so no card asks for it: Apple's own apps' storage, the
 * Shortcuts library, the Trash.
 */
export function isMacosPrivate(hostPath: string): boolean {
  return (
    macosRefusalStatus(hostPath) === "macos-private" && macosKeepsOut(hostPath)
  );
}

/**
 * What the agent reads about a path the person's rules allow that macOS
 * refused: the folder to ask for, or that no card opens it.
 */
export function macosRefusedNote(hostPath: string, shown: string): string {
  return isMacosPrivate(hostPath)
    ? macosPrivateNote(hostPath, shown)
    : macosRefusalNote(shown);
}

/**
 * Where to look to tell whether macOS lets the app into `folder`: a
 * sandboxed app's container lists to anyone, and macOS guards the `Data`
 * folder in it.
 */
function containerData(folder: string): string {
  const data = nodePath.posix.join(folder, "Data");
  return /\/Library\/Containers\/[^/]+$/.test(folder) && existsSync(data)
    ? data
    : folder;
}

/**
 * A look inside `folder` as the app, which waits as long as macOS is asking
 * the person about it: `onAsking` runs once when macOS's prompt shows while
 * a look into a folder macOS guards waits, and the look still settles on
 * the person's answer.
 */
export async function lookAsTheApp(
  folder: string,
  onAsking: () => Promise<void>,
): ReturnType<typeof listFolder> {
  const look = listFolder(containerData(folder)).then((looked) => {
    if (looked === "open" || looked === "system") {
      noteMacosFolderAnswer(folder, looked === "open" ? "allowed" : "denied");
    }
    return looked;
  });
  if (macosGuardedRoot(folder) === undefined) {
    return look;
  }
  // Waited on too, so a card the prompt raised is never marked asking
  // after the answer already settled it.
  const watched = watchMacosPrompt(look, onAsking);
  const looked = await look;
  await watched;
  return looked;
}

/**
 * Raises the chat's card for what macOS says about `app`, which the
 * person's rules already allow, when it keeps the app out: refused, with
 * the way to the setting, or not asked yet, which the card has macOS ask
 * beside it. `automation` asks about controlling the app, which an app
 * whose data macOS guards apart from that needs for its scripts (Photos'
 * search, sending in Messages). Answers the card's id and what the
 * agent is told instead of running into it, or undefined when macOS lets
 * the app in or can't say.
 */
export async function macosAppCard(
  asker: AskingCall,
  app: MacApp,
  {
    automation,
    known,
  }: { automation?: true; known?: "denied" | "not-asked" } = {},
): Promise<{ askId: string; message: string } | undefined> {
  // A command asks this while its script runs, where just-bash keeps
  // timers from being set; asking macOS sets the app's own.
  const macStatus =
    known ??
    (await DefenseInDepthBox.runTrustedAsync(() =>
      macAppStatus(app, { automation }),
    ));
  if (macStatus !== "denied" && macStatus !== "not-asked") {
    return undefined;
  }
  const askId = await recordAsk(asker, "app", app.name, {
    allowed: "allowed",
    automation,
    status: macStatus === "denied" ? "macos-refused" : "macos-asking",
  });
  // What macOS keeps the app from, and what the card opens to let it.
  const [keeps, uses, setting] = automation
    ? [
        `from controlling ${app.name},`,
        `controls ${app.name}`,
        "Automation in System Settings",
      ]
    : [`out of ${app.name},`, `uses ${app.name}`, "the setting"];
  return {
    askId,
    message:
      macStatus === "denied"
        ? `macOS itself keeps ${APP_NAME} ${keeps} not the person's settings. They now see a card ${ABOVE_REPLY_BOX} that opens ${setting}, and their answer wakes you, so stop here.`
        : `macOS asks the person before ${APP_NAME} first ${uses}. They now see a card ${ABOVE_REPLY_BOX}, beside the system's prompt, and their answer wakes you, so stop here.`,
  };
}

/**
 * How long a call waits for the person to answer macOS's prompt about an
 * app, after which its card is what they answer.
 */
const ANSWER_WAIT_MS = 60_000;

/**
 * Lets a call that needs `app` through once macOS does. Where macOS never
 * asked the person, its prompt goes up now and the call waits for the
 * answer, a minute at most and never past `waitMs`: a yes answers
 * undefined, and the call goes on. Refused, or not answered in that time,
 * raises the card `macosAppCard` does, and the call is not to be made. A
 * call stopped while it waits throws, whatever they answer after.
 */
export async function macosAppGate(
  asker: AskingCall,
  app: MacApp,
  { automation, waitMs }: { automation?: true; waitMs: number },
): Promise<{ askId: string; message: string } | undefined> {
  // A command waits here while its script runs, where just-bash keeps
  // timers from being set; these are the app's own.
  const status = await DefenseInDepthBox.runTrustedAsync(async () => {
    const found = await macAppStatus(app, { automation });
    if (found !== "not-asked" || waitMs <= 0) {
      return found;
    }
    const answered = new AbortController();
    try {
      return await Promise.race([
        macAppStatus(app, { automation, request: true }),
        sleep(Math.min(ANSWER_WAIT_MS, waitMs), found, {
          signal: asker.signal
            ? AbortSignal.any([asker.signal, answered.signal])
            : answered.signal,
        }),
      ]);
    } finally {
      answered.abort();
    }
  });
  asker.signal?.throwIfAborted();
  return status === "denied" || status === "not-asked"
    ? macosAppCard(asker, app, { automation, known: status })
    : undefined;
}

/**
 * Raises the chat's card for the folder `app` keeps its data in, which macOS
 * keeps the app out of: choosing the folder from the card is what opens it.
 * It opens to the app's own reader alone, and gives the chat no folder.
 */
export async function macosAppFolderCard(
  asker: AskingCall,
  app: MacApp,
  folder: string,
): Promise<{ askId: string; message: string }> {
  const askId = await recordAsk(asker, "folder", folder, {
    allowed: "allowed",
    status: "macos-refused",
  });
  const data = isMessagesAttachments(folder)
    ? "the photos and files of its conversations"
    : "its data";
  return {
    askId,
    message: `macOS itself keeps ${APP_NAME} out of the folder ${app.name} stores ${data} in, not the person's settings. They now see a card ${ABOVE_REPLY_BOX} that lets them choose it, and their answer wakes you, so stop here.`,
  };
}

/** The folder `app` keeps its data in and its tools read, where it is one of `appleAppFoldersIn`. */
export function folderOfApp(app: MacApp) {
  return appleAppFoldersIn(os.homedir()).find(
    (folder) => folder.app.bundleId === app.bundleId,
  );
}

/**
 * What macOS last said about each app in this run, by bundle id, and apart
 * from it about controlling an app whose data has a setting of its own, for
 * when it can't say now. A yes is kept past the run too (`macosLastAllowed`).
 */
const lastAnswers = new Map<string, "allowed" | "denied">();

type MacosAnswer = "allowed" | "denied" | "not-asked" | "unknown";

/**
 * Where macOS stood on each app the last time it was looked at without
 * asking, by bundle id, for readers that run often (every list of apps,
 * every chat's turn). Every answer noted replaces it, and
 * `lookAgainAtMacApps` reads each one again.
 */
const looks = new Map<string, { app: MacApp; status: Promise<MacosAnswer> }>();

function answerKey(app: MacApp, automation: true | undefined): string {
  return automation ? `${app.bundleId} automation` : app.bundleId;
}

/** Records what a command just learned of macOS's answer for `app`. */
export function noteMacAppAnswer(
  app: MacApp,
  answer: "allowed" | "denied",
  { automation }: { automation?: true } = {},
): void {
  const key = answerKey(app, automation);
  if (lastAnswers.get(key) !== answer) {
    lastAnswers.set(key, answer);
    recordMacosAllowed(key, answer === "allowed");
  }
  if (!automation) {
    looks.set(app.bundleId, { app, status: Promise.resolve(answer) });
  }
}

/**
 * Where macOS stands on the app reaching `app` (`macAppStatus`), asking
 * nothing: what was last found, looked at now when it never was.
 */
export function lookedAtMacAppStatus(app: MacApp): Promise<MacosAnswer> {
  const known = looks.get(app.bundleId);
  return known === undefined ? lookAgainAtMacApp(app) : known.status;
}

/** Where macOS stands on the app reaching `app` now, asking nothing, which readers of the last look then find. */
export function lookAgainAtMacApp(app: MacApp): Promise<MacosAnswer> {
  const status = macAppStatus(app);
  looks.set(app.bundleId, { app, status });
  return status;
}

/**
 * Looks again at every app looked at before, since macOS says nothing when
 * its settings change: answers whether any answer moved. A reader meanwhile
 * gets the answer from before.
 */
export async function lookAgainAtMacApps(): Promise<boolean> {
  const moved = await Promise.all(
    [...looks.values()].map(async ({ app, status }) => {
      const [before, now] = await Promise.all([status, macAppStatus(app)]);
      looks.set(app.bundleId, { app, status: Promise.resolve(now) });
      return before !== now;
    }),
  );
  return moved.includes(true);
}

/**
 * What macOS is asking the person now, by app and what of it, so a second
 * ask for the same (a call, its card, the app's page) waits on that answer.
 */
const requests = new Map<string, Promise<MacosAnswer>>();

/**
 * How long asking macOS where it stands on an app is waited for while its
 * prompt isn't on screen, after which macOS reads as not saying. A prompt
 * is told by its window, never by this.
 */
const MACOS_STATUS_PATIENCE_MS = 10_000;

/**
 * Where macOS stands on the app reaching `app`, or the last answer seen
 * when macOS can't say now (an app it answers for only while it runs).
 * `request` raises the system's prompt when nobody has answered it, and
 * waits for their answer. `automation` asks about controlling an app whose
 * data macOS guards apart from that (Photos, Messages), in place of the data.
 * An app whose data is in a folder (`folderOfApp`) is told by a look inside
 * it, which raises no prompt: refused there reads as not asked, since only
 * the person choosing the folder opens it. `opens: false` leaves an app that
 * isn't running closed, and then answers with no refusal seen before, which
 * the person may have taken back since.
 */
export async function macAppStatus(
  app: MacApp,
  {
    automation,
    opens,
    request = false,
  }: { automation?: true; opens?: false; request?: boolean } = {},
): Promise<MacosAnswer> {
  const access = macosAccess().macAppAccess;
  if (access === undefined) {
    return "unknown";
  }
  if (automation === undefined) {
    const folder = folderOfApp(app);
    if (folder !== undefined) {
      const looked = await listFolder(folder.path);
      return looked === "open"
        ? "allowed"
        : looked === "system"
          ? "not-asked"
          : "unknown";
    }
    if (!reachedByPermission(app)) {
      return "unknown";
    }
  }
  const key = answerKey(app, automation);
  // Only these two fields: a bundled app's entry holds functions, which can't
  // cross to main, and a call that can't cross reads as macOS not saying.
  const ask = () =>
    access(
      { bundleId: app.bundleId, name: app.name },
      { automation, ...(opens === false && { opens }), request },
    ).catch(() => "unknown" as const);
  const asked = request ? (requests.get(key) ?? ask()) : ask();
  if (request) {
    requests.set(key, asked);
    void asked.then(() => {
      requests.delete(key);
    });
  }
  let said: MacosAnswer | undefined;
  void asked.then((answered) => {
    said = answered;
  });
  // macOS holds a check that asks nothing for as long as its own prompt for
  // the app is up, so one waiting while that prompt is on screen is it.
  const answer = request
    ? await asked
    : await Promise.race([
        asked,
        new Promise<"not-asked">((resolve) => {
          void watchMacosPrompt(asked, async () => {
            resolve("not-asked");
          });
        }),
        sleep(MACOS_STATUS_PATIENCE_MS).then(() => "unknown" as const),
      ]);
  if (answer === "allowed" || answer === "denied") {
    noteMacAppAnswer(app, answer, { automation });
  }
  // Said by macOS itself: a prompt on screen can be about another app.
  if (said === "not-asked") {
    lastAnswers.delete(key);
    recordMacosAllowed(key, false);
  }
  if (answer !== "unknown") {
    return answer;
  }
  const last =
    lastAnswers.get(key) ??
    ((await macosLastAllowed(key)) ? "allowed" : undefined);
  return last === undefined || (opens === false && last === "denied")
    ? "unknown"
    : last;
}
