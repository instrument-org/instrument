import { useViewerVersions } from "@/client/components/extension-viewer";
import { useDebouncedValue } from "@/client/hooks/use-debounced-value";
import {
  type FileSystemItem,
  type SearchKinds,
} from "@/client/components/extend/file-system-types";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { previewOf } from "./use-listed-items";

/** A search of the folder on screen: everything under it walked, and what Spotlight fills in. */
export function useFolderSearch({
  current,
  homePath,
  hostPathOf,
  isFolderless,
  places,
  query,
  resolvedTheme,
}: {
  current: string;
  homePath: string;
  hostPathOf: (prefix: string, base?: string) => string;
  isFolderless: boolean;
  places: { data: RPCOutput["workspace"]["computer"]["places"] | undefined };
  query: string | undefined;
  resolvedTheme: Parameters<typeof previewOf>[1];
}) {
  // A search reads everything under the folder the browser lists from once,
  // as the search starts, and matches it in the main process as it is typed,
  // so only the matches come here; what it lists is that moment's, while the
  // folders on screen stay current. Nothing is read for a search opened with
  // nothing typed or picked in it.
  // The version of the viewer turned on for each extension, which draws a
  // match's picture as it does the same file listed in a folder.
  const viewers = useViewerVersions();
  const [searchKinds, setSearchKinds] = useState<null | SearchKinds>(null);
  const isSearching = (query ?? "").trim() !== "" || searchKinds !== null;
  const walkedFrom = expandHomePath(hostPathOf(current), homePath);
  // One walk per search: a new one for each search started, in each folder,
  // and once a folder it stepped over is let in.
  const [walkOwner] = useState(() => crypto.randomUUID());
  const [walkRound, setWalkRound] = useState(0);
  const [wasSearching, setWasSearching] = useState(false);
  if (isSearching !== wasSearching) {
    setWasSearching(isSearching);
    if (isSearching) setWalkRound((round) => round + 1);
  }
  const walkId = `${walkOwner}:${walkRound}:${walkedFrom}`;
  const folderSearch = useQuery(
    rpcClient.files.searchFolder.queryOptions({
      input:
        isSearching && !isFolderless
          ? {
              ...(searchKinds ? { kinds: searchKinds } : {}),
              path: walkedFrom,
              query: query ?? "",
              walkId,
            }
          : skipToken,
      // The last keystroke's matches stay up while the next one's come, within
      // one search; a new search starts blank.
      placeholderData: (previous) =>
        previous?.walkId === walkId ? previous : undefined,
      refetchOnWindowFocus: false,
      retry: false,
    }),
  );
  // Spotlight fills in the folders the walk stepped over, from those macOS
  // lets this app read, by the longest word typed; a kind alone asks nothing.
  const spotlightWord = useDebouncedValue(
    (query ?? "")
      .trim()
      .split(/\s+/)
      .reduce(
        (longest, word) => (word.length > longest.length ? word : longest),
        "",
      ),
    250,
  );
  const spotlightAsked =
    isSearching &&
    spotlightWord !== "" &&
    folderSearch.data?.steppedOver === true;
  const spotlight = useQuery(
    rpcClient.files.spotlightMatches.queryOptions({
      input: spotlightAsked
        ? { path: walkedFrom, word: spotlightWord }
        : skipToken,
      refetchOnWindowFocus: false,
      retry: false,
    }),
  );
  const askFolder = useMutation(rpcClient.files.askFolder.mutationOptions());
  const openPrivacySettings = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  const walkedMatches = folderSearch.data?.matches ?? [];
  const walkedPaths = new Set(walkedMatches.map((entry) => entry.path));
  const searchMatches = [
    ...walkedMatches,
    ...(spotlight.data ?? []).filter((entry) => !walkedPaths.has(entry.path)),
  ];
  // The places below the folder searched that the sidebar names, such as
  // iCloud Drive in the home folder, which the Folder column says by name.
  const searchRoot = walkedFrom.replace(/[\\/]+$/, "");
  const searchPlaces = (places.data?.volumes ?? []).flatMap((volume) =>
    volume.path.startsWith(`${searchRoot}/`) ||
    volume.path.startsWith(`${searchRoot}\\`)
      ? [
          {
            name: volume.name,
            path: `${current}${volume.path
              .slice(searchRoot.length + 1)
              .replaceAll("\\", "/")}/`,
          },
        ]
      : [],
  );
  const searchItems = searchMatches.map((entry): FileSystemItem => {
    const stamps = {
      createdAt: new Date(entry.createdAt).toISOString(),
      updatedAt: new Date(entry.modifiedAt).toISOString(),
    };
    const prefix = entry.folder === "" ? current : `${current}${entry.folder}/`;
    if (entry.isFolder) {
      return {
        ...stamps,
        hasChildren: true,
        kind: "folder",
        metadata: { hostPath: entry.path },
        path: `${prefix}${entry.name}/`,
      };
    }
    return {
      ...stamps,
      kind: "file",
      metadata: { hostPath: entry.path },
      path: `${prefix}${entry.name}`,
      ...previewOf(entry, resolvedTheme, viewers),
      ...(entry.size === undefined ? {} : { size: entry.size }),
    };
  });
  return {
    askFolder,
    folderSearch,
    isSearching,
    openPrivacySettings,
    searchItems,
    searchMatches,
    searchPlaces,
    setSearchKinds,
    setWalkRound,
    spotlight,
    spotlightAsked,
    walkedFrom,
  };
}
