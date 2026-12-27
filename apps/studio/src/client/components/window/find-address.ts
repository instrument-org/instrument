import { rpcClient } from "@/client/rpc/client";
import { fileHref } from "@/shared/computer-href";
import {
  type ChatId,
  isFolderPath,
  type StoreId,
  WINDOW_ID,
} from "@instrument-org/workspace/client";
import { safe } from "@orpc/client";
import { type QueryClient } from "@tanstack/react-query";

import { isInVersionsFolder } from "./file-versions";
import { hrefOfFound, sayNothingAt } from "./named-path";
import { type FileAt } from "./open-ask";

/**
 * What an address or a path the person follows is, where only the workspace
 * can say: which chat a session is, where a memory's file is, and where a
 * path a chat named is on this computer. Nothing an agent asks of the tabs
 * goes through here (`answer-tab-asks.ts`): its answer finds these out before
 * it asks.
 */

/** The chat a session is, as an older reply's link names one; null for none here. */
export async function findChatOfSession(
  queryClient: QueryClient,
  sessionId: StoreId.Session,
): Promise<ChatId | null> {
  return queryClient
    .fetchQuery(
      rpcClient.workspace.chats.ofSession.queryOptions({
        input: { sessionId },
        staleTime: Number.POSITIVE_INFINITY,
      }),
    )
    .then(
      ({ id }) => id,
      () => null,
    );
}

/** Where a memory's file is on the computer, by the memory's name; undefined for a name no file has. */
export async function findMemoryFile(
  name: string,
): Promise<string | undefined> {
  const [, hostPath] = await safe(
    rpcClient.workspace.memory.locate.call({ name }),
  );
  return hostPath ?? undefined;
}

/**
 * Where a path a reply or the conversation named is on the computer, as the
 * address of the tab that shows it, or undefined, said to the user, when it
 * names nothing this window can reach.
 *
 * A path a chat named is read against that chat's own record: its own
 * folder and grants decide which paths it can reach. The window's
 * reach reads it where no chat is in view.
 */
export async function findNamedPath(
  path: string,
  {
    at: { page, place, time } = {},
    chat,
  }: { at?: FileAt | undefined; chat: ChatId | undefined },
): Promise<string | undefined> {
  const isFolder = isFolderPath(path);
  const filePath = isFolder ? path.slice(0, -1) : path;
  const [error, hostPaths] = await safe(
    rpcClient.workspace.chats.files.hostPaths.call({
      filePaths: [filePath],
      chatId: chat ?? WINDOW_ID,
    }),
  );
  const hostPath = hostPaths?.[filePath];
  if (error || !hostPath) {
    sayNothingAt(path);
    return undefined;
  }
  if (isFolder) {
    return hrefOfFound({ isFolder, path: hostPath });
  }
  // A copy the chat kept of a file, as a reply's card draws one, opens as
  // a version of that file.
  if (chat !== undefined && isInVersionsFolder(hostPath)) {
    const [, history] = await safe(
      rpcClient.workspace.chats.fileVersions.call({ id: chat, path: hostPath }),
    );
    if (history?.viewing && history.file !== hostPath) {
      return hrefOfFound({
        isFolder,
        path: hostPath,
        versionOf: history.file,
      });
    }
  }
  return fileHref(hostPath, {
    ...(page === undefined ? {} : { page }),
    ...(place === undefined ? {} : { place }),
    ...(time === undefined ? {} : { time }),
  });
}
