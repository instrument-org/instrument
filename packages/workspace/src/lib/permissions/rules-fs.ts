import { shownName, APP_NAME } from "@instrument-org/shared";
import { DefenseInDepthBox, type IFileSystem } from "just-bash";
import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import nodePath from "node:path";

import { FOLDER_VARIABLES } from "../../constants";
import {
  canonicalizeThroughMissing,
  hostPathWithin,
  withoutDataVolume,
} from "../host-path";
import {
  accountCanWrite,
  lockedNote,
  macosPrivateNote,
  systemOwnedNote,
} from "./account-can-write";
import { askFirstNote } from "../chat/asks";
import { listFolder } from "../chat/folder-look";
import {
  isMacosPrivate,
  macosGuardedRoot,
  macosRefusedNote,
  noteMacosFolderAnswer,
  watchForMacosAsking,
} from "./macos";
import { isClosedDiskRoot } from "../disk-root";
import {
  folderToAskFor,
  holdsAppData,
  newHomeFolder,
  openFolder,
  type Reach,
  reachOf,
  type Rules,
} from "./rules";
import { PERMISSION_LEVEL_WORDS } from "../screen-words";
import { APP_COMMAND } from "../../model-text/commands/app-command";
import { TOOL_NAMES } from "../../tools/name";
import { PERMISSIONS_UNREAD, PERMISSIONS_UNREAD_WHY } from "./permissions-file";
import { placePaths } from "./places";
import { recordUsedPath } from "../shell-commands/command-runs";

/**
 * What the agent reads when the rules keep it from a path, naming the folder
 * to ask for where the person can open it: the one answer for the shell's own
 * commands, the file tools, and the commands that check their operands. `spell` turns a host path into the
 * path the agent uses, which the note quotes as a JSON string, so a name
 * that reads as words to the agent (one taken from a download or an
 * archive) stays a name. Undefined where the path is open.
 */
export function ruleRefusal({
  asks = true,
  hostPath: given,
  isDirectory,
  onDisk = false,
  op,
  reach: decided,
  rules,
  spell,
}: {
  /**
   * Whether the note says what to ask for. A walk that passes a closed
   * folder on its way is not after it.
   */
  asks?: boolean;
  hostPath: string;
  /**
   * Whether the path names a folder, which a card can ask for by itself.
   * Read from the disk where left out, so only a caller whose folder is
   * still to be made says.
   */
  isDirectory?: boolean;
  /**
   * Whether the card asks for a folder already on disk: the nearest one
   * holding the folder it would name. A path outside every folder the shell
   * reaches is opened by mounting what the card allows, which needs a
   * folder to mount.
   */
  onDisk?: boolean;
  op: "list" | "read" | "write";
  /** What the rules make of the path, where the caller decided it already. */
  reach?: Reach;
  rules: Rules;
  spell: (hostPath: string) => string;
}): string | undefined {
  const hostPath = withoutDataVolume(given);
  const reach = decided ?? reachOf(rules, hostPath, op);
  if (reach.level === "allow") {
    return undefined;
  }
  const shown = (shownPath: string) => JSON.stringify(spell(shownPath));
  if (reach.level === "never") {
    return closedNote(reach, shown(hostPath));
  }
  if (isMacosPrivate(hostPath)) {
    return macosPrivateNote(hostPath, shown(hostPath));
  }
  if (op === "write" && !accountCanWrite(hostPath)) {
    return systemOwnedNote(shown(hostPath));
  }
  const asked = askableFolder({
    hostPath,
    isDirectory: isDirectory ?? isFolderOnDisk(hostPath),
    onDisk,
    rule: reach.rule,
    rules,
    shown,
  });
  if ("refusal" in asked) {
    return asked.refusal;
  }
  if (!asks || !rules.asker) {
    return `${shown(hostPath)} needs the person's yes first.`;
  }
  return askFirstNote(shown(hostPath), shown(asked.folder));
}

