import { Button } from "@/client/components/ui/button";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";

// oxlint-disable studio/no-os-words -- shown only on macOS, the one system with iCloud Drive's app folders
/**
 * Under the top of iCloud Drive while macOS keeps its app folders from
 * Instrument. The first read asks for the iCloud Drive permission, and macOS
 * never asks twice, so after that the switch in System Settings is the only
 * way in.
 */
export function ICloudAccessBanner() {
  const openSettings = useMutation(
    rpcClient.features.openPrivacySettings.mutationOptions(),
  );
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t px-4 py-3 text-xs text-muted-foreground">
      <p className="min-w-0 flex-1 leading-5">
        Some folders in iCloud Drive need your permission before Instrument can
        show them. You can turn on iCloud Drive for Instrument in System
        Settings.
      </p>
      <Button
        onClick={() => {
          openSettings.mutate({ pane: "FilesAndFolders" });
        }}
        size="sm"
        variant="outline"
      >
        Open System Settings
      </Button>
    </div>
  );
}
// oxlint-enable studio/no-os-words
