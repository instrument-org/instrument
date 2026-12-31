import { readdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type MountedFolder } from "../../schemas/mounted-folder";
import { WINDOW_ID } from "../../schemas/window-id";
import { folderReach } from "../chat/folder-reach";
import { chatGrants } from "../chat/grants";
import { FFMPEG_DIR } from "../ffmpeg";
import { chatDenials } from "./denials";
import { type NativeReach } from "../native-sandbox";
import { runtimeLayout } from "../runtime-dir";
import { skillSourceRoots } from "../skills";
import { getWorkspaceConfig } from "../workspace-config";
import { type WorkspaceFsLayout } from "../workspace-fs-layout";
import { placePaths } from "./places";
import { reachOf, readPermissionSettings, type Rules, rulesFor } from "./rules";

/**
 * The rules one chat's shell is held to: Settings › Permissions, the chat's
 * grants, and the folders it holds without one (its project's folders). The
 * home folder is not one of those: it is reached so the agent can look, and
 * the rules decide what in it may change.
 */
export async function chatRules({
  chatId,
  folders = {},
  partId,
  sessionId,
}: {
  chatId: ChatId;
  folders?: Record<string, MountedFolder.Type>;
  /** The tool call they hold. */
  partId?: StoreId.Part;
  /** The session that holds to them, whose refusals say what to ask for. */
  sessionId?: StoreId.Session;
}): Promise<Rules> {
  const home = os.homedir();
  const rules = rulesFor({
    extraAllows: Object.values(folders)
      .map((folder) => folder.path)
      .filter((folderPath) => path.resolve(folderPath) !== path.resolve(home)),
    // The same folders the shell mounts read-only, so the file tools and the
    // commands agree about a skill the agent was told to read where it is.
    extraReadOnly: skillSourceRoots(getWorkspaceConfig())
      .filter((root) => root.readOnly)
      .map((root) => root.dir),
    denials: (await chatDenials(chatId))
      .filter((denial) => denial.kind === "folder")
      .map((denial) => denial.target),
    grants: chatId === WINDOW_ID ? [] : await chatGrants(chatId),
    home,
    settings: await readPermissionSettings(),
  });
  return sessionId
    ? {
        ...rules,
        asker: { chatId, ...(partId && { partId }), sessionId },
      }
    : rules;
}

/** The folders a chat reaches and the rules over them, for building its layout. */
export async function chatReach(
  chatId: ChatId,
  sessionId?: StoreId.Session,
  partId?: StoreId.Part,
): Promise<{
  folders: Record<string, MountedFolder.Type>;
  rules: Rules;
}> {
  const folders = await folderReach(chatId);
  return {
    folders,
    rules: await chatRules({ chatId, folders, partId, sessionId }),
  };
}

/**
 * The drives on a Windows computer, but the one Windows runs from, that the
 * agent asks for before reading: each a drive letter nothing in the shell
 * lists. None elsewhere, where drives are folders in a folder it can look for.
 */
export function drivesThatAsk(rules: Rules): string[] {
  if (process.platform !== "win32") {
    return [];
  }
  const drives = placePaths(rules.home).find((place) => place.id === "drives");
  return (drives?.paths ?? []).filter(
    (drive) => reachOf(rules, drive, "read").level === "ask",
  );
}

/**
 * The app's bin folder and the folders its links lead to, which a program
 * has to read to run `node` or `pnpm` off PATH. Read once per folder: the
 * links are made at launch.
 */
const toolBinFolderCache = new Map<string, string[]>();

function toolBinFolders(toolBinDir: string): string[] {
  let folders = toolBinFolderCache.get(toolBinDir);
  if (!folders) {
    let entries: string[] = [];
    try {
      entries = readdirSync(toolBinDir);
    } catch {
      // Not made yet; the folder alone is opened.
    }
    const targets = entries.flatMap((entry) => {
      try {
        return [path.dirname(realpathSync(path.join(toolBinDir, entry)))];
      } catch {
        return [];
      }
    });
    folders = [...new Set([toolBinDir, ...targets])];
    toolBinFolderCache.set(toolBinDir, folders);
  }
  return folders;
}

/**
 * The Mac app bundle the running binary is in, which a chat's `node` is: its
 * outermost `.app`. Undefined for a binary in no bundle.
 */
export function runningAppBundle(
  execPath = process.execPath,
): string | undefined {
  const parts = execPath.split("/");
  const app = parts.findIndex((part) => part.endsWith(".app"));
  return app > 0 ? parts.slice(0, app + 1).join("/") : undefined;
}

/** What a native command the chat's shell spawns is held to. */
export function nativeReachFor(
  rules: Rules,
  layout: WorkspaceFsLayout,
): NativeReach {
  const runtime = runtimeLayout(getWorkspaceConfig().runtimeDir);
  const appBundle = runningAppBundle();
  return {
    readOnly: [
      // The app itself, which every chat's `node` loads its frameworks from:
      // an app run from a disk image or another drive is under `/Volumes`,
      // a place that is closed until the person allows it.
      ...(appBundle ? [appBundle] : []),
      // FFmpeg's libraries, which dyld loads into `ffmpeg` and `ffprobe` for
      // the same reason. A packaged app has them in its bundle; a checkout,
      // whose bundle is Electron's, has them in its own resources.
      ...(process.platform === "darwin" ? [FFMPEG_DIR] : []),
      // The skills and site guides the app ships and the person's other skill folders; the
      // workspace's own is the person's to change, programs included, and
      // what changes in it is seen (`setup-snapshot.ts`).
      ...layout.skills
        .filter((mount) => mount.readOnly)
        .map((mount) => mount.hostRoot),
      ...toolBinFolders(runtime.bin),
      // The managed Pythons every chat's virtualenv runs on, which the app
      // installs (installManagedPython), the skill environments it builds,
      // which every chat runs, and the preload every chat's `node` imports:
      // a file one chat put there would run in every other.
      runtime.python,
      runtime.environments,
      runtime.preload,
      // The packages every chat's virtualenv imports (python-base.ts), and
      // the cache they were installed from, for the same reason.
      runtime.pythonBase,
      // LibreOffice, which the app downloads and every chat runs.
      runtime.office,
      // The store the install step outside the sandbox fills, which a
      // project's build in the sandbox reads: a link one chat planted there
      // would lead that unsandboxed install anywhere.
      runtime.installCaches,
    ],
    readWrite: [
      layout.chat.hostRoot,
      ...layout.skills
        .filter((mount) => !mount.readOnly)
        .map((mount) => mount.hostRoot),
      runtime.caches,
      runtime.config,
    ],
    rules,
  };
}
