import { shownName, nameOnDisk } from "@instrument-org/shared";
import { aboutFiles, fileLine } from "@/client/components/toast-leads";
import { WindowContext } from "@/client/components/window/context";
import { folderOf } from "@/shared/window/host-path";
import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { fileHref, folderHref } from "@/shared/computer-href";
import { type FileRowWords } from "@/shared/link-menu";
import { safe } from "@orpc/client";
import { toast } from "@/client/lib/toast";
import { useContext } from "react";

/**
 * Whether this window has a folder view of its own to show a thing in. The
 * app window does, and keeps the person in it; outside it the thing goes
 * to the system's file manager.
 */
export function hasFilesView() {
  return window.api.windowType === "app";
}

/**
 * Selects a file or folder in the Finder or its counterpart: what the window
 * hands to the system when the person asks for it by name.
 */
export async function revealInFileManager(hostPath: string) {
  const [error] = await safe(
    rpcClient.utils.showFileInFolder.call({ filepath: hostPath }),
  );
  if (error) {
    toast.error(`Couldn’t show it in ${osConventions().inFileManager}`, {
      cause: error,
      line: shownName(hostPath),
    });
  }
}

/** How the app window opens a screen in a tab of its own, which the window sets as it draws. */
let openTabInWindow: ((href: string) => void) | undefined;

/** Sets how `showInFolder` opens Files in this window: the window's own opener, beside the tab up in the group on screen. */
export function setFilesTabOpener(open: (href: string) => void) {
  openTabInWindow = open;
}

/**
 * Shows a file or folder on the computer where it lives: in the app window, a
 * tab of its own in Files beside the tab up, standing in the folder, or in
 * the one a file is in with the file selected; elsewhere, in the Finder or its
 * counterpart. Beside rather than in place of the tab up, so the person gets
 * a clean place to work from and whatever they were looking at stays in view.
 */
export async function showInFolder(
  hostPath: string,
  { kind }: { kind: "file" | "folder" },
) {
  if (hasFilesView()) {
    openTabInWindow?.(filesHrefOf(hostPath, kind));
    return;
  }
  if (kind === "folder") {
    const [error] = await safe(
      rpcClient.utils.openFolder.call({ folderPath: hostPath }),
    );
    if (error) {
      toast.error("Couldn’t open the folder", {
        cause: error,
        line: fileLine({ isFolder: true, path: hostPath }),
      });
    }
    return;
  }
  await revealInFileManager(hostPath);
}

/**
 * Shows something just made in the folder it is in, selected, as the Finder
 * leaves a thing it made: a folder too, which `showInFolder` would open.
 * Outside the app window, the system's file manager selects it.
 */
export async function showSelectedInFolder(
  hostPath: string,
  { isFolder }: { isFolder: boolean },
) {
  if (hasFilesView()) {
    const name = nameOnDisk(hostPath);
    openTabInWindow?.(
      folderHref(folderOf(hostPath), {
        select: isFolder ? `${name}/` : name,
      }),
    );
    return;
  }
  await revealInFileManager(hostPath);
}

/** Files at a folder, or at the folder a file is in with the file selected. */
function filesHrefOf(hostPath: string, kind: "file" | "folder") {
  return kind === "folder"
    ? folderHref(hostPath)
    : folderHref(folderOf(hostPath), { select: nameOnDisk(hostPath) });
}

/**
 * Opens a file's folder, or a folder, from a control inside what a tab
 * shows, as a plain click there is placed (`CLICK_PLACES`): a file's, a
 * folder's or a page's tab goes to it, and a chat opens it across from
 * itself. Show in Files (`showInFolder`) is the menu command, which keeps
 * what is up in view beside it; outside the app window both go to the
 * system's file manager.
 */
export function useOpenInFiles() {
  const appWindow = useContext(WindowContext);
  return (hostPath: string, { kind }: { kind: "file" | "folder" }) => {
    if (appWindow && hasFilesView()) {
      appWindow.openScreen(filesHrefOf(hostPath, kind));
      return;
    }
    void showInFolder(hostPath, { kind });
  };
}

/**
 * Opens a file as Files opens one: in the app window, a tab of its own beside
 * the tab up; elsewhere, with the application the computer would use for it.
 */
export async function openFileInApp(hostPath: string) {
  if (hasFilesView() && openTabInWindow) {
    openTabInWindow(fileHref(hostPath));
    return;
  }
  const [error] = await safe(
    rpcClient.utils.openPath.call({ filepath: hostPath }),
  );
  if (error) {
    toast.error("Couldn’t open the file", {
      cause: error,
      line: fileLine({ path: hostPath }),
    });
  }
}

/**
 * What a control that shows a file or folder where it lives is called in this
 * window: Show in Files where the window has Files of its own, and the
 * system's file manager's name elsewhere.
 */
export function showInFolderLabel() {
  return hasFilesView() ? "Show in Files" : osConventions().showInFileManager;
}

/**
 * What a menu row that opens the folder it is about is called in this
 * window: Open where Files opens it here, as every row that keeps a thing in
 * the app is, and the system's file manager's name elsewhere.
 */
export function openFolderLabel() {
  return hasFilesView() ? "Open" : osConventions().showInFileManager;
}

/**
 * Shows a project's primary folder, as `showInFolder` shows any folder,
 * saying so where the project has none on this computer.
 */
export async function showProjectInFiles(project: {
  id: string;
  name: string;
}) {
  const [error, found] = await safe(
    rpcClient.workspace.projects.get.call({ projectId: project.id }),
  );
  if (error) {
    toast.error("Couldn’t find the project’s folder", {
      cause: error,
      line: project.name,
    });
    return;
  }
  if (found?.folder === undefined || found.missing) {
    toast.info("This project’s folder isn’t on this computer", {
      line: project.name,
    });
    return;
  }
  await showInFolder(found.folder, { kind: "folder" });
}

/**
 * Shows a skill's own folder, as `showInFolder` shows any folder, found by
 * the name a task loads it by: a source's own id (`agents:handoff`) first,
 * then the name it is invoked by, the way the workspace looks one up.
 */
export async function showSkillFolder(name: string) {
  const [error, skills] = await safe(rpcClient.workspace.skill.list.call());
  if (error) {
    toast.error("Couldn’t find the skill’s folder", {
      cause: error,
      line: name,
    });
    return;
  }
  const skill =
    skills.find((entry) => entry.aliases.includes(name)) ??
    skills.find((entry) => entry.qualifiedName === name);
  if (!skill) {
    toast.info("That skill isn’t installed on this computer", { line: name });
    return;
  }
  await showInFolder(skill.path, { kind: "folder" });
}

/**
 * The words of a file menu's rows that name a part of the system here: the
 * Trash's, Info's, the system's file manager's, and the row that shows a
 * thing where it is, which is that file manager inside Files itself
 * (`inFiles`) and this window's Show in Files elsewhere.
 */
export function fileRowWords({
  inFiles = false,
}: { inFiles?: boolean } = {}): FileRowWords {
  const os = osConventions();
  return {
    info: os.files.infoLabel,
    showInFileManager: os.showInFileManager,
    showInFiles: inFiles ? os.showInFileManager : showInFolderLabel(),
    trash: `Move to ${os.trash}`,
  };
}

/** Hands files or folders to the system's share menu, saying so when it could not. */
export async function shareFiles(paths: readonly string[]) {
  const [error] = await safe(
    rpcClient.utils.shareFiles.call({ paths: [...paths] }),
  );
  if (error) {
    toast.error("Couldn’t share that", {
      cause: error,
      line: aboutFiles(paths.map((path) => ({ path }))).line,
    });
  }
}
