import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { displayLocale } from "@/client/lib/display-locale";
import { BrandMark } from "@/client/components/brand-mark";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsLinkRow,
  SettingsPageBody,
  SettingsPageHead,
  SettingsSection,
  SettingsSwitchRow,
} from "@/client/components/settings/settings-layout";
import { ExternalLink } from "@/client/components/external-link";
import { Button } from "@/client/components/ui/button";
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
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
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
    <About head={<SettingsPageHead title="About" />}>
      <ReportsAndUsage />
    </About>
  );
}

/**
 * About's cards under whichever heading shows them: Settings' About, which
 * passes its own as `head`, or the page inside Help. `children` are sections
 * shown under the version's card.
 */
export function About({
  children,
  head,
}: {
  children?: ReactNode;
  head?: ReactNode;
}) {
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

  const lastChecked = preferences?.lastUpdateCheck
    ? `Last checked ${whenChecked(new Date(preferences.lastUpdateCheck))}.`
    : null;

  const restartingNote =
    (updateState?.type === "installing" && updateState.notice) ||
    `${APP_NAME} is restarting to finish the update.`;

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

  // How far along a download is, a bar over the status line.
  const downloadPercent = showRestarting
    ? undefined
    : updateState?.type === "downloading"
      ? updateState.progress.percent
      : updateState?.type === "available"
        ? 0
        : undefined;

  /** Where updates stand, the line under the version and its buttons. */
  const getUpdateStatus = (): ReactNode => {
    if (showRestarting) {
      return restartingNote;
    }
    switch (updateState?.type) {
      case "available": {
        return "Downloading…";
      }
      case "canceled": {
        return "Download canceled";
      }
      case "found": {
        const size = updateSize(updateState.updateInfo);
        return size ? (
          <span className="tabular-nums">An update is available ({size}).</span>
        ) : (
          "An update is available."
        );
      }
      case "checking": {
        return "Checking for updates…";
      }
      case "downloaded": {
        // Restart to update says the rest.
        if (!isLinux() && !asksForPassword) {
          return null;
        }
        return (
          <>
            {isLinux() && "Installing takes a few minutes."}
            {isLinux() && asksForPassword && " "}
            {asksForPassword &&
              "Your computer will ask for your password first."}
          </>
        );
      }
      case "downloading": {
        return (
          <span className="tabular-nums">{downloadLine(updateState)}</span>
        );
      }
      case "error": {
        return (
          <span className="flex items-start gap-1.5 text-destructive">
            <WarningCircleIcon
              className="mt-0.5 size-3.5 shrink-0"
              weight="fill"
            />
            {/* An address or an error code has no place to break. */}
            <span className="min-w-0 wrap-anywhere">
              Update failed: {updateState.message.slice(0, 100)}
              {updateState.message.length > 100 ? "…" : ""}
            </span>
          </span>
        );
      }
      case "inactive": {
        return "The app is running in development mode. Updates are not available.";
      }
      case "installing": {
        return restartingNote;
      }
      case "not-available": {
        return lastChecked
          ? `You’re up to date. ${lastChecked}`
          : "You’re up to date.";
      }
      default: {
        return lastChecked;
      }
    }
  };

  const checkForUpdatesButton = (
    <Button
      disabled={checkForUpdatesMutation.isPending}
      onClick={handleCheckForUpdates}
      size="sm"
    >
      {checkForUpdatesMutation.isPending ? "Checking…" : "Check for updates"}
    </Button>
  );

  const restartingButton = (
    <Button disabled size="sm">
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
            size="sm"
          >
            Cancel
          </Button>
        ) : null;
      }
      case "checking": {
        return (
          <Button disabled size="sm">
            Checking…
          </Button>
        );
      }
      case "canceled":
      case "found": {
        return (
          <Button
            disabled={downloadUpdateMutation.isPending}
            onClick={() => {
              downloadUpdateMutation.mutate(undefined);
            }}
            size="sm"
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
            size="sm"
            variant="brand"
          >
            Restart to update
          </Button>
        );
      }
      case "error": {
        return (
          <>
            <Button asChild size="sm">
              <ExternalLink
                href={`${MANUAL_DOWNLOAD_URL}?ref=studio-settings-error`}
                target="_blank"
              >
                Download manually
              </ExternalLink>
            </Button>
            <Button onClick={handleCheckForUpdates} size="sm">
              Try again
            </Button>
          </>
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
              size="sm"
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

  const updateStatus = getUpdateStatus();
  // How wide the card is before its buttons stand beside the words rather
  // than under them: wide enough that the version line, What's new included,
  // still fits on one line beside them. That is widest for a failed update's
  // two buttons, then for a line with both versions on it.
  const beside =
    !showRestarting && updateState?.type === "error"
      ? {
          buttons:
            "@[34rem]/version-card:col-start-3 @[34rem]/version-card:col-end-4 @[34rem]/version-card:row-start-1 @[34rem]/version-card:mt-0",
          row: "@[34rem]/version-card:grid-cols-[auto_minmax(0,1fr)_auto]",
          status:
            "@[34rem]/version-card:col-start-2 @[34rem]/version-card:col-end-4 @[34rem]/version-card:mt-1.5",
        }
      : updateVersion
        ? {
            buttons:
              "@[33rem]/version-card:col-start-3 @[33rem]/version-card:col-end-4 @[33rem]/version-card:row-start-1 @[33rem]/version-card:mt-0",
            row: "@[33rem]/version-card:grid-cols-[auto_minmax(0,1fr)_auto]",
            status:
              "@[33rem]/version-card:col-start-2 @[33rem]/version-card:col-end-4 @[33rem]/version-card:mt-1.5",
          }
        : {
            buttons:
              "@[28rem]/version-card:col-start-3 @[28rem]/version-card:col-end-4 @[28rem]/version-card:row-start-1 @[28rem]/version-card:mt-0",
            row: "@[28rem]/version-card:grid-cols-[auto_minmax(0,1fr)_auto]",
            status:
              "@[28rem]/version-card:col-start-2 @[28rem]/version-card:col-end-4 @[28rem]/version-card:mt-1.5",
          };

  return (
    <SettingsPageBody>
      {head}
      <SettingsCard className="@container/version-card">
        {/* The app and its version, then where updates stand, then what
          can be done about it. In a wide card the buttons stand beside the
          words and the status runs under both, so a long one never wraps
          in the words' column; in a narrow one the three stack, the status
          and the buttons from the card's edge. */}
        <div
          className={cn(
            "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 p-4",
            beside.row,
          )}
          {...settingAnchor("version")}
        >
          <BrandMark className="row-start-1 size-12 shrink-0 drop-shadow-sm" />
          <div className="@container row-start-1 min-w-0">
            <div className="text-[15px] leading-5 font-medium">{APP_NAME}</div>
            {/* The version and What's new share a line, a dot between them.
              Only a card too narrow for both, with the buttons already under
              the words, stacks them, with no dot left at a line's end. */}
            <div
              className={cn(
                "mt-0.5 flex flex-col items-start gap-x-1.5 text-caption text-muted-foreground",
                updateVersion
                  ? "@[15.5rem]:flex-row @[15.5rem]:items-center"
                  : "@[11.5rem]:flex-row @[11.5rem]:items-center",
              )}
            >
              {updateVersion && appVersion?.version ? (
                <span className="flex items-center gap-1.5 select-text">
                  Version {appVersion.version}
                  <ArrowRightIcon aria-label="to" className="size-3" />
                  <span className="text-foreground">{updateVersion}</span>
                </span>
              ) : (
                <span className="select-text">
                  {isLoadingVersion
                    ? "Loading…"
                    : `Version ${appVersion?.version || "Unknown"}`}
                </span>
              )}
              <span
                aria-hidden
                className={cn(
                  "hidden",
                  updateVersion ? "@[15.5rem]:inline" : "@[11.5rem]:inline",
                )}
              >
                ·
              </span>
              <Button
                onAuxClick={releaseNotes.onAuxClick}
                onClick={releaseNotes.onClick}
                onContextMenu={releaseNotes.onContextMenu}
                variant="inline-link"
              >
                What’s new
              </Button>
            </div>
          </div>
          {(updateStatus || downloadPercent !== undefined) && (
            <div
              className={cn(
                "col-span-2 row-start-2 mt-3 flex flex-col gap-2 text-caption text-muted-foreground",
                beside.status,
              )}
            >
              {downloadPercent !== undefined && (
                <div
                  aria-label="Download progress"
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={Math.round(downloadPercent)}
                  className="mt-1 h-1.5 overflow-hidden rounded-full bg-foreground/8"
                  role="progressbar"
                >
                  <div
                    className={cn(
                      "h-full rounded-full bg-brand-500 transition-[width]",
                      updateState?.type === "downloading" &&
                        updateState.waiting &&
                        "bg-muted-foreground/40",
                    )}
                    style={{ width: `${downloadPercent}%` }}
                  />
                </div>
              )}
              {updateStatus && <div>{updateStatus}</div>}
            </div>
          )}
          <div
            className={cn(
              "col-span-2 row-start-3 mt-3 flex flex-wrap items-center gap-2 empty:hidden",
              beside.buttons,
            )}
          >
            {getActionButton()}
          </div>
        </div>
        <SettingsSwitchRow title="Download updates automatically">
          <Switch
            checked={preferences?.downloadUpdatesAutomatically !== false}
            disabled={setDownloadUpdatesAutomatically.isPending}
            onCheckedChange={(on) => {
              setDownloadUpdatesAutomatically.mutate({ on });
            }}
          />
        </SettingsSwitchRow>
      </SettingsCard>
      {children}
      <div {...settingAnchor("open-source")}>
        <SettingsSection
          description={`${APP_NAME} is open source and free to use.`}
          title="Open source"
        >
          <SettingsCard>
            <SettingsLinkRow asChild>
              <ExternalLink href={APP_REPO_URL} target="_blank">
                <span className="flex-1">View source on GitHub</span>
                <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
              </ExternalLink>
            </SettingsLinkRow>
            <SettingsLinkRow
              disabled={openLicensesMutation.isPending}
              onClick={() => {
                openLicensesMutation.mutate(undefined);
              }}
            >
              <span className="flex-1">Third-party licenses</span>
              <CaretRightIcon className="size-3.5 text-muted-foreground" />
            </SettingsLinkRow>
          </SettingsCard>
        </SettingsSection>
      </div>
    </SettingsPageBody>
  );
}

/** When the app last checked for updates, as a person says it: today at 9:41 PM, or on the day's date at the time. */
function whenChecked(date: Date, now = new Date()) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = date.toLocaleTimeString(displayLocale, {
    hour: "numeric",
    hour12: true,
    minute: "2-digit",
  });
  if (date.getTime() >= today.getTime()) {
    return `today at ${time}`;
  }
  if (date.getTime() >= yesterday.getTime()) {
    return `yesterday at ${time}`;
  }
  const day = date.toLocaleDateString(displayLocale, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `on ${day} at ${time}`;
}

/** The download's size, from the feed's files, where it names one. */
function updateSize(info: { files?: { size?: number }[] } | null | undefined) {
  const bytes = info?.files?.reduce((sum, file) => sum + (file.size ?? 0), 0);
  return bytes ? `${Math.round(bytes / 1e6)} MB` : undefined;
}
