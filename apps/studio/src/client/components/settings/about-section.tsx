import { displayLocale } from "@/client/lib/display-locale";
import { BrandMark } from "@/client/components/brand-mark";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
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

/** A row of a card that is one link: its words, and at its end the mark of where it goes. */
const LINK_ROW_CLASS =
  "flex h-12 w-full items-center gap-3 px-4 text-left text-sm font-medium outline-none not-disabled:hover:bg-foreground/3 focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-ring/50 focus-visible:[outline-style:solid] disabled:opacity-50";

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

  // How far along a download is, drawn as a line along the card's foot.
  const downloadPercent = showRestarting
    ? undefined
    : updateState?.type === "downloading"
      ? updateState.progress.percent
      : updateState?.type === "available"
        ? 0
        : undefined;

  /** Where updates stand, the line under Download updates automatically. */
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
          <span className="text-destructive">
            Update failed: {updateState.message.slice(0, 100)}
            {updateState.message.length > 100 ? "…" : ""}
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

  return (
    <SettingsPageBody>
      {head}
      <SettingsCard className="relative">
        <div
          className="flex items-center gap-4 p-4"
          {...settingAnchor("version")}
        >
          <BrandMark className="size-12 shrink-0 drop-shadow-sm" />
          <div className="min-w-0 flex-1">
            <div className="text-[15px] leading-5 font-medium">{APP_NAME}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] leading-[18px] text-muted-foreground">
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
              <span aria-hidden>·</span>
              <Button
                className="h-auto p-0 text-[13px] font-medium text-foreground underline decoration-foreground/25 underline-offset-2"
                onAuxClick={releaseNotes.onAuxClick}
                onClick={releaseNotes.onClick}
                onContextMenu={releaseNotes.onContextMenu}
                variant="link"
              >
                What’s new
              </Button>
            </div>
            {updateStatus && (
              <div className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
                {updateStatus}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {getActionButton()}
          </div>
          {/* Inside the row, so the card rules no line of its own above it. */}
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
            <ExternalLink
              className={LINK_ROW_CLASS}
              href={APP_REPO_URL}
              target="_blank"
            >
              <span className="flex-1">View source on GitHub</span>
              <ArrowUpRightIcon className="size-3.5 text-muted-foreground" />
            </ExternalLink>
            <button
              className={LINK_ROW_CLASS}
              disabled={openLicensesMutation.isPending}
              onClick={() => {
                openLicensesMutation.mutate(undefined);
              }}
              type="button"
            >
              <span className="flex-1">Third-party licenses</span>
              <CaretRightIcon className="size-3.5 text-muted-foreground" />
            </button>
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
