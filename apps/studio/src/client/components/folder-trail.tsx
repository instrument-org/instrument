import { FoldingTrail } from "@/client/components/window/folding-trail";
import { useICloudApp } from "@/client/components/window/computer-volumes";
import { isInside } from "@/shared/window/host-path";
import { locationCrumbs } from "@/client/components/window/tab-location";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import {
  hasFilesView,
  revealInFileManager,
  showInFolder,
  openFolderLabel,
} from "@/client/lib/show-in-files";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { expandHomePath } from "@instrument-org/shared";
import { CloudIcon } from "@phosphor-icons/react/Cloud";
import { HardDriveIcon } from "@phosphor-icons/react/HardDrive";
import { HouseIcon } from "@phosphor-icons/react/House";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";

/**
 * The mark between two folders of a path: a small solid triangle, as the
 * Finder's path bar draws it, sitting on the middle of the line.
 */
function PathSeparator({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={cn(
        "inline-block h-[0.5em] w-[0.36em] shrink-0 align-middle text-muted-foreground/70",
        className,
      )}
      fill="currentColor"
      viewBox="0 0 5 7"
    >
      <path d="M0.5 0.4 L4.6 3.5 L0.5 6.6 Z" />
    </svg>
  );
}

/** Puts a path on the clipboard, saying so when it could not. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    toast.error("Couldn’t copy the path", { cause: error });
  }
}

/**
 * What can be done to one folder along a path: opening it, showing it in
 * the system's file manager when Files is what opens it, and copying its
 * path.
 */
