import { useRefreshWhileShown } from "@/client/hooks/use-active-tab";
import { rpcClient } from "@/client/rpc/client";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

/** How many of the files the person opened the recents carry. */
const RECENT_FILES_MAX = 100;

/**
 * The files the person opened, most recently opened first, each as the
 * browser shows it and with whether the window's chats can reach it. Main
 * keeps which files and when; the workspace says what each is now, and a file
 * since moved away or thrown out is left off.
 */
export function useRecentFiles({
  enabled = true,
  refetchInterval = false,
}: {
  enabled?: boolean;
  refetchInterval?: false | number;
} = {}) {
  const opened = useQuery(
    rpcClient.history.live.files.experimental_liveOptions({
      // A key of its own rather than `enabled`, which would leave the read
      // running under an observer that only stopped looking at it.
      input: enabled ? { limit: RECENT_FILES_MAX } : skipToken,
    }),
  );
  const refresh = useRefreshWhileShown(refetchInterval);
  const described = useQuery(
    rpcClient.workspace.computer.describe.queryOptions({
      enabled: (query) =>
        enabled && opened.data !== undefined && refresh.enabled(query),
      input: {
        id: WINDOW_ID,
        paths: (opened.data ?? []).map((file) => file.path),
      },
      // The list keeps its rows while a new open is described, rather than
      // emptying for the moment between the two answers.
      placeholderData: keepPreviousData,
      refetchInterval: refresh.refetchInterval,
    }),
  );
  // Derived after the last hook, where the compiler can keep the list the
  // same object from one render to the next: a value made before a hook and
  // read after it is made afresh every render.
  const openedByPath = new Map(
    (opened.data ?? []).map((file) => [file.path, file]),
  );
  const files = (described.data ?? []).flatMap((entry) => {
    const file = openedByPath.get(entry.path);
    return file === undefined
      ? []
      : [{ ...entry, openCount: file.openCount, openedAt: file.at }];
  });
  return { files, isPending: opened.isPending || described.isPending };
}

/** How many of the files a search finds are looked at on the disk. */
const FOUND_FILES_MAX = 50;

/**
 * The files the person ever opened whose name and folder have every one of
 * `words` in them, most recently opened first, less those since moved away
 * or thrown out. The last search's stand until the next is answered.
 */
export function useOpenedFilesWith(words: readonly string[]) {
  const opened = useQuery(
    rpcClient.history.live.findFiles.experimental_liveOptions({
      input:
        words.length > 0
          ? { limit: FOUND_FILES_MAX, words: words.slice(0, 8) }
          : skipToken,
      placeholderData: keepPreviousData,
    }),
  );
  const described = useQuery(
    rpcClient.workspace.computer.describe.queryOptions({
      input:
        words.length > 0 && opened.data !== undefined
          ? { id: WINDOW_ID, paths: opened.data.map((file) => file.path) }
          : skipToken,
      placeholderData: keepPreviousData,
    }),
  );
  const openedByPath = new Map(
    (opened.data ?? []).map((file) => [file.path, file]),
  );
  return (described.data ?? []).flatMap((entry) => {
    const file = openedByPath.get(entry.path);
    return file === undefined
      ? []
      : [{ ...entry, openCount: file.openCount, openedAt: file.at }];
  });
}

/**
 * Tells history the person opened a file in one of the app's tabs. Said each
 * time they stay on a file in the tab they are looking at.
 */
export function noteFileOpened(path: string) {
  void rpcClient.history.noteFileOpened.call({ path }).catch(() => null);
}
