import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/** The cloud downloads under way whose progress the system says, each with how much is here, 0 to 100 (`files.live.cloudDownloads`). */
export function useCloudDownloads() {
  const { data = [] } = useQuery(
    rpcClient.files.live.cloudDownloads.experimental_liveOptions(),
  );
  return data;
}

/**
 * How much of a file is here while it downloads, 0 to 100, or undefined
 * while nothing says. Only a change to this file's percent renders again, so
 * a transcript of many cards is not redrawn for each step of one download.
 */
export function useCloudDownloadPercent(hostPath: string | undefined) {
  const { data } = useQuery({
    ...rpcClient.files.live.cloudDownloads.experimental_liveOptions(),
    select: (downloads) =>
      downloads.find((download) => download.path === hostPath)?.percent,
  });
  return hostPath === undefined ? undefined : data;
}

/** A file's download while it is under way, with its percent and its whole size, or undefined while nothing says. */
export function useCloudDownload(hostPath: string | undefined) {
  const { data } = useQuery({
    ...rpcClient.files.live.cloudDownloads.experimental_liveOptions(),
    select: (downloads) =>
      downloads.find((download) => download.path === hostPath),
  });
  return hostPath === undefined ? undefined : data;
}
