import {
  refreshWhileShown,
  useIsActiveTab,
} from "@/client/hooks/use-active-tab";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { rpcClient } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { useQueries } from "@tanstack/react-query";
import { unique } from "radashi";
import { useEffect, useEffectEvent, useState } from "react";

import { prefixesOf } from "./computer-folder-paths";
import { folderStandings, respelledFolder } from "./named-folders";
import { combineListings } from "./use-listed-items";
import { type GoFiles } from "./use-files-step";

/**
 * The listings of the folders the Computer page has open under its root,
 * each following its folder while the tab is up. A folder's listing is shown
 * only once the folder above names it (`folderStandings`), so what the
 * browser lists is what the disk lists, whatever spelling a folder was
 * reached by.
 */
export function useFolderListings({
  go,
  homePath,
  hostPathOf,
  isFolderless,
  isRecents,
  path,
  recents,
  root,
}: {
  go: GoFiles;
  homePath: string;
  hostPathOf: (prefix: string, base?: string) => string;
  isFolderless: boolean;
  isRecents: boolean;
  path: string;
  recents: { isPending: boolean };
  root: string;
}) {
  // Folder prefixes under the root whose listings are held, root first. The
  // browser asks for a folder's children only once the folder is in its
  // index, so the folder it opens on needs every folder above it listed. The
  // root they are under is held with them: a prefix means nothing without it,
  // and reading the two apart asked the other computer for `~/Downloads`'s
  // folders under `~/Documents` for the render before the effect caught up.
  const [loaded, setLoaded] = useState<{
    prefixes: readonly string[];
    root: string;
  }>(() => ({ prefixes: prefixesOf(path), root }));
  // A folder arriving takes its own listing and every one above it, held
  // with the rest under the same root.
  const isLoaded =
    loaded.root === root &&
    prefixesOf(path).every((prefix) => loaded.prefixes.includes(prefix));
  if (!isLoaded) {
    setLoaded((previous) => ({
      prefixes:
        previous.root === root
          ? unique([...previous.prefixes, ...prefixesOf(path)])
          : prefixesOf(path),
      root,
    }));
  }
  const prefixes = loaded.root === root ? loaded.prefixes : prefixesOf(path);

  // Each folder on screen stays current while its tab is up. Tabs behind the
  // one up stay mounted, so their listings stop following the folder there,
  // and coming back up reads them again at once.
  const { enabled: whileShown } = refreshWhileShown(useIsActiveTab(), false);
  const held = useQueries({
    combine: combineListings,
    queries: isFolderless
      ? []
      : prefixes.map((prefix) => ({
          ...computerFolderOptions(
            { id: WINDOW_ID, path: hostPathOf(prefix) },
            { follow: true },
          ),
          enabled: whileShown,
        })),
  });
  // The folders not yet read the first time, which the browser shows as
  // loading rather than as empty: a slow disk is not an empty one.
  const pendingFolders = new Set(
    isRecents
      ? recents.isPending
        ? [""]
        : []
      : prefixes.filter((_prefix, index) => held[index]?.isPending === true),
  );
  const standings = folderStandings(prefixes, held);
  const listings = held.map((listing, index) =>
    standings[index] === "named"
      ? listing
      : { ...listing, data: undefined, refusal: undefined },
  );
  // A folder that has gone (thrown away here, moved in the Finder) ends its
  // listing with a failed read, and is let go of. So is one the folder above
  // no longer names, unless the tab stands in it: a folder just made is named
  // once the folder above is read again. Opening it again brings it back. A folder the system refused is an answer rather than a failure,
  // and is kept: the main process reads a refused folder again every few
  // seconds, which is what fills it the moment the refusal is undone.
  const onPath = prefixesOf(path);
  const goneFolder = prefixes.find(
    (prefix, index) =>
      prefix !== "" &&
      (held[index]?.isError === true ||
        (standings[index] === "unnamed" && !onPath.includes(prefix))),
  );
  // The refusal the operating system gave for a folder, by its prefix.
  // Unknown until the folder has been read once, which the browser shows as
  // loading meanwhile.
  const refusalOf = (prefix: string) =>
    listings[prefixes.indexOf(prefix)]?.refusal;
  useEffect(() => {
    if (goneFolder === undefined) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- the folder's listing query reports it gone, and letting go of it ends that query
    setLoaded((previous) => ({
      ...previous,
      prefixes: previous.prefixes.filter(
        (prefix) => !prefix.startsWith(goneFolder),
      ),
    }));
  }, [goneFolder]);
  // The folder the tab stands in, or one above it, renamed only in letter
  // case or Unicode form (here or in the Finder) still reads by its old
  // spelling, and the tab follows it to the new one.
  const respelled = respelledFolder(path, prefixes, held, standings);
  const follow = useEffectEvent((from: string, to: string) => {
    go({
      from,
      host: { from: hostPathOf(from), to: hostPathOf(to) },
      to,
      type: "rename",
    });
  });
  const respelledFrom = respelled?.from;
  const respelledTo = respelled?.to;
  useEffect(() => {
    if (respelledFrom !== undefined && respelledTo !== undefined) {
      follow(respelledFrom, respelledTo);
    }
  }, [respelledFrom, respelledTo]);
  // A folder listed here is one the system lets the app read, so a search
  // from above it goes into it without asking.
  const listedFolders = prefixes
    .filter((_prefix, index) => listings[index]?.data !== undefined)
    .map((prefix) => expandHomePath(hostPathOf(prefix), homePath))
    .join("\n");
  useEffect(() => {
    for (const folder of listedFolders.split("\n")) {
      if (folder !== "")
        rpcClient.files.folderListed.call({ path: folder }).catch(() => {
          // Unkept, a search from above only asks about the folder again.
        });
    }
  }, [listedFolders]);
  return { listings, loaded, pendingFolders, prefixes, refusalOf, setLoaded };
}