function isFolderOnDisk(hostPath: string): boolean {
  try {
    return statSync(hostPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The folder a card opens to reach `hostPath`, or why no card can: the home
 * folder, a disk's root, and a folder holding the app's own data beyond a
 * workspace's `.instrument/` are never asked for whole. `onDisk` takes the nearest folder that exists.
 * A file directly in the home folder is asked for alone (`file`), and a
 * folder there that the card would otherwise pass over is asked for itself.
 * One that is not there is refused, and so is anything in it: no card names
 * a path that does not exist, which could be a file or a folder. Where the
 * agent may make a folder by that name itself (`newHomeFolder`), the refusal
 * says so.
 */
function askableFolder({
  hostPath,
  isDirectory,
  onDisk,
  rule,
  rules,
  shown,
}: {
  hostPath: string;
  isDirectory: boolean;
  onDisk: boolean;
  rule: Reach["rule"];
  rules: Rules;
  shown: (hostPath: string) => string;
}): { file?: true; folder: string } | { refusal: string; why: string } {
  let folder = folderToAskFor({ hostPath, isDirectory, rule, rules });
  while (onDisk && !existsSync(folder) && folder !== nodePath.dirname(folder)) {
    folder = nodePath.dirname(folder);
  }
  // A yes can't open a folder this account can't change (one macOS keeps
  // read-only, as it does the folder of every app's iCloud folder), so the
  // card names the first folder on the way down to the path that it can.
  const deepest = isDirectory ? hostPath : nodePath.dirname(hostPath);
  while (folder !== deepest && existsSync(folder) && !accountCanWrite(folder)) {
    const next = nodePath.relative(folder, deepest).split(nodePath.sep)[0];
    if (next === undefined || next === "" || next === "..") {
      break;
    }
    folder = nodePath.join(folder, next);
  }
  // The home folder or the disk whole is never the thing to ask for. A path
  // directly in the home folder is asked for itself.
  const inHome = hostPathWithin(rules.home, hostPath);
  if (inHome === "/") {
    return {
      refusal: homeRefusal(rules.home, shown),
      why: `${APP_NAME} never asks for your whole home folder or a whole disk.`,
    };
  }
  const [, topName] = inHome?.split("/") ?? [];
  if (topName !== undefined) {
    const top = nodePath.join(rules.home, topName);
    if (!existsSync(top)) {
      return {
        refusal: `${shown(top)} does not exist, so no card can ask for it. List ${shown(rules.home)} to check the name. ${
          newHomeFolder(rules, top)
            ? `For something new, make a folder in ${shown(rules.home)} with \`mkdir\`, which needs no yes, and work in it.`
            : "Nothing new can go there: work in your work folder or in a folder the person already has."
        }`,
        why: "That file or folder doesn’t exist.",
      };
    }
    if (folder === rules.home && top === hostPath) {
      return statSync(hostPath).isDirectory()
        ? { folder: hostPath }
        : { file: true, folder: hostPath };
    }
  }
  if (folder === rules.home || isClosedDiskRoot(folder)) {
    return {
      refusal: `${shown(hostPath)} is directly in ${shown(folder)}, which can't be asked for whole. Work in your work folder, or a folder the person names.`,
      why: `${APP_NAME} never asks for your whole home folder or a whole disk.`,
    };
  }
  // A folder holding a workspace's .instrument/ is the person's (their
  // Documents, a folder they picked) and is asked for like any other: the
  // deeper rule keeps the data closed under a yes. One holding the app's
  // other data (Application Support, AppData) holds every other app's too.
  if (holdsAppData(rules, folder, { beyondWorkspaces: true })) {
    return {
      refusal: `${shown(hostPath)} is in ${shown(folder)}, which holds ${APP_NAME}'s own data, so it can't be asked for whole. Work in your work folder, or a folder the person names.`,
      why: `That folder has ${APP_NAME}'s own data in it.`,
    };
  }
  return { folder };
}

/**
 * What `ask_permission` makes of a folder the agent asks for by `hostPath`:
 * open already, the folder its card asks for, or why no card can. A folder
 * {@link ruleRefusal} tells the agent to ask for is one this asks for.
 */
export function folderAsk({
  hostPath,
  rules,
  shown,
}: {
  hostPath: string;
  rules: Rules;
  shown: (hostPath: string) => string;
}):
  | { allowed: true }
  | { allowed: false; file?: true; folder: string }
  | { inSettings?: boolean; refusal: string; why?: string } {
  const reach = reachOf(rules, hostPath, "write");
  if (reach.level === "allow") {
    return { allowed: true };
  }
  if (reach.level === "never") {
    return {
      ...closedWhy(reach),
      refusal: closedNote(reach, shown(hostPath)),
    };
  }
  if (isMacosPrivate(hostPath)) {
    return {
      refusal: macosPrivateNote(hostPath, shown(hostPath)),
      why: "Your Mac keeps this folder private. You can attach the file instead.",
    };
  }
  if (!accountCanWrite(hostPath)) {
    return {
      refusal: systemOwnedNote(shown(hostPath)),
      why: "Only an administrator can change this folder.",
    };
  }
  const asked = askableFolder({
    hostPath,
    // A path that is not there yet is a folder to be made.
    isDirectory: !existsSync(hostPath) || statSync(hostPath).isDirectory(),
    onDisk: true,
    rule: reach.rule,
    rules,
    shown,
  });
  return "refusal" in asked ? asked : { allowed: false, ...asked };
}

/**
 * What the agent reads when it asks for the home folder itself: what it
 * already reaches there, and the folders in it that ask, named as the
 * places on this computer are.
 */
function homeRefusal(
  home: string,
  shown: (hostPath: string) => string,
): string {
  const asking = (["documents", "desktop", "downloads"] as const).flatMap(
    (id) => placePaths(home).find((place) => place.id === id)?.paths ?? [],
  );
  const examples = asking.map(shown);
  const last = examples.pop();
  const named =
    last === undefined
      ? ""
      : `, such as ${examples.length > 0 ? `${examples.join(", ")} or ${last}` : last}`;
  return `${shown(home)} is the home folder, which can't be asked for whole. You can already list it and read the files directly in it; to change one of those files, ask for that file. To look inside one of its folders that asks first${named}, ask for that one. If none of them is likely, call ${TOOL_NAMES.pickFiles}.`;
}

/**
 * Why the rules keep a folder closed, said to the person in the agent's
 * refused ask: {@link closedNote}'s reasons in their words, and whether a
 * setting of theirs is the reason. Empty for a path named by a second name,
 * which says nothing to them.
 */
function closedWhy(reach: Reach): { inSettings?: true; why?: string } {
  const rule = reach.rule;
  if (reach.unread) {
    return { inSettings: true, why: PERMISSIONS_UNREAD_WHY };
  }
  if (reach.stream) {
    return {};
  }
  if (rule?.appData) {
    return { why: `That's where ${APP_NAME} keeps its own data.` };
  }
  if (rule?.appleApp) {
    return {
      why: `Chats can only read this through ${rule.appleApp.name} in Apps.`,
    };
  }
  if (rule?.denied) {
    return { why: "You said not now to this folder in this chat." };
  }
  if (rule?.level === "readOnly") {
    return { why: "This folder is read-only here." };
  }
  if (rule?.source === "system" && rule.level === "never") {
    return {
      why: `That file runs every time you log in, so ${APP_NAME} never changes it.`,
    };
  }
  // The home folder's own name is the account's, which nobody calls it by.
  const name = rule && rule.path !== homedir() ? shownName(rule.path) : "";
  return {
    inSettings: true,
    why: `${name === "" ? "This folder" : name} is set to ${PERMISSION_LEVEL_WORDS.never} in Settings.`,
  };
}

/**
 * What the agent reads about a path the rules never open to it this way,
 * by why: the person's rules can't be read, a path through an NTFS stream, the person's not now in this chat, a folder only read, a file
 * that runs when they log in, or a place closed in Settings. Only the last
 * is something a setting changes, so only it sends the person there.
 */
export function closedNote(reach: Reach, shown: string): string {
  if (reach.unread) {
    return `${shown} is closed: ${PERMISSIONS_UNREAD}`;
  }
  if (reach.stream) {
    return `${shown} names a file or folder by one of its streams (the part after a ":"), a second name no rule opens. Use its own path.`;
  }
  const rule = reach.rule;
  if (rule?.appData) {
    return `${shown} is ${APP_NAME}'s own data, which no command reads or changes; don't look for another way in. Your work folder ($${FOLDER_VARIABLES.work}) and their Files folder ($${FOLDER_VARIABLES.files}) stay open to you, and a file the person sent is read where they keep it.`;
  }
  if (rule?.appleApp) {
    const { name, server } = rule.appleApp;
    return `${shown} is in the folder ${name} keeps its data in, which no command reads or changes, whatever the person's settings; don't look for another way in. The ${name} app is the way to what is in it: \`${APP_COMMAND.name} tools ${server}\` lists what it can do, and \`${TOOL_NAMES.connectApp}\` asks the person to connect it where it isn't connected. For a file in there the app can't give you, ask the person to attach it.`;
  }
  if (rule?.denied) {
    return `${shown}: the person said not now to this folder in this chat. Don't look for another way in.`;
  }
  if (rule?.level === "readOnly") {
    return `${shown} is read-only. Copy what you need out of it and change the copy.`;
  }
  if (rule?.source === "system" && rule.level === "never") {
    return `${shown} runs every time the person logs in or opens a terminal, so it is never changed for them, whatever their settings. They can add a line to it themselves.`;
  }
  return `${shown} is marked ${PERMISSION_LEVEL_WORDS.never} in Settings › Permissions. Only they can change that setting. Don't look for another way in.`;
}

/**
 * How many folders the command running now has listed, shared by every
 * folder's filesystem in one shell, which starts it over as each command
 * starts. The first is the folder the command was asked to list; a later
 * one is a walk passing through, which is told of no folder to ask for
 * at every closed one it meets.
 */
export interface Listings {
  count: number;
  /** Whether the first was in a folder listed to the shell alone. */
  startedShellListed?: boolean;
}

/** Whether `mkdir` was asked to make the folders on the way too. */
function isRecursive(options: unknown): boolean {
  return (
    typeof options === "object" &&
    options !== null &&
    "recursive" in options &&
    options.recursive === true
  );
}

/** The hidden entries directly in a folder, as host paths; none when it can't be read. */
async function hiddenEntriesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder))
      .filter((name) => name.startsWith("."))
      .map((name) => nodePath.join(folder, name));
  } catch {
    return [];
  }
}

