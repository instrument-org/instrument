import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { useRestartToUpdate } from "@/client/components/update-status-indicator";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useEffect, useEffectEvent, useRef } from "react";

/**
 * A check the person ran, followed in one toast while this window's sidebar
 * is put away, since the sidebar's top row is where its pills show. Only the
 * window it was asked from shows it (`askedHere`), whether by the command
 * menu, the app menu or Settings. The check before a restart (a `checking`
 * straight after `downloaded`) is the restart's, which says what it needs to
 * itself.
 */
export function UpdateCheckToast() {
  // Without the download's progress, so a tick draws nothing.
  const { data: status } = useQuery({
    ...rpcClient.updates.live.status.experimental_liveOptions(),
    select: (full) =>
      full && {
        askedHere: full.askedHere,
        notifyUser: full.notifyUser,
        type: full.type,
        version: "updateInfo" in full ? full.updateInfo?.version : undefined,
      },
  });
  const isSidebarOpen = useAtomValue(sidebarOpenAtom);
  const { restart } = useRestartToUpdate(status?.type);
  const check = useMutation(
    rpcClient.preferences.checkForUpdates.mutationOptions(),
  );
  const download = useMutation(
    rpcClient.updates.downloadUpdate.mutationOptions(),
  );
  const toastId = useRef<null | number | string>(null);
  const lastType = useRef(status?.type);

  const follow = useEffectEvent((next: NonNullable<typeof status>) => {
    const before = lastType.current;
    lastType.current = next.type;
    const id = toastId.current;
    if (id === null) {
      if (
        next.type === "checking" &&
        next.notifyUser &&
        next.askedHere &&
        before !== "downloaded" &&
        !isSidebarOpen
      ) {
        toastId.current = toast.loading("Checking for updates…");
      }
      return;
    }
    switch (next.type) {
      case "checking": {
        return;
      }
      case "available":
      case "downloading": {
        toast.loading(
          next.version
            ? `Downloading version ${next.version}…`
            : "Downloading the update…",
          { id },
        );
        return;
      }
      case "downloaded": {
        toastId.current = null;
        toast.success(
          next.version
            ? `Version ${next.version} is ready`
            : "An update is ready",
          {
            action: {
              label: "Restart",
              onClick: () => {
                void restart();
              },
            },
            id,
          },
        );
        return;
      }
      case "found": {
        toastId.current = null;
        toast.success(
          next.version
            ? `Version ${next.version} is available`
            : "An update is available",
          {
            action: {
              label: "Download",
              onClick: () => {
                download.mutate(undefined);
              },
            },
            id,
          },
        );
        return;
      }
      case "not-available": {
        toastId.current = null;
        toast.success(`${APP_NAME} is up to date`, { id });
        return;
      }
      case "error": {
        toastId.current = null;
        toast.error(
          before === "available" || before === "downloading"
            ? "Couldn’t download the update"
            : "Couldn’t check for updates",
          {
            action: {
              label: "Try again",
              onClick: () => {
                check.mutate();
              },
            },
            id,
          },
        );
        return;
      }
      default: {
        toastId.current = null;
        toast.dismiss(id);
      }
    }
  });

  useEffect(() => {
    if (status) {
      follow(status);
    }
  }, [status]);

  return null;
}
