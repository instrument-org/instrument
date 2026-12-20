import { type FileSystemItem } from "@/client/components/extend/file-system-types";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { hostPathOfItem } from "./finder-actions";

/** How long a download runs before its row shows a ring, so a file that is here at once shows none. */
const RING_AFTER_MS = 300;

/** The cloud downloads under way whose progress the system says, each with how much is here, 0 to 100. */
function useCloudDownloads() {
  const { data = [] } = useQuery(
    rpcClient.files.live.cloudDownloads.experimental_liveOptions(),
  );
  return data;
}

/** How much of a file is here while it downloads, 0 to 100, or undefined while nothing says. */
export function useCloudDownloadPercent(hostPath: string) {
  return useCloudDownloads().find((download) => download.path === hostPath)
    ?.percent;
}

/**
 * The rows with a ring on each file downloading, once it has run a moment,
 * as an extracting zip's row has one (`useZipExtractions`).
 */
export function useCloudDownloadRings(
  items: FileSystemItem[],
): FileSystemItem[] {
  const downloads = useCloudDownloads();
  // Kept current while a ring is still to come, so its row gains one on time.
  const [now, setNow] = useState(() => Date.now());
  const nextRingAt = Math.min(
    ...downloads
      .map((download) => download.startedAt + RING_AFTER_MS)
      .filter((at) => at > now),
  );
  useEffect(() => {
    if (!Number.isFinite(nextRingAt)) {
      return;
    }
    const timer = setTimeout(
      () => {
        setNow(Date.now());
      },
      Math.max(0, nextRingAt - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [nextRingAt]);
  const ringed = new Map(
    downloads
      .filter((download) => now - download.startedAt >= RING_AFTER_MS)
      .map((download) => [download.path, download.percent / 100]),
  );
  if (ringed.size === 0) {
    return items;
  }
  return items.map((item) => {
    const progress =
      item.kind === "file" ? ringed.get(hostPathOfItem(item)) : undefined;
    return progress === undefined ? item : { ...item, progress };
  });
}
