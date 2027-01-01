import { InstrumentLead } from "@/client/components/toast-brand-leads";
import { downloadLine } from "@/client/lib/update-progress";
import { useRestartToUpdate } from "@/client/components/update-status-indicator";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useEffectEvent, useRef } from "react";

/**
 * A check the person ran, followed in one toast whether or not the sidebar
 * and its update pill are showing: the command menu's, the app menu's or an
 * `update` link's, which brings the window up with the person's eyes on it.
 * Only the window it was asked from shows it (`askedHere`); a check whose
 * own place shows it (Settings, What's new, the pill) notes no window. The
 * check before a restart (a `checking` straight after `downloaded`) is the
 * restart's, which says what it needs to itself.
 */
export function UpdateCheckToast() {
  const { data: status } = useQuery({
    ...rpcClient.updates.live.status.experimental_liveOptions(),
    select: (full) =>
      full && {
        askedHere: full.askedHere,
        download: full.type === "downloading" ? full : undefined,
        notifyUser: full.notifyUser,
        type: full.type,
        version:
          full.type === "downloading"
            ? full.version
            : "updateInfo" in full
              ? full.updateInfo?.version
              : undefined,
      },
  });
  const { data: installed } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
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
        before !== "downloaded"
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
            ? `Downloading version ${next.version}`
            : "Downloading the update",
          {
            id,
            lead: <InstrumentLead />,
            line: next.download && downloadLine(next.download),
            progress: next.download?.progress.percent ?? 0,
          },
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
            lead: <InstrumentLead />,
            line: undefined,
            progress: undefined,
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
            lead: <InstrumentLead />,
          },
        );
        return;
      }
      case "not-available": {
        toastId.current = null;
        toast.success(`${APP_NAME} is up to date`, {
          id,
          lead: <InstrumentLead />,
          line: installed && `Version ${installed.version}`,
        });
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
            // Its red mark takes the lead's place.
            lead: undefined,
            line: undefined,
            progress: undefined,
          },
        );
        return;
      }
      case "canceled":
      case "inactive":
      case "installing": {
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
