import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/**
 * Whether this computer can encrypt what the app saves, and with what. Linux
 * only, where that depends on the password manager the desktop has.
 */
export function DebugSection() {
  const { data: safeStorageInfo } = useQuery(
    rpcClient.providerConfig.safeStorageInfo.queryOptions(),
  );

  if (!safeStorageInfo) {
    return null;
  }

  return (
    <SettingsSection title="Secure storage">
      <SettingsCard>
        <SettingsRow
          title="Encryption available"
          {...settingAnchor("secure-storage")}
        >
          <span
            className={cn(
              "text-sm font-medium",
              safeStorageInfo.isAvailable
                ? "text-success-700 dark:text-success-300"
                : "text-error-700 dark:text-error-300",
            )}
          >
            {safeStorageInfo.isAvailable ? "Yes" : "No"}
          </span>
        </SettingsRow>
        {safeStorageInfo.backend && (
          <SettingsRow
            description={
              safeStorageInfo.backend === "basic_text"
                ? "No password manager was found, so API keys and sign-ins are not saved and last only until you quit. To keep them, set up a password manager like gnome-libsecret or kwallet on your system."
                : undefined
            }
            title="Storage backend"
          >
            <span className="font-mono text-sm font-medium">
              {safeStorageInfo.backend}
            </span>
          </SettingsRow>
        )}
      </SettingsCard>
    </SettingsSection>
  );
}