function FolderPartMenu({ hostPath }: { hostPath: string }) {
  return (
    <ContextMenuContent>
      <ContextMenuItem
        onClick={() => {
          void showInFolder(hostPath, { kind: "folder" });
        }}
      >
        {openFolderLabel()}
      </ContextMenuItem>
      {hasFilesView() ? (
        <ContextMenuItem
          onClick={() => {
            void revealInFileManager(hostPath);
          }}
        >
          {osConventions().showInFileManager}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
      <ContextMenuItem
        onClick={() => {
          void copyText(hostPath);
        }}
      >
        Copy Path
      </ContextMenuItem>
    </ContextMenuContent>
  );
}

/** Where a name may break onto the next line, after a space, hyphen, underscore or dot, as Finder breaks one. */
const BREAK_AFTER = /(?<=[-_.\s])/;

/**
 * A folder's path as a person reads it, the way Files' location bar names
 * it: from the place it is in (iCloud Drive, a disk, or the home folder by
 * its own name), then each folder, with carets between and no mark on any:
 * what it sits in has the one mark. Always one line: short of room it gives
 * way as the Finder's path bar does (`FoldingTrail`), the folders in its
 * middle folding into ···, and pointing at a folder shows its whole name. `wrap`
 * shows the whole of it instead, onto as many lines as it takes, for a place
 * whose point is to say where something is (Info, Activity's details).
 * `endsAtParent` leaves out the folder itself where its name stands beside
 * the trail, save one with nothing above it.
 */
export function FolderTrail({
  className,
  endsAtParent = false,
  lastHasMenu = true,
  muteParents = false,
  onOpenFolder,
  path,
  wrap = false,
}: {
  className?: string;
  endsAtParent?: boolean;
  /** Whether the last folder has a menu of its own; off where what it sits in already offers one for that folder. */
  lastHasMenu?: boolean;
  muteParents?: boolean;
  /** Opens a folder of the path on a click on its name, given the folder's real path; without it the names are only text. */
  onOpenFolder?: (hostPath: string) => void;
  path: string;
  wrap?: boolean;
}) {
  const [isShort, setIsShort] = useState(false);
  const places = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const volumes = places.data?.volumes;
  const home = window.api.homeDir;
  const iCloudApp = useICloudApp(path);
  const crumbs = locationCrumbs(
    { kind: "folder", path },
    { home, iCloudApp, ...(volumes ? { volumes } : {}) },
  );
  const labels = crumbs.map((crumb) => crumb.label);
  const hostPath = expandHomePath(path, home);
  const Lead = iCloudApp ? CloudIcon : placeIcon(hostPath, volumes);
  // Its room is padding rather than a gap, so the trail's measure of it
  // counts the room too.
  const separator = (
    <span aria-hidden className="flex shrink-0 px-1">
      <PathSeparator />
    </span>
  );
  const whole = labels.join(" › ");
  if (wrap) {
    // Plain text that breaks where Finder breaks a name: at spaces, and
    // after a hyphen, underscore or dot. Each mark between folders keeps to
    // the start of the name after it, so no line begins or ends on one. A
    // right click copies the path itself, which selecting the words would
    // give with the marks lost.
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span
            aria-label={whole}
            className={cn("block min-w-0 select-text", className)}
          >
            {labels.map((label, at) => {
              const [first = "", ...rest] = label.split(BREAK_AFTER);
              return (
                <Fragment key={`${String(at)}:${label}`}>
                  {at > 0 ? <wbr /> : null}
                  <span className="whitespace-nowrap">
                    {at === 0 && Lead ? (
                      <Lead
                        aria-hidden
                        className="mr-1 inline size-3.5 align-[-0.15em]"
                      />
                    ) : null}
                    {at > 0 ? <PathSeparator className="mx-1" /> : null}
                    {first}
                  </span>
                  {rest.map((chunk, index) => (
                    <Fragment key={index}>
                      <wbr />
                      {chunk}
                    </Fragment>
                  ))}
                </Fragment>
              );
            })}
          </span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem
            onClick={() => {
              void showInFolder(hostPath, { kind: "folder" });
            }}
          >
            {openFolderLabel()}
          </ContextMenuItem>
          {hasFilesView() ? (
            <ContextMenuItem
              onClick={() => {
                void revealInFileManager(hostPath);
              }}
            >
              {osConventions().showInFileManager}
            </ContextMenuItem>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuItem
            onClick={() => {
              void copyText(hostPath);
            }}
          >
            Copy Path
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  }
  const trail = (
    <span
      aria-label={whole}
      className={cn(
        "flex min-w-0 cursor-default items-center select-text",
        className,
      )}
    >
      <FoldingTrail
        className="flex-1"
        foldsUnmarked
        labels={
          endsAtParent && labels.length > 1 ? labels.slice(0, -1) : labels
        }
        mark={() => null}
        onShortChange={setIsShort}
        part={(at, content) => {
          const crumbPath = crumbs[at]?.path;
          const partClass = cn(
            "flex min-w-0 items-center",
            muteParents && at < labels.length - 1 && "text-muted-foreground",
          );
          const shown =
            onOpenFolder && crumbPath !== undefined ? (
              <button
                className={cn(
                  partClass,
                  "rounded-sm hover:text-foreground hover:underline",
                )}
                onClick={() => {
                  onOpenFolder(expandHomePath(crumbPath, home));
                }}
                type="button"
              >
                {content}
              </button>
            ) : (
              <span className={partClass}>{content}</span>
            );
          return crumbPath === undefined ||
            (!lastHasMenu && at === labels.length - 1) ? (
            shown
          ) : (
            <ContextMenu>
              <ContextMenuTrigger asChild>{shown}</ContextMenuTrigger>
              <FolderPartMenu hostPath={expandHomePath(crumbPath, home)} />
            </ContextMenu>
          );
        }}
        separator={separator}
      />
    </span>
  );
  // Only a path that has given way says the whole of it, after a longer
  // rest than a tooltip takes, and under the path so it never covers the
  // folder a pointer is opening.
  return (
    <Tooltip delayDuration={1000}>
      <TooltipTrigger asChild>{trail}</TooltipTrigger>
      {isShort ? (
        <TooltipContent align="start" maxWidth="40rem" side="bottom">
          {whole}
        </TooltipContent>
      ) : null}
    </Tooltip>
  );
}

/**
 * The mark of the place a path starts at: the cloud or the drive for a place
 * the Files sidebar lists, the house for the home folder, or none.
 */
function placeIcon(
  path: string,
  volumes: { kind: string; path: string }[] = [],
): typeof HouseIcon | undefined {
  const home = window.api.homeDir;
  const place = volumes
    .filter((volume) => isInside(path, volume.path))
    .toSorted((a, b) => b.path.length - a.path.length)[0];
  // A place inside the home folder, iCloud Drive or a cloud service's folder,
  // starts the path; any other place holds the home folder, which does.
  const inPlace =
    place !== undefined &&
    (!isInside(path, home) ||
      (place.path !== home && isInside(place.path, home)));
  if (inPlace) {
    return place.kind === "cloud" ? CloudIcon : HardDriveIcon;
  }
  return isInside(path, home) ? HouseIcon : undefined;
}
