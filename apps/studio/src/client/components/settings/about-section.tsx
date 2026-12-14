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
import { ArrowCircleDownIcon } from "@phosphor-icons/react/ArrowCircleDown";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/ArrowCircleUp";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { WifiSlashIcon } from "@phosphor-icons/react/WifiSlash";
import { WrenchIcon } from "@phosphor-icons/react/Wrench";
import { XCircleIcon } from "@phosphor-icons/react/XCircle";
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
    ? new Date(preferences.lastUpdateCheck)
    : null;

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

  /** Where updates stand, the line under the app and its version. */
  const getUpdateStatus = (): UpdateStatus => {
    if (showRestarting || updateState?.type === "installing") {
      return {
        icon: <Spinner className="size-4" delay={0} />,
        note: updateState?.type === "installing" && updateState.notice,
        title: "Restarting to finish the update…",
      };
    }
    switch (updateState?.type) {
      case "available": {
        return {
          icon: <ArrowCircleDownIcon weight="fill" />,
          title: updateVersion
            ? `Downloading ${updateVersion}`
            : "Downloading update",
          wide: "Starting…",
        };
      }
      case "canceled": {
        return {
          icon: <XCircleIcon weight="fill" />,
          title: "Download canceled",
        };
      }
      case "found": {
        const size = updateSize(updateState.updateInfo);
        return {
          icon: <ArrowCircleDownIcon weight="fill" />,
          narrow: size,
          title: updateVersion
            ? `${updateVersion} is available`
            : "An update is available",
          wide: size,
        };
      }
      case "checking": {
        return {
          icon: <Spinner className="size-4" delay={0} />,
          title: "Checking for updates…",
        };
      }
      case "downloaded": {
        return {
          icon: <ArrowCircleUpIcon weight="fill" />,
          // Restart to update says the rest.
          note: (isLinux() || asksForPassword) && (
            <>
              {isLinux() && "Installing takes a few minutes."}
              {isLinux() && asksForPassword && " "}
              {asksForPassword &&
                "Your computer will ask for your password first."}
            </>
          ),
          title: updateVersion
            ? `${updateVersion} is ready`
            : "The update is ready",
        };
      }
      case "downloading": {
        const percent = `${Math.round(updateState.progress.percent)}%`;
        const downloading = updateVersion
          ? `Downloading ${updateVersion}`
          : "Downloading update";
        return updateState.waiting
          ? {
              icon: <WifiSlashIcon weight="fill" />,
              narrow: percent,
              title: "Waiting for network",
              wide: downloading,
            }
          : {
              icon: <ArrowCircleDownIcon weight="fill" />,
              narrow: percent,
              title: downloading,
              wide: downloadLine(updateState),
            };
      }
      case "error": {
        return {
          icon: (
            <WarningCircleIcon className="text-destructive" weight="fill" />
          ),
          note: (
            <>
              {/* An address or an error code has no place to break. */}
              <span className="block wrap-anywhere">
                {updateState.message.slice(0, 100)}
                {updateState.message.length > 100 ? "…" : ""}
              </span>
            </>
          ),
          noteLink: (
            <Button asChild variant="inline-link">
              <ExternalLink
                href={`${MANUAL_DOWNLOAD_URL}?ref=studio-settings-error`}
                target="_blank"
              >
                Download manually
              </ExternalLink>
            </Button>
          ),
          title: "Update failed",
          tone: "bad",
        };
      }
      case "inactive": {
        return {
          icon: <WrenchIcon weight="fill" />,
          title: "Updates are off",
          wide: "Development mode",
        };
      }
      case "not-available": {
        return {
          icon: <CheckCircleIcon weight="fill" />,
          middle: lastChecked ? checkedTime(lastChecked) : undefined,
          title: "Up to date",
          wide: lastChecked ? checkedAt(lastChecked) : undefined,
        };
      }
      default: {
        // Before the first check there is nothing to say: the button alone.
        return lastChecked
          ? {
              quiet: true,
              title: checkedAt(lastChecked, "Checked for updates"),
              titleShort: checkedAt(lastChecked),
            }
          : {};
      }
    }
  };

  const checkForUpdatesButton = (
    <Button
      disabled={checkForUpdatesMutation.isPending}
      onClick={handleCheckForUpdates}
      className={statusButton}
      size="sm"
    >
      {updateState || lastChecked ? "Check now" : "Check for updates"}
    </Button>
  );

  const getActionButton = () => {
    if (showRestarting || updateState?.type === "checking") {
      return null;
    }
    switch (updateState?.type) {
      case "available":
      case "downloading": {
        return canCancelDownload ? (
          <Button
            onClick={() => {
              cancelDownloadMutation.mutate(undefined);
            }}
            className={statusButton}
            size="sm"
          >
            Cancel
          </Button>
        ) : null;
      }
      case "canceled":
      case "found": {
        return (
          <Button
            disabled={downloadUpdateMutation.isPending}
            onClick={() => {
              downloadUpdateMutation.mutate(undefined);
            }}
            className={statusButton}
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
            className={statusButton}
            size="sm"
            variant="brand"
          >
            Restart to update
          </Button>
        );
      }
      case "error": {
        return (
          <Button
            className={statusButton}
            onClick={handleCheckForUpdates}
            size="sm"
          >
            Try again
          </Button>
        );
      }
      case "inactive": {
        if (developerMode && isUnpacked) {
          return (
            <Button
              className={cn(statusButton, "text-dev-700 dark:text-dev-300")}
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
        return null;
      }
      default: {
        return checkForUpdatesButton;
      }
    }
  };

  const status = getUpdateStatus();
  const detailed = Boolean(status.wide || status.middle || status.narrow);
  const button = getActionButton();

  return (
    <SettingsPageBody>
      {head}
      <div className="flex flex-col gap-3">
        {/* The app and its version, then where updates stand. */}
        <SettingsCard className="@container/version-card">
          <div
            className="flex items-center gap-3.5 p-4"
            {...settingAnchor("version")}
          >
            <BrandMark className="size-12 shrink-0 drop-shadow-sm" />
            <div className="@container min-w-0 flex-1">
              <div className="text-[15px] leading-5 font-medium">
                {APP_NAME}
              </div>
              {/* The version and What's new share a line, a dot between
                them. Only a card too narrow for both stacks them, with no
                dot left at a line's end. */}
              <div className="mt-0.5 flex flex-col items-start gap-x-1.5 text-caption text-muted-foreground @[11.5rem]:flex-row @[11.5rem]:items-center">
                <span className="select-text">
                  {isLoadingVersion
                    ? "Loading…"
                    : `Version ${appVersion?.version || "Unknown"}`}
                </span>
                <span aria-hidden className="hidden @[11.5rem]:inline">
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
          </div>
          {/* One short line and one button, which never share a line with
            anything long: a note or an error goes under both. The detail
            after the dot gets shorter as the card narrows, then goes. */}
          <div className="px-4 py-3 text-caption">
            {downloadPercent !== undefined && (
              <div
                aria-label="Download progress"
                aria-valuemax={100}
                aria-valuemin={0}
                aria-valuenow={Math.round(downloadPercent)}
                className="mt-1 mb-2 h-1.5 overflow-hidden rounded-full bg-foreground/8"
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
            {/* The words, with the button beside them. A status with a note
              puts its button under the note on a card under 400px, where a
              note beside a button has no room. */}
            <div
              className={cn(
                "flex",
                status.note
                  ? "flex-col @[25rem]/version-card:flex-row @[25rem]/version-card:items-start @[25rem]/version-card:gap-2"
                  : "items-center gap-2",
              )}
            >
              {status.title && (
                <div className="min-w-0 flex-1">
                  <div className="flex min-h-8 items-center gap-2">
                    {status.icon && (
                      <span className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
                        {status.icon}
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 items-baseline tabular-nums">
                      <span
                        className={cn(
                          status.quiet
                            ? "text-muted-foreground"
                            : "font-medium",
                          status.tone === "bad" && "text-destructive",
                          detailed ? "shrink-0" : "truncate",
                          status.titleShort &&
                            "hidden @[25rem]/version-card:inline",
                        )}
                      >
                        {status.title}
                      </span>
                      {status.titleShort && (
                        <span className="truncate text-muted-foreground @[25rem]/version-card:hidden">
                          {status.titleShort}
                        </span>
                      )}
                      {status.wide && (
                        <StatusDetail className="hidden @[25rem]/version-card:inline">
                          {status.wide}
                        </StatusDetail>
                      )}
                      {status.middle && (
                        <StatusDetail className="hidden @[22.5rem]/version-card:inline @[25rem]/version-card:hidden">
                          {status.middle}
                        </StatusDetail>
                      )}
                      {status.narrow && (
                        <StatusDetail
                          className={
                            status.middle
                              ? "@[22.5rem]/version-card:hidden"
                              : "@[25rem]/version-card:hidden"
                          }
                        >
                          {status.narrow}
                        </StatusDetail>
                      )}
                    </span>
                  </div>
                  {status.note && (
                    <div
                      className={cn(
                        "-mt-1 text-pretty text-muted-foreground @[25rem]/version-card:pb-1",
                        status.icon && "pl-6",
                      )}
                    >
                      {status.note}
                      {status.noteLink && (
                        <span className="mt-2 hidden @[25rem]/version-card:block">
                          {status.noteLink}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
              {button && (
                <div
                  className={cn(
                    "flex min-h-8 shrink-0 items-center gap-3",
                    status.note &&
                      "@max-[25rem]/version-card:mt-3.5 @max-[25rem]/version-card:pb-1",
                    status.note &&
                      status.icon &&
                      "@max-[25rem]/version-card:pl-6",
                  )}
                >
                  {button}
                  {status.noteLink && (
                    <span className="@[25rem]/version-card:hidden">
                      {status.noteLink}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        </SettingsCard>
        <SettingsCard>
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
      </div>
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

/**
 * A status line button on a card under 400px: a step smaller, its words the
 * size of the status beside it.
 */
const statusButton =
  "@max-[25rem]/version-card:h-7 @max-[25rem]/version-card:px-2.5 @max-[25rem]/version-card:text-caption";

/**
 * What the status line says. `wide`, `middle` and `narrow` are the detail
 * after the title at each width of the card, each left out where there is
 * nothing short enough to say; `note` is a line of its own under both.
 */
type UpdateStatus = {
  icon?: ReactNode;
  middle?: string;
  narrow?: string;
  note?: ReactNode;
  /** A link that goes with the note: under it, or beside the button on a narrow card. */
  noteLink?: ReactNode;
  /** A status that is only when updates were last checked, in gray. */
  quiet?: boolean;
  title?: string;
  /** The title on a card too narrow for it. */
  titleShort?: string;
  /** A failure, its title in red. */
  tone?: "bad";
  wide?: string;
};

function StatusDetail({
  children,
  className,
}: {
  children: string;
  className: string;
}) {
  return (
    <span className={cn("truncate text-muted-foreground", className)}>
      <span aria-hidden className="px-1">
        ·
      </span>
      {children}
    </span>
  );
}

function timeOfDay(date: Date) {
  return date.toLocaleTimeString(displayLocale, {
    hour: "numeric",
    hour12: true,
    minute: "2-digit",
  });
}

function startOfToday(now: Date) {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return today;
}

/** The time alone for a check made today, and nothing for an older one. */
function checkedTime(date: Date, now = new Date()) {
  return date.getTime() >= startOfToday(now).getTime()
    ? `Checked ${timeOfDay(date)}`
    : undefined;
}

/**
 * When the app last checked for updates, as a person says it: Checked today
 * at 9:41 PM, or on the day's date at the time.
 */
function checkedAt(date: Date, checked = "Checked", now = new Date()) {
  const today = startOfToday(now);
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const time = timeOfDay(date);
  if (date.getTime() >= today.getTime()) {
    return `${checked} today at ${time}`;
  }
  if (date.getTime() >= yesterday.getTime()) {
    return `${checked} yesterday at ${time}`;
  }
  const day = date.toLocaleDateString(displayLocale, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
  return `${checked} on ${day} at ${time}`;
}

/** The download's size, from the feed's files, where it names one. */
function updateSize(info: { files?: { size?: number }[] } | null | undefined) {
  const bytes = info?.files?.reduce((sum, file) => sum + (file.size ?? 0), 0);
  return bytes ? `${Math.round(bytes / 1e6)} MB` : undefined;
}