/**
 * Wrap a folder mount so the rules decide what in it the agent may read and
 * change. File contents are reads and listings are lists, which a listed
 * place allows; stat and exists answer, so a listing of the folder around a
 * closed one still shows it. Paths arrive
 * already resolved and relative to the mount, as `MountableFs` routes them.
 */
export function rulesFs({
  delegate,
  followsLinks = false,
  grantMade,
  hostRoot,
  listings = { count: 0 },
  onRefusal,
  rules,
  spell,
}: {
  delegate: IFileSystem;
  /**
   * Whether the delegate follows a symlink to wherever it leads, so the
   * rules are asked of where a path really is as well as of the path.
   */
  followsLinks?: boolean;
  /**
   * Grants the chat a new folder it made directly in the home folder, which
   * `mkdir` then makes with no card (`newHomeFolder`). Absent, it is refused.
   */
  grantMade?: (folder: string) => Promise<void>;
  hostRoot: string;
  listings?: Listings;
  /**
   * Hears each refusal, since an error that crosses just-bash's sanitizer
   * loses its path and the agent would never learn which one was refused.
   */
  onRefusal?: (refusal: string) => void;
  rules: Rules;
  spell: (hostPath: string) => string;
}): IFileSystem {
  const given = (mountPath: string) => nodePath.join(hostRoot, mountPath);
  /** The path, and where it really leads when that is somewhere else. */
  const hostsOf = (mountPath: string): string[] => {
    const host = given(mountPath);
    const real = followsLinks ? canonicalizeThroughMissing(host) : null;
    return real === null || real === host ? [host] : [host, real];
  };
  const check = (
    op: "list" | "read" | "write",
    syscall: string,
    mountPath: string,
    asks = true,
  ) => {
    const shown = spell(given(mountPath));
    for (const hostPath of hostsOf(mountPath)) {
      const refusal = ruleRefusal({
        asks,
        hostPath,
        isDirectory: syscall === "mkdir" ? true : undefined,
        op,
        rules,
        spell,
      });
      if (refusal) {
        // The refusal goes beside the command's output, whole; inside the
        // error some commands would print it a second time, with its paths
        // sanitized away.
        onRefusal?.(refusal);
        throw Object.assign(
          new Error(`EACCES: permission denied, ${syscall} '${shown}'`),
          { code: "EACCES" },
        );
      }
    }
  };
  /**
   * Makes the new folder directly in the home folder that `mkdir` of
   * `mountPath` starts with, where the chat may, and opens it to the chat.
   * It is made alone, so one the person makes at the same moment fails as
   * already there rather than being opened.
   */
  const makeHomeFolder = async (mountPath: string, recursive: boolean) => {
    const folder = grantMade && newHomeFolder(rules, given(mountPath));
    if (!grantMade || folder === undefined) {
      return "none";
    }
    const isAll = hostPathWithin(folder, given(mountPath)) === "/";
    const inMount = hostPathWithin(hostRoot, folder);
    if (inMount === null || (!isAll && !recursive)) {
      return "none";
    }
    await delegate.mkdir(inMount);
    await DefenseInDepthBox.runTrustedAsync(() => grantMade(folder));
    openFolder(rules, folder);
    return isAll ? "all" : "start";
  };
  /** Refuses `syscall` on `shown` when the rules keep `heldPath`, inside it, from `op`. */
  const refuseKept = (
    op: "read" | "write",
    syscall: string,
    heldPath: string,
    shown: string,
  ) => {
    const refusal = ruleRefusal({
      asks: false,
      hostPath: heldPath,
      op,
      rules,
      spell,
    });
    if (refusal) {
      onRefusal?.(refusal);
      throw Object.assign(
        new Error(`EACCES: permission denied, ${syscall} '${shown}'`),
        { code: "EACCES" },
      );
    }
  };
  /**
   * Refuses a delete, move or copy of a folder when something in it is
   * kept from the agent (the workspace's `.instrument/`, a folder closed in
   * Settings) for `op`: the delegate takes the whole tree on disk without
   * asking the rules about anything inside it.
   */
  const checkNothingKeptWithin = async (
    op: "read" | "write",
    syscall: string,
    mountPath: string,
  ) => {
    const shown = spell(given(mountPath));
    for (const hostPath of hostsOf(mountPath)) {
      for (const rule of rules.rules) {
        const inside = hostPathWithin(hostPath, rule.path);
        if (inside === null || (inside === "/" && !rule.dotEntries)) {
          continue;
        }
        const held = rule.dotEntries
          ? await hiddenEntriesIn(rule.path)
          : existsSync(rule.path)
            ? [rule.path]
            : [];
        for (const heldPath of held) {
          refuseKept(op, syscall, heldPath, shown);
        }
      }
    }
  };
  /**
   * Refuses a copy or move of the folder `source` onto `target` when
   * something in it would land in a place inside `target` that is kept from
   * the agent, there yet or not: the delegate writes the whole tree without
   * asking the rules about anything inside it.
   */
  const checkNothingLandsKept = async (
    syscall: string,
    source: string,
    target: string,
  ) => {
    const shown = spell(given(target));
    for (const hostTarget of hostsOf(target)) {
      for (const rule of rules.rules) {
        const inside = hostPathWithin(hostTarget, rule.path);
        if (inside === null || (inside === "/" && !rule.dotEntries)) {
          continue;
        }
        const from = nodePath.join(given(source), inside);
        const landing = rule.dotEntries
          ? (await hiddenEntriesIn(from)).map((entry) =>
              nodePath.join(rule.path, nodePath.basename(entry)),
            )
          : existsSync(from)
            ? [rule.path]
            : [];
        for (const heldPath of landing) {
          refuseKept("write", syscall, heldPath, shown);
        }
      }
    }
  };
  const reads = new Set([
    "readFile",
    "readFileBuffer",
    "readFileBytes",
    "readlink",
  ]);
  // Every method that changes the filesystem, by the name just-bash gives it.
  // `createExclusive` is the one that does not read as a write: it is what
  // `mktemp` names its file with, so leaving it out let an entry be made
  // wherever the rules close, with no card and no refusal. A method added to
  // the interface and not to this set falls through unchecked, which is why
  // the list is of the whole interface rather than of what we expect.
  const writes = new Set([
    "appendFile",
    "chmod",
    "createExclusive",
    "mkdir",
    "rm",
    "utimes",
    "writeFile",
  ]);
  return new Proxy(delegate, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver);
      if (typeof key !== "string" || typeof value !== "function") {
        return value;
      }
      const call = (...args: unknown[]): unknown =>
        Reflect.apply(value, target, args);
      // What the rules allowed and macOS refused anyway: the system's own
      // privacy settings, which the agent hears of beside the bare error so
      // it asks for the folder instead of guessing at what blocked it. One
      // that waits in a folder macOS guards is macOS asking the person, which
      // the chat's card says while it waits, rather than a quiet stall.
      const macosRefused = async (
        mountPath: string,
        run: () => unknown,
        {
          isListing = false,
          isRead = true,
        }: { isListing?: boolean; isRead?: boolean } = {},
      ) => {
        const pending = Promise.resolve().then(run);
        // A listing is what waits on macOS's prompt for its folder, which
        // the chat's card says once the prompt is on screen; a read raises
        // nothing, since the same look into the folder already would.
        const root =
          rules.asker === undefined || !isListing
            ? undefined
            : macosGuardedRoot(given(mountPath));
        if (rules.asker !== undefined && root !== undefined) {
          const stop = watchForMacosAsking(rules.asker, root);
          void pending.finally(stop).catch(() => {});
        }
        try {
          const answered = await pending;
          // A new file is written while macOS is still asking, so only a
          // read or listing that answered says it let the app in.
          if (isRead) {
            noteMacosFolderAnswer(given(mountPath), "allowed");
          }
          return answered;
        } catch (error) {
          // just-bash's own filesystem rethrows a refusal as a plain error
          // whose message starts with the code, leaving no `code` on it.
          if (
            process.platform === "darwin" &&
            error instanceof Error &&
            (("code" in error && error.code === "EPERM") ||
              error.message.startsWith("EPERM:"))
          ) {
            const hostPath = given(mountPath);
            const shown = JSON.stringify(spell(hostPath));
            // macOS's own refusal keeps the app out of the whole folder, so
            // a look at the folder around the path is refused too; a folder
            // that lists means the path's own lock or owner refused it.
            const folder = isListing ? hostPath : nodePath.dirname(hostPath);
            const looked = await DefenseInDepthBox.runTrustedAsync(() =>
              listFolder(folder),
            );
            if (looked === "system") {
              noteMacosFolderAnswer(folder, "denied");
              onRefusal?.(macosRefusedNote(hostPath, shown));
            } else {
              onRefusal?.(lockedNote(shown));
            }
          }
          throw error;
        }
      };
      if (key === "readdir" || key === "readdirWithFileTypes") {
        return async (...args: unknown[]) => {
          const dir = String(args[0]);
          const named = listings.count === 0;
          listings.count++;
          const shellListed = hostsOf(dir).some(
            (hostPath) =>
              reachOf(rules, hostPath, "list").rule?.listed === "shell",
          );
          if (named) {
            listings.startedShellListed = shellListed;
          }
          // A walk that comes in from outside is kept out as a program is,
          // since macOS's prompt over it would have no card.
          check(
            shellListed && !listings.startedShellListed ? "read" : "list",
            key,
            dir,
            named,
          );
          return named
            ? macosRefused(dir, () => call(...args), { isListing: true })
            : call(...args);
        };
      }
      if (reads.has(key) || writes.has(key)) {
        return async (...args: unknown[]) => {
          if (
            key === "mkdir" &&
            (await makeHomeFolder(String(args[0]), isRecursive(args[1]))) ===
              "all"
          ) {
            return undefined;
          }
          check(reads.has(key) ? "read" : "write", key, String(args[0]));
          if (key === "rm") {
            await checkNothingKeptWithin("write", key, String(args[0]));
          }
          const answered = await macosRefused(
            String(args[0]),
            () => call(...args),
            { isRead: reads.has(key) },
          );
          recordUsedPath(given(String(args[0])));
          return answered;
        };
      }
      if (key === "cp" || key === "mv" || key === "link" || key === "symlink") {
        return async (...args: unknown[]) => {
          const [first, second] = args.map(String);
          // A move takes its source away, and a hard link is its source
          // under another name, so writing one writes the other: both
          // change the source. A copy and a symbolic link only read it.
          if (key !== "symlink") {
            check(
              key === "mv" || key === "link" ? "write" : "read",
              key,
              first ?? "",
            );
          }
          // Either walks the whole tree on disk past these checks, so a
          // folder with anything kept from the agent inside is refused whole,
          // and so is one that would land in a kept place, below.
          if (key === "mv" || key === "cp") {
            await checkNothingKeptWithin(
              key === "mv" ? "write" : "read",
              key,
              first ?? "",
            );
          }
          check("write", key, second ?? "");
          if (key === "mv" || key === "cp") {
            await checkNothingLandsKept(key, first ?? "", second ?? "");
          }
          return call(...args);
        };
      }
      if (key === "getAllPaths") {
        return () => {
          const all = call();
          return Array.isArray(all)
            ? all.filter(
                (entry) =>
                  typeof entry === "string" &&
                  hostsOf(entry).every(
                    (host) => reachOf(rules, host, "list").level === "allow",
                  ),
              )
            : all;
        };
      }
      return call;
    },
  });
}
