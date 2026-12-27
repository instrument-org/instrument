import { manageProvider } from "@/client/atoms/manage-provider-modal";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/**
 * Opens a saved connection's own sheet by its id, on the field for a new key
 * with `replacesKey`, or Settings › Providers for one that is not saved.
 */
export function useManageConnection() {
  const openSettings = useOpenSettings();
  const { data: saved } = useQuery(
    rpcClient.workspace.providerConfig.live.list.experimental_liveOptions(),
  );
  return (id: string, options?: { replacesKey?: boolean }) => {
    const config = saved?.find((each) => each.id === id);
    if (config) {
      manageProvider(config, options);
    } else {
      openSettings({ tab: "Providers" });
    }
  };
}
