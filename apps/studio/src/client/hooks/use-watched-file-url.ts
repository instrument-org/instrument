import {
  getComputerFileAddress,
  getComputerFileUrl,
} from "@/client/lib/computer-file-url";
import { listedModifiedAt } from "@/client/lib/live-computer-folder";
import { rpcClient } from "@/client/rpc/client";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

/**
 * How far a file's modified time may move, in ms, and still be the same
 * write. iCloud Drive sets it again as it downloads a file, some nanoseconds
 * off, which is a different `mtimeMs` for about one file in five.
 */
const SAME_WRITE_MS = 1;

/**
 * The channel URL for a file on this computer that a viewer has open, at its
 * current version: the file is watched for as long as the viewer is mounted,
 * and each write gives it a new URL, so what is on screen follows the file
 * instead of the bytes it had when it was opened. A tab behind another keeps
 * the URL it last had, so its view loads nothing meanwhile and coming back to
 * it is when a write shows.
 *
 * Before the watch first answers, the version is the one a folder listing in
 * the cache has for the file, so a file opened from its folder is fetched once
 * and cached, rather than once without a version and again with one. With
 * neither, and while the file is not there, the URL carries no version and is
 * answered `no-store`. A caller that shows for itself that the file is gone
 * takes `keepWhileGone`: the URL it last had, so its viewer keeps what it
 * loaded until the file is found where it was moved, or is back. A file that
 * only finished downloading from iCloud Drive keeps its version
 * (`SAME_WRITE_MS`).
 */
export function useWatchedFileUrl(
  hostPath: string | undefined,
  { keepWhileGone = false }: { keepWhileGone?: boolean } = {},
) {
  const isActiveTab = useIsActiveTab();
  const queryClient = useQueryClient();
  const { data } = useQuery(
    rpcClient.files.live.info.experimental_liveOptions({
      input: hostPath === undefined ? skipToken : { path: hostPath },
    }),
  );
  const found =
    data === undefined && hostPath !== undefined
      ? listedModifiedAt(queryClient, hostPath)
      : data?.modifiedAt;
  const [kept, setKept] = useState<{
    hostPath: string | undefined;
    url: string | undefined;
    version: number | undefined;
  }>();
  const version =
    kept?.hostPath === hostPath &&
    kept?.version !== undefined &&
    found !== undefined &&
    Math.abs(found - kept.version) < SAME_WRITE_MS
      ? kept.version
      : found;
  const current =
    hostPath === undefined
      ? undefined
      : version === undefined
        ? getComputerFileAddress(hostPath)
        : getComputerFileUrl({ hostPath, version });
  const isKeptWhileGone =
    keepWhileGone && data === null && kept?.hostPath === hostPath;
  const url = isKeptWhileGone ? kept?.url : current;
  if (
    kept === undefined ||
    (isActiveTab && (kept.hostPath !== hostPath || kept.url !== url))
  ) {
    setKept({
      hostPath,
      url,
      version: isKeptWhileGone ? kept?.version : version,
    });
  }
  return isActiveTab || kept === undefined ? url : kept.url;
}

/**
 * Whether the watch on a file a viewer has open says it is not there: gone
 * since it was opened (trashed, or a folder above it moved), or never there.
 * The same watch as `useWatchedFileUrl`, so asking both costs one.
 */
export function useWatchedFileGone(hostPath: string | undefined) {
  const { data } = useQuery(
    rpcClient.files.live.info.experimental_liveOptions({
      input: hostPath === undefined ? skipToken : { path: hostPath },
    }),
  );
  return hostPath !== undefined && data === null;
}
