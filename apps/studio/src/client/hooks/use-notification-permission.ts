import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

/** The button that opens the system's notification settings, once macOS has an answer and asks no more. */
// oxlint-disable-next-line studio/no-os-words -- shown only on macOS, the one system that asks before an app may notify
export const OPEN_NOTIFICATION_SETTINGS = "Open System Settings";

/**
 * What macOS says about the app's notifications, read again each time the
 * window takes focus, which is when someone returns from System Settings
 * having changed it: switching apps leaves the page visible, so the query
 * library's own refetch-on-focus never fires here. With it, the two ways to
 * change it: macOS's prompt, and its settings. `enabled` false reads nothing.
 * `onRefused` runs when the person turns macOS's prompt down.
 */
export function useNotificationPermission({
  enabled = true,
  onRefused,
}: { enabled?: boolean; onRefused?: () => void } = {}) {
  const { data, refetch } = useQuery(
    rpcClient.mac.notifications.status.queryOptions({ enabled }),
  );
  const { data: windowFocusChanged } = useQuery(
    rpcClient.utils.events.windowFocusChanged.experimental_liveOptions(),
  );
  const { isPending: isRequesting, mutate: request } = useMutation(
    rpcClient.mac.notifications.request.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t ask macOS about notifications", {
          cause: error,
        });
      },
      onSettled: () => {
        void refetch();
      },
      onSuccess: ({ error, granted }) => {
        // macOS refused without asking anyone: in development because the
        // build is not signed, which is the one case worth explaining.
        if (error !== undefined) {
          toast.error("macOS didn’t allow notifications", {
            cause: error,
            description: import.meta.env.DEV
              ? "Development builds aren’t signed, and macOS lets only a signed app notify."
              : undefined,
          });
        } else if (!granted) {
          onRefused?.();
        }
      },
    }),
  );
  // macOS says "denied" while its own prompt is still up, so nothing is read
  // until the prompt is answered.
  useEffect(() => {
    if (enabled && !isRequesting) {
      void refetch();
    }
  }, [enabled, isRequesting, windowFocusChanged, refetch]);
  const { mutate: openSettings } = useMutation(
    rpcClient.preferences.openNotificationSettings.mutationOptions(),
  );
  return {
    /** Whether banners show, once the app is allowed. */
    alerts: data?.alerts,
    isRequesting,
    openSettings: () => {
      openSettings(undefined);
    },
    request: () => {
      request(undefined);
    },
    /** Undefined until it is read. */
    status: data?.status,
  };
}
