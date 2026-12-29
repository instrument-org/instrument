import { SPINNER_DELAY_MS } from "@/client/components/file-loading";
import { useSyncWait } from "@/client/hooks/use-sync-wait";
import { rpcClient } from "@/client/rpc/client";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

/** How often a tab asks again after its file while it is on its way from a cloud service. */
const ICLOUD_RECHECK_MS = 1000;

/**
 * What a file tab shows in place of its file while the file is in a folder
 * a named cloud service syncs and not on this computer yet
 * (`ICloudFileWait`), and the service, or undefined while
 * the tab shows the file, or says it can't find it, as it does anywhere
 * else.
 *
 * Asked of main (`files.iCloudFileState`) as the file opens, whenever it
 * goes missing or its download ends, and every second while it is on its
 * way. A file that is missing says so at once; one that is here by name only
 * only past the half second a viewer waits before its spinner
 * (`SPINNER_DELAY_MS`), so a quick download never flashes. Try Again asks
 * for the download again and starts the wait over.
 *
 * Only a file that was not here when the tab opened it is waited for. macOS
 * says the same of one not delivered yet and one moved or deleted, so a file
 * the tab has found here (or `wasHere`) that goes is left to Can't find.
 */
export function useICloudFileWait({
  hostPath,
  isMissing,
  wasHere = false,
}: {
  /** The file the tab shows, while it is one the app may read. */
  hostPath: string | undefined;
  /** Whether the tab found nothing at the file's path when it last asked. */
  isMissing: boolean;
  /** Whether the caller has itself found it here, as a folder tab has once it listed its folder. */
  wasHere?: boolean;
}) {
  const input = hostPath === undefined ? skipToken : { path: hostPath };
  const state = useQuery(
    rpcClient.files.iCloudFileState.queryOptions({
      input,
      refetchInterval: (query) =>
        query.state.data ? ICLOUD_RECHECK_MS : false,
    }),
  );
  // The download asked for as the file opened, past the size a file is
  // downloaded at unasked too (`downloadOpened`).
  const download = useQuery(
    rpcClient.files.downloadFromCloud.queryOptions({
      input:
        hostPath === undefined ? skipToken : { opened: true, path: hostPath },
    }),
  );
  const askAgain = useEffectEvent(() => {
    void state.refetch();
  });
  useEffect(() => {
    askAgain();
  }, [isMissing, download.dataUpdatedAt]);
  const [tries, setTries] = useState(0);
  const [foundHere, setFoundHere] = useState<string>();
  const isHere =
    !isMissing &&
    (state.data === null ||
      state.data?.state === "downloading" ||
      state.data?.state === "in-cloud");
  if (hostPath !== undefined && isHere && foundHere !== hostPath) {
    setFoundHere(hostPath);
  }
  const isGone =
    isMissing &&
    (wasHere || foundHere === hostPath) &&
    (state.data?.state === "waiting" || state.data?.state === "offline");
  const answer =
    hostPath === undefined || isGone ? undefined : (state.data ?? undefined);
  // One too large to download unasked is asked for here, by opening it.
  const onItsWay = answer?.state === "in-cloud" ? "downloading" : answer?.state;
  // A file here by name only is said to be downloading only past the delay.
  const downloadingHere =
    onItsWay !== undefined && !isMissing ? hostPath : undefined;
  const [quietOver, setQuietOver] = useState<string>();
  useEffect(() => {
    if (downloadingHere === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setQuietOver(downloadingHere);
    }, SPINNER_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [downloadingHere]);
  const wait = useSyncWait({
    isOffline: onItsWay === "offline",
    waitingFor:
      onItsWay === undefined ? undefined : `${hostPath ?? ""} ${tries}`,
  });
  const isShown =
    onItsWay !== undefined && (isMissing || quietOver === downloadingHere);
  let stage: "downloading" | "not-synced" | "waiting" | undefined;
  if (isShown) {
    if (wait === "not-synced") {
      stage = "not-synced";
    } else {
      stage = onItsWay === "downloading" ? "downloading" : "waiting";
    }
  }
  return {
    /** The service the file is on its way from. */
    service: answer?.service ?? "icloud-drive",
    stage,
    tryAgain: () => {
      setTries((count) => count + 1);
      void download.refetch();
      void state.refetch();
    },
  };
}
