import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { computerFolderOptions } from "@/client/lib/live-computer-folder";
import { rpcClient } from "@/client/rpc/client";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useState } from "react";

import { ICloudFileWait, nearestFolderThere, NotFound } from "./not-found";
import { useICloudFileWait } from "./use-icloud-file-wait";
import { type GoFiles } from "./use-files-step";

/** How often a tab whose folder is gone looks for it again while it is up. */
const ROOT_RECHECK_MS = 3000;

/**
 * What the Computer page shows where its root folder's contents were, once
 * that folder has gone: null while it is there.
 */
export function useRootNotFound({
  go,
  hostPathOf,
  listings,
  root,
  rootHostPath,
  settled,
}: {
  go: GoFiles;
  hostPathOf: (prefix: string, base?: string) => string;
  listings: readonly { data?: unknown; isError: boolean }[];
  root: string;
  rootHostPath: string | undefined;
  settled: boolean;
}) {
  const queryClient = useQueryClient();
  // The folder the tab is rooted at going ends its listing with a failed
  // read, as a folder under it does, and the listing the cache still holds
  // would go on showing what was in it. The tab stays at it, as a browser
  // tab stays at a page that failed to load, and says so where its contents
  // were, with the way up to the nearest folder above it still there. A read
  // that failed for a folder still there shows what it last listed.
  const isRootUnread = settled && listings[0]?.isError === true;
  const [goneRoot, setGoneRoot] = useState<{ root: string; there: string }>();
  useEffect(() => {
    if (!isRootUnread || !rootHostPath) {
      return;
    }
    let isCurrent = true;
    void nearestFolderThere(rootHostPath)
      .then((there) => {
        if (isCurrent && there !== rootHostPath) {
          setGoneRoot({ root, there });
        }
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [isRootUnread, rootHostPath, root]);
  const isRootNotFound =
    isRootUnread && rootHostPath !== undefined && goneRoot?.root === root;
  // Asked again while it is on screen, so a folder put back shows again.
  const rereadRoot = () => {
    void queryClient.invalidateQueries({
      queryKey: computerFolderOptions({ id: WINDOW_ID, path: hostPathOf("") })
        .queryKey,
    });
  };
  // Asks whether the folder is back before reading it: a read of a listing
  // that never had one goes back to loading until it fails again, which
  // flashed the loading state in place of this one every few seconds.
  const recheckRoot = useEffectEvent(() => {
    if (!rootHostPath) {
      return;
    }
    void rpcClient.files.missing
      .call({ paths: [rootHostPath] })
      .then(({ missing }) => {
        if (!missing.includes(rootHostPath)) {
          rereadRoot();
        }
      })
      .catch(() => {
        // The next tick asks again, and the page already says the folder
        // is gone, so a failed check has nothing new to show.
      });
  });
  const isRootNotFoundShown = useIsActiveTab() && isRootNotFound;
  useEffect(() => {
    if (!isRootNotFoundShown) {
      return;
    }
    const timer = setInterval(recheckRoot, ROOT_RECHECK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isRootNotFoundShown]);
  // A folder in iCloud Drive that hasn't arrived is waited for, never called
  // gone; one the tab has listed was here, so it has gone
  // (`useICloudFileWait`).
  const iCloudWait = useICloudFileWait({
    hostPath: isRootNotFound ? rootHostPath : undefined,
    isMissing: isRootNotFound,
    wasHere: listings[0]?.data !== undefined,
  });
  const rootNotFound =
    isRootNotFound && rootHostPath && iCloudWait.stage ? (
      <ICloudFileWait
        hostPath={rootHostPath}
        kind="folder"
        onShowFolder={() => {
          go({ path: "", root: goneRoot.there, type: "walk" });
        }}
        onTryAgain={() => {
          iCloudWait.tryAgain();
          rereadRoot();
        }}
        service={iCloudWait.service}
        stage={iCloudWait.stage}
      />
    ) : isRootNotFound && rootHostPath ? (
      <NotFound
        hostPath={rootHostPath}
        kind="folder"
        onShowFolder={() => {
          go({ path: "", root: goneRoot.there, type: "walk" });
        }}
        onTryAgain={rereadRoot}
      />
    ) : null;
  return rootNotFound;
}
