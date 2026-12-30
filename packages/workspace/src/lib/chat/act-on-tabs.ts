import path from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { WINDOW_ID } from "../../schemas/window-id";
import {
  type AgentTabs,
  NO_WINDOW_OPEN,
  type TabAct,
  type TabFile,
} from "../../schemas/window-tab";
import { isFolderPath } from "../chat-file-path";
import { resolveWorkspaceFilePaths } from "../resolve-workspace-file-path";
import { type TabHost } from "../tab-host";
import { fileVersionHistory } from "./file-version-history";
import { chatDownloadsFolder } from "./page-downloads";
import { VERSIONS_FOLDERS } from "./versions-folder";
import { type Asking, askOf } from "./window-tab";

/**
 * Does one thing to the app's tabs (`TabHost.tabs`), or says why it
 * was not done, or that no answer came in time (`noAnswer`), when a window
 * may have done it all the same. The path an open or a file handed over
 * names goes with it as the place it has on this computer (`fileOf`), so no
 * window asks for it, and a page a session (`sessionId`) opens or puts in a
 * tab with that session and its chat's downloads folder (`opensFor`).
 */
export async function actOnTabs({
  sessionId,
  tabHost,
  ...asking
}: Asking<TabAct> & {
  sessionId?: StoreId.Session;
  tabHost: Pick<TabHost, "tabs">;
}): ReturnType<AgentTabs["act"]> {
  const { tabs } = tabHost;
  if (tabs === undefined) {
    return { refused: NO_WINDOW_OPEN };
  }
  const file = await fileOf(asking.action, asking.group);
  const { action, askedBy } = asking;
  const downloadsTo = chatDownloadsFolder(askedBy);
  return tabs.act(
    {
      ...askOf(asking),
      ...(file === undefined ? {} : { file }),
      ...(sessionId !== undefined &&
      (action.kind === "open" || action.kind === "replace") &&
      action.target.kind === "page"
        ? {
            opensFor: {
              by: { chatId: askedBy, sessionId },
              ...(downloadsTo === undefined ? {} : { downloadsTo }),
            },
          }
        : {}),
    },
    asking.signal,
  );
}

/**
 * Where the path an action names is on this computer, read against the
 * chat's own folders and grants, a copy the chat kept of a file with the
 * file it is a version of. None for an action that names no path, or one the
 * chat does not reach.
 */
async function fileOf(
  action: TabAct,
  chat: ChatId | undefined,
): Promise<TabFile | undefined> {
  const named =
    action.kind === "handOver"
      ? action.path
      : (action.kind === "open" || action.kind === "replace") &&
          action.target.kind === "path"
        ? action.target.path
        : undefined;
  if (named === undefined) {
    return undefined;
  }
  const isFolder = isFolderPath(named);
  const filePath = isFolder ? named.slice(0, -1) : named;
  const found = await resolveWorkspaceFilePaths({
    chatId: chat ?? WINDOW_ID,
    filePaths: [filePath],
  }).catch(() => undefined);
  const hostPath = found?.get(filePath);
  if (!hostPath) {
    return undefined;
  }
  const history =
    !isFolder && chat !== undefined && isInVersionsFolder(hostPath)
      ? await fileVersionHistory({ chatId: chat, path: hostPath }).catch(
          () => null,
        )
      : null;
  return {
    isFolder,
    path: hostPath,
    ...(history?.viewing !== undefined && history.file !== hostPath
      ? { versionOf: history.file }
      : {}),
  };
}

/** Whether a path is in a chat's versions folder, so it may be a copy the chat kept. */
function isInVersionsFolder(hostPath: string): boolean {
  return hostPath
    .split(path.sep)
    .some((segment) => VERSIONS_FOLDERS.includes(segment));
}
