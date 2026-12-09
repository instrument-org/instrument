import { displayLocale } from "@/client/lib/display-locale";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { ExternalLink } from "@/client/components/external-link";
import { Button } from "@/client/components/ui/button";
import { Card } from "@/client/components/ui/card";
import { Spinner } from "@/client/components/ui/spinner";
import { Switch } from "@/client/components/ui/switch";
import {
  showsAsRestarting,
  useInstallAsksForPassword,
  useInstallUpdate,
} from "@/client/components/use-install-update";
import { SCREEN_ROUTES } from "@/client/components/window/window-href";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { downloadLine } from "@/client/lib/update-progress";
import { cn, isLinux } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  APP_NAME,
  APP_REPO_URL,
  MANUAL_DOWNLOAD_URL,
} from "@instrument-org/shared";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "@/client/lib/toast";
import { type ReactNode } from "react";

import { ReportsAndUsage } from "./reports-and-usage";

/**
 * Which build this is and its updates, what reaches the team, then the source
 * and the licenses it ships with.
 */
export function AboutSection() {
  return (
    <div className="space-y-4">
      <h3 className="text-base font-semibold">About</h3>
      <About>
        <ReportsAndUsage />
      </About>
    </div>
  );
}

/**
 * About's cards under whichever heading shows them: Settings' About, or the
 * page inside Help. `children` are cards shown under the version's.
 */
