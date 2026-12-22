import { getResolvedWorkspace } from "./workspace-run";
import { homeDataLayout } from "@instrument-org/workspace/layout";
import { localRecordsLayout } from "@instrument-org/workspace/launch";
import {
  isRecordByName as isRecordByNameIn,
  isRefusedByName as isRefusedByNameIn,
  isRefusedFile as isRefusedFileIn,
  type ViewRule,
} from "@instrument-org/workspace/refused-files";
import { dataHome } from "@instrument-org/workspace/work-folders";
import fs from "node:fs";
import path from "node:path";

import { getUserDataDir } from "./get-workspace-folder";
import { createdWorkspacesDir, defaultWorkspacePath } from "./workspaces";

/**
 * The files the app's own ways of showing one refuse, whoever asks: the file
 * channel the person's viewers read through (`computer-files.ts`), what a
 * local page in the in-app browser may load (`local-file-policy.ts`), and,
 * in the workspace's host, what Files lists and reads, by the rule main
 * starts it with (`HostStart.viewRule`). The rule itself is the workspace's
 * (`@instrument-org/workspace/refused-files`); this is where main makes it.
 *
 * This computer's folder, Electron's userData, keeps each workspace's keys,
 * sign-ins and Chromium profiles under names nothing else marks as private,
 * and the flavor's data folder in the home folder (`~/.instrument` for the
 * app people install) keeps the rest of the app's data; only the folders in
 * them that are the person's to view are shown, every chat's work folder
 * and the files sent to the open workspace's chats among them, which
 * {@link userDataViewRule} names.
 */

/**
 * This computer's folders' rule: all of the app's data is refused, in its
 * own folder and in its home data folder, but the workspaces it keeps, the
 * default one and those made from developer settings, the workspace this process
 * has open wherever it is, every chat's work folder, and what was sent to
 * each chat of the open workspace in its machine folder's local copy.
 */
export function userDataViewRule({
  home = dataHome(),
  machineDir,
  userDataDir,
  workspaceDir,
}: {
  home?: string;
  /** The open workspace's machine folder, once it has one. */
  machineDir?: string;
  userDataDir: string;
  workspaceDir: string | undefined;
}): ViewRule {
  const homeData = homeDataLayout(home);
  return {
    chatCopies:
      machineDir === undefined ? [] : [localRecordsLayout(machineDir).chatsDir],
    refused: [userDataDir, homeData.dataDir],
    viewable: [
      defaultWorkspacePath(userDataDir),
      createdWorkspacesDir(userDataDir),
      ...(workspaceDir === undefined ? [] : [workspaceDir]),
      homeData.workDir,
    ],
    work: [homeData.workDir],
  };
}

/** Whether an absolute path names one of the app's records, by this process's rule (`isRecordByName`). */
export function isRecordByName(
  asked: string,
  rule: ViewRule = appViewRule(),
): boolean {
  return isRecordByNameIn(asked, rule);
}

/** Whether the file an absolute path names is refused by its name alone, by this process's rule (`isRefusedByName`). */
export function isRefusedByName(
  asked: string,
  rule: ViewRule = appViewRule(),
): boolean {
  return isRefusedByNameIn(asked, rule);
}

/** Whether the file a resolved, absolute path names is refused, by this process's rule (`isRefusedFile`). */
export function isRefusedFile(
  hostPath: string,
  rule: ViewRule = appViewRule(),
): Promise<boolean> {
  return isRefusedFileIn(hostPath, rule);
}

let cached: undefined | { key: string; rule: ViewRule };

/**
 * The rule for this process's own folder and open workspace, each folder
 * also where it really is.
 */
export function appViewRule(): ViewRule {
  const userData = getUserDataDir();
  let workspaceDir: string | undefined;
  let machineDir: string | undefined;
  try {
    ({ machineDir, path: workspaceDir } = getResolvedWorkspace());
  } catch {
    // Not resolved yet: only the workspaces this computer's folder keeps are shown.
  }
  const key = `${userData}\0${workspaceDir ?? ""}\0${machineDir ?? ""}`;
  if (cached?.key !== key) {
    cached = {
      key,
      rule: withRealPaths(
        userDataViewRule({
          machineDir,
          userDataDir: userData,
          workspaceDir,
        }),
        userData,
      ),
    };
  }
  return cached.rule;
}

/**
 * Each folder of the rule also as where it really is, for a file's real path
 * to be judged against: the machine folder can sit under a symlink (`/tmp` on
 * a Mac), and a real path comes back in the case the volume keeps. A folder
 * not made yet is placed where its parent machine folder really is.
 */
function withRealPaths(rule: ViewRule, machine: string): ViewRule {
  const realMachine = realpathOr(machine, machine);
  const real = (root: string) => {
    const relative = path.relative(machine, root);
    const fallback =
      relative.startsWith("..") || path.isAbsolute(relative)
        ? root
        : path.join(realMachine, relative);
    return [...new Set([root, realpathOr(root, fallback)])];
  };
  return {
    chatCopies: rule.chatCopies.flatMap(real),
    refused: rule.refused.flatMap(real),
    viewable: rule.viewable.flatMap(real),
    work: rule.work.flatMap(real),
  };
}

function realpathOr(hostPath: string, fallback: string) {
  try {
    return fs.realpathSync.native(hostPath);
  } catch {
    return fallback;
  }
}
