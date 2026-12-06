import { storageLocationQueryOptions } from "@/client/lib/output-folder";
import { keepListening } from "@/client/lib/keep-listening";
import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

export function useNewTabReads(
  opened: RPCOutput["workspace"]["window"]["ensure"] | undefined,
) {
  // What a new tab shows, asked for as the window comes up rather than as the
  // tab mounts, so the page lays out from the cache instead of growing a
  // section at a time as each answer lands. The free trial's offer is the Add a provider sheet's one remote
  // answer, so it is in the cache before the sheet opens. A first launch's
  // window has no workspace to ask until setup places it, and loads again
  // once it does.
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!opened || window.api.initialSetupState?.facts.hasWorkspace === false) {
      return;
    }
    void queryClient.prefetchQuery(
      rpcClient.workspace.computer.places.queryOptions(),
    );
    void queryClient.prefetchQuery(storageLocationQueryOptions());
    void queryClient.prefetchQuery(rpcClient.billing.offer.queryOptions());
  }, [opened, queryClient]);
}

export function useComputerPlacesReadAgain() {
  const queryClient = useQueryClient();
  // The computer's places are read again when a folder disks and cloud
  // folders are mounted in changes, which main says, and when the window
  // comes forward, for what no watch reports (Windows' drives, a known folder
  // made). A screen mounting as its group comes up reads them from the cache
  // rather than asking main to list the mounts again.
  useEffect(() => {
    const places = rpcClient.workspace.computer.places.key();
    queryClient.setQueryDefaults(places, {
      staleTime: Number.POSITIVE_INFINITY,
    });
    const readAgain = () => {
      void queryClient.invalidateQueries({ queryKey: places });
    };
    window.addEventListener("focus", readAgain);
    const controller = new AbortController();
    void keepListening({
      onEach: readAgain,
      signal: controller.signal,
      start: (signal) =>
        rpcClient.workspace.computer.live.volumes.call(undefined, { signal }),
    });
    return () => {
      window.removeEventListener("focus", readAgain);
      controller.abort();
    };
  }, [queryClient]);
}
