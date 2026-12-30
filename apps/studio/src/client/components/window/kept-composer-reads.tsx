import { useModelList } from "@/client/hooks/use-model-list";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/**
 * Keeps the live reads every composer makes open for the window's life, so
 * the composer of a new tab, which comes and goes with the tab, reads them as
 * they stand rather than starting each again, the model list fetched afresh
 * among them.
 */
export function KeptComposerReads() {
  useModelList();
  useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  useQuery(rpcClient.notices.live.signedOut.experimental_liveOptions());
  return null;
}