export function About({ children }: { children?: ReactNode }) {
  const { data: appVersion, isLoading: isLoadingVersion } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );

  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );

  const checkForUpdatesMutation = useMutation(
    rpcClient.preferences.checkForUpdates.mutationOptions(),
  );
  const cancelDownloadMutation = useMutation(
    rpcClient.updates.cancelDownload.mutationOptions(),
  );
  const downloadUpdateMutation = useMutation(
    rpcClient.updates.downloadUpdate.mutationOptions(),
  );
  const setDownloadUpdatesAutomatically = useMutation(
    rpcClient.preferences.setDownloadUpdatesAutomatically.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );
  const { data: canCancelDownload } = useQuery(
    rpcClient.updates.canCancelDownload.queryOptions({ staleTime: Infinity }),
  );

  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const { install, restarting } = useInstallUpdate(updateState?.type);
  const asksForPassword = useInstallAsksForPassword();
  // The status the main process publishes on the way to a restart, said as
  // the restart from the press on.
  const showRestarting = showsAsRestarting(restarting, updateState?.type);

  const developerMode = useDeveloperMode();

  // A built-in page: a click walks this tab there, as a browser's settings
  // open its history.
  const releaseNotes = useOpenGestures(
    { href: SCREEN_ROUTES.whatsNew, kind: "screen" },
    { isLink: true },
  );

  const { data: appEnvironment } = useQuery({
    ...rpcClient.debug.getAppEnvironment.queryOptions(),
    enabled: developerMode,
  });

  const isUnpacked = appEnvironment?.isPackaged === false;

  const testDownloadNotification = useMutation(
    rpcClient.debug.trigger.testDownloadNotification.mutationOptions(),
  );

  const openLicensesMutation = useMutation(
    rpcClient.utils.openThirdPartyLicenses.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t open the licenses", { cause: error });
      },
    }),
  );

  const handleCheckForUpdates = () => {
    checkForUpdatesMutation.mutate();
  };

  const formatLastChecked = (date: Date) => {
    return (
      date.toLocaleDateString(displayLocale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      }) +
      " at " +
      date.toLocaleTimeString(displayLocale, {
        hour: "numeric",
        hour12: true,
        minute: "2-digit",
      })
    );
  };

  const lastChecked = preferences?.lastUpdateCheck
    ? new Date(preferences.lastUpdateCheck)
    : null;

  const restartingNote = (
    <div className="text-xs text-muted-foreground">
      {(updateState?.type === "installing" && updateState.notice) ||
        `${APP_NAME} is restarting to finish the update.`}
    </div>
  );

  // The version an update brings, from the check that found it until it is
  // installed.
  const updateVersion =
    updateState?.type === "downloading"
      ? updateState.version
      : updateState?.type === "available" ||
          updateState?.type === "canceled" ||
          updateState?.type === "downloaded" ||
          updateState?.type === "found"
        ? updateState.updateInfo?.version
        : undefined;

  // How far along a download is, drawn as a line along the card's foot.
  const downloadPercent = showRestarting
    ? undefined
    : updateState?.type === "downloading"
      ? updateState.progress.percent
      : updateState?.type === "available"
        ? 0
        : undefined;

  const getUpdateStatusContent = () => {
    if (showRestarting) {
      return restartingNote;
    }
    switch (updateState?.type) {
      case "available": {
        return (
          <div className="text-xs text-muted-foreground">Downloading…</div>
        );
      }
      case "canceled": {
        return (
          <div className="text-xs text-muted-foreground">Download canceled</div>
        );
      }
      case "found": {
        const size = updateSize(updateState.updateInfo);
        return size ? (
          <div className="text-xs text-muted-foreground tabular-nums">
            {size}
          </div>
        ) : null;
      }
      case "checking": {
        return (
          <div className="space-y-2">
            <div className="text-xs text-muted-foreground">
              Checking for updates...
            </div>
          </div>
        );
      }
      case "downloaded": {
        // Restart to update says the rest.
        if (!isLinux() && !asksForPassword) {
          return null;
        }
        return (
          <div className="text-xs text-muted-foreground">
            {isLinux() && "Installing takes a few minutes."}
            {isLinux() && asksForPassword && " "}
            {asksForPassword &&
              "Your computer will ask for your password first."}
          </div>
        );
      }
      case "downloading": {
        return (
          <div className="text-xs text-muted-foreground tabular-nums">
            {downloadLine(updateState)}
          </div>
        );
      }
      case "error": {
        return (
          <div className="text-xs text-destructive">
            Update failed: {updateState.message.slice(0, 100)}
            {updateState.message.length > 100 ? "..." : ""}
          </div>
        );
      }
      case "inactive": {
        return (
          <div className="text-xs text-muted-foreground">
            The app is running in development mode. Updates are not available.
          </div>
        );
      }
      case "installing": {
        return restartingNote;
      }
      case "not-available": {
        return (
          <div className="text-xs text-muted-foreground">
            You&rsquo;re up to date.
          </div>
        );
      }
      default: {
        return lastChecked ? (
          <div className="text-xs text-muted-foreground">
            Last checked for updates on {formatLastChecked(lastChecked)}.
          </div>
        ) : null;
      }
    }
  };

  const checkForUpdatesButton = (
    <Button
      disabled={checkForUpdatesMutation.isPending}
      onClick={handleCheckForUpdates}
    >
      {checkForUpdatesMutation.isPending ? "Checking..." : "Check for updates"}
    </Button>
  );

  const restartingButton = (
    <Button disabled>
      <Spinner className="size-3.5" delay={0} />
      Restarting…
    </Button>
  );

  const getActionButton = () => {
    if (showRestarting) {
      return restartingButton;
    }
    switch (updateState?.type) {
      case "available":
      case "downloading": {
        return canCancelDownload ? (
          <Button
            onClick={() => {
              cancelDownloadMutation.mutate(undefined);
            }}
          >
            Cancel
          </Button>
        ) : null;
      }
      case "checking": {
        return <Button disabled>Checking...</Button>;
      }
      case "canceled":
      case "found": {
        return (
          <Button
            disabled={downloadUpdateMutation.isPending}
            onClick={() => {
              downloadUpdateMutation.mutate(undefined);
            }}
          >
            Download
          </Button>
        );
      }
      case "downloaded": {
        return (
          <Button
            onClick={() => {
              void install();
            }}
          >
            Restart to update
          </Button>
        );
      }
      case "error": {
        return (
          <div className="flex gap-2">
            <Button onClick={handleCheckForUpdates}>Try again</Button>
            <Button asChild>
              <ExternalLink
                href={`${MANUAL_DOWNLOAD_URL}?ref=studio-settings-error`}
                target="_blank"
              >
                Download manually
              </ExternalLink>
            </Button>
          </div>
        );
      }
      case "inactive": {
        if (developerMode && isUnpacked) {
          return (
            <Button
              className="text-dev-700 dark:text-dev-300"
              disabled={testDownloadNotification.isPending}
              onClick={() => {
                testDownloadNotification.mutate(undefined);
              }}
            >
              Test download
            </Button>
          );
        }
        return checkForUpdatesButton;
      }
      case "installing": {
        return restartingButton;
      }
      default: {
        return checkForUpdatesButton;
      }
    }
  };

  return (
    <div className="space-y-3">
      <Card className="relative gap-0 overflow-hidden p-4">
        <div
          className="flex items-start justify-between gap-4"
          {...settingAnchor("version")}
        >
          <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
            {updateVersion && appVersion?.version ? (
              <div className="flex items-center gap-1.5 text-sm font-medium select-text">
                <span className="text-muted-foreground">
                  {appVersion.version}
                </span>
                <ArrowRightIcon
                  aria-label="to"
                  className="size-3 text-muted-foreground"
                />
                <span>{updateVersion}</span>
              </div>
            ) : (
              <div className="text-sm font-medium select-text">
                Version{" "}
                {isLoadingVersion
                  ? "Loading..."
                  : appVersion?.version || "Unknown"}
              </div>
            )}
            {getUpdateStatusContent()}
            <Button
              className="h-auto p-0 text-xs font-normal text-foreground"
              onAuxClick={releaseNotes.onAuxClick}
              onClick={releaseNotes.onClick}
              onContextMenu={releaseNotes.onContextMenu}
              variant="link"
            >
              What’s new
            </Button>
          </div>
          <div className="shrink-0">{getActionButton()}</div>
        </div>
        <label className="mt-3 flex items-center justify-between gap-4 border-t border-border pt-3">
          <span className="text-sm">Download updates automatically</span>
          <Switch
            checked={preferences?.downloadUpdatesAutomatically !== false}
            disabled={setDownloadUpdatesAutomatically.isPending}
            onCheckedChange={(on) => {
              setDownloadUpdatesAutomatically.mutate({ on });
            }}
          />
        </label>
        {downloadPercent !== undefined && (
          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-muted">
            <div
              className={cn(
                "h-full bg-primary transition-[width]",
                updateState?.type === "downloading" &&
                  updateState.waiting &&
                  "bg-muted-foreground/40",
              )}
              style={{ width: `${downloadPercent}%` }}
            />
          </div>
        )}
      </Card>
      {children}
      <Card className="bg-muted/30 p-4">
        <div className="space-y-3" {...settingAnchor("open-source")}>
          <div className="space-y-1">
            <div className="text-sm font-medium">Open source</div>
            <p className="text-xs text-muted-foreground">
              {APP_NAME} is open source and free to use. It also comes with
              programs from other projects, and you can read their licenses
              here.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild size="sm" variant="outline">
              <ExternalLink href={APP_REPO_URL} target="_blank">
                View source on GitHub
                <ArrowSquareOutIcon className="size-3.5" />
              </ExternalLink>
            </Button>
            <Button
              disabled={openLicensesMutation.isPending}
              onClick={() => {
                openLicensesMutation.mutate(undefined);
              }}
              size="sm"
              variant="outline"
            >
              Third-party licenses
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** The download's size, from the feed's files, where it names one. */
function updateSize(info: { files?: { size?: number }[] } | null | undefined) {
  const bytes = info?.files?.reduce((sum, file) => sum + (file.size ?? 0), 0);
  return bytes ? `${Math.round(bytes / 1e6)} MB` : undefined;
}
