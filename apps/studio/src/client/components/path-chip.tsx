import { toastMissedPath } from "@/client/lib/locate-typed-path";
import { fileAddressOf } from "@/shared/bookmark-address";
import {
  FileSystemFolderGlyph,
  FileTypeIcon,
} from "@/client/components/extend/file-system-icons";
import {
  ChipButton,
  INLINE_CHIP_CLASS_NAME,
  INLINE_CHIP_ICON_CLASS_NAME,
  INLINE_CHIP_ICON_SLOT_CLASS_NAME,
} from "@/client/components/inline-link";
import { WindowContext } from "@/client/components/window/context";
import { type OpenAsk } from "@/client/components/window/open-ask";
import {
  type OpenDestination,
  openClickGestures,
  type OutsideApp,
  useBookmarkRow,
  useShowOpenMenu,
  useWindowPlaces,
} from "@/client/hooks/use-open-target";
import { rpcClient } from "@/client/rpc/client";
import {
  locateTypedPath,
  missedPathNotice,
} from "@/client/lib/locate-typed-path";
import { MAX_PATH_LABEL_LENGTH, shortPathLabel } from "@/client/lib/path-text";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import {
  fileAbsenceLabel,
  useFilePresence,
} from "@/client/hooks/use-file-presence";
import { getComputerFileAddress } from "@/client/lib/computer-file-url";
import { shownName, expandHomePath } from "@instrument-org/shared";
import { type TypedPath, typedFileName } from "@/shared/typed-path";
import { fileHref, folderHref, missingPathHref } from "@/shared/computer-href";
import { type ReactElement, type ReactNode, useContext } from "react";

import { OutsideHintTooltip } from "./outside-hint";

/**
 * The icon a path written in someone's words is drawn with, read from its
 * name alone: a file's by its extension, and a folder for a name with none
 * or a separator after it. What is really there is only known once it is
 * looked up.
 */
function PathIcon({
  className,
  path,
}: {
  className?: string;
  path: TypedPath;
}) {
  const fileName = typedFileName(path);
  return fileName ? (
    <FileTypeIcon className={className} fileName={fileName} />
  ) : (
    <FileSystemFolderGlyph className={className} />
  );
}

/**
 * Where to ask after the file a path names, for a path that names a file by
 * its name and is a real place on this computer as written: not a folder,
 * and not the agent's shell spelling of a Windows drive (`/c/Users`).
 */
function fileUrlOf(path: TypedPath) {
  if (typedFileName(path) === undefined) {
    return undefined;
  }
  const hostPath = expandHomePath(path.shown, window.api.homeDir);
  const isHostPath =
    window.electron.process.platform === "win32"
      ? /^(?:[a-z]:[\\/]|\\\\)/i.test(hostPath)
      : hostPath.startsWith("/");
  return isHostPath ? getComputerFileAddress(hostPath) || undefined : undefined;
}

/**
 * A path on this computer someone wrote into a message, as a chip with its
 * file or folder icon. A long one is shortened to where it starts and the
 * names at its end, the way a bare link is, and hovering it shows the whole
 * path.
 *
 * Drawn from the words, then a file is asked after once the chip comes near
 * the viewport, the way a reply's file cards are (`useFilePresence`), and
 * one that is gone is drawn faded and says so on hover. A folder is not
 * asked: the channel serves files, and its answer for a folder is the same
 * 404 a missing file gets. Nothing is asked while the words are typed, only
 * once they are sent. It opens where the window opens a place on the computer, a file in its
 * view and a folder as the folder view, whatever the chat itself can reach,
 * since the person who wrote it is the one opening it.
 */
export function PathChip({ path }: { path: TypedPath }) {
  const appWindow = useContext(WindowContext);
  const placesOf = useWindowPlaces();
  const bookmarkRow = useBookmarkRow();
  const showOpenMenu = useShowOpenMenu();
  const { absence, percent, ref, service } = useFilePresence<HTMLSpanElement>(
    fileUrlOf(path),
  );
  // Drawn faint while the file isn't here, missing or on its way; it opens either way.
  const isMissing = absence !== undefined;
  const icon = <PathIcon className={INLINE_CHIP_ICON_CLASS_NAME} path={path} />;
  const body = <PathChipBody icon={icon} text={shortPathLabel(path.shown)} />;
  const withWholePath = (chip: ReactElement, app?: OutsideApp) => (
    <OutsideHintTooltip
      app={app}
      content={
        <>
          <p className="break-all">{path.shown}</p>
          {absence !== undefined && (
            <p className="mt-1 opacity-70">
              {fileAbsenceLabel(absence, service, percent)}
            </p>
          )}
        </>
      }
      maxWidth="24rem"
    >
      {chip}
    </OutsideHintTooltip>
  );
  if (!appWindow) {
    return withWholePath(
      <span
        className={cn(INLINE_CHIP_CLASS_NAME, isMissing && "opacity-60")}
        ref={ref}
      >
        {body}
      </span>,
    );
  }
  const open = (options?: OpenAsk) => {
    void locateTypedPath(path).then((located) => {
      if (located.kind === "failed") {
        toastMissedPath(located, path.shown);
        return;
      }
      // A path with nothing at it opens a tab at it that says it can't find it.
      appWindow.openScreen(
        located.kind === "missing"
          ? missingPathHref(located.path, path.written, { place: path.place })
          : located.kind === "file"
            ? fileHref(located.path, { place: path.place })
            : folderHref(located.path),
        options,
      );
    });
  };
  // Where it is on this computer, for its own app or the file manager.
  const hostPath = async () => {
    const located = await locateTypedPath(path);
    if (located.kind === "failed" || located.kind === "missing") {
      throw new Error(missedPathNotice(located, path.shown));
    }
    return located.path;
  };
  const outsideApp: OutsideApp = {
    hostPath,
    isFolder: typedFileName(path) === undefined,
    key: path.typed,
  };
  const openOutside = () => {
    hostPath()
      .then((filepath) => rpcClient.utils.openPath.call({ filepath }))
      .catch((error: unknown) => {
        toast.error("Couldn’t open it", { cause: error });
      });
  };
  const destinations: OpenDestination[] = [
    {
      id: "open",
      label: "Open",
      run: () => {
        open();
      },
    },
    ...placesOf(open),
    {
      id: "openWith",
      keys: osConventions().altClick,
      label: "Open in Default App",
      opensInDefaultApp: hostPath,
      run: openOutside,
      startsGroup: true,
    },
    {
      ...bookmarkRow(async () => {
        const located = await locateTypedPath(path);
        if (located.kind === "failed" || located.kind === "missing") {
          throw new Error(missedPathNotice(located, path.shown));
        }
        return {
          title: shownName(located.path),
          url: fileAddressOf(located.path, {
            isFolder: located.kind === "folder",
          }),
        };
      }),
      startsGroup: true,
    },
    {
      id: "copy",
      label: "Copy Path",
      run: () => {
        void navigator.clipboard
          .writeText(path.written)
          .catch((error: unknown) => {
            toast.error("Couldn’t copy the path", { cause: error });
          });
      },
    },
  ];
  const clicks = openClickGestures({
    open: () => {
      open();
    },
    openInFront: () => {
      open({ gesture: "newTab" });
    },
    openInNewTab: () => {
      open({ gesture: "background" });
    },
    openOutside,
  });
  return withWholePath(
    <ChipButton
      className={cn(isMissing && "opacity-60")}
      onActivate={clicks.onClick}
      onAuxClick={clicks.onAuxClick}
      onContextMenu={(event) => {
        event.preventDefault();
        showOpenMenu(event, destinations);
      }}
      onMouseDown={clicks.onMouseDown}
      ref={ref}
    >
      {body}
    </ChipButton>,
    outsideApp,
  );
}

/**
 * A path's icon, then the path, on one line. A label still long after
 * shortening (a file with a long name) is one long word, so it breaks
 * wherever the line runs out rather than running out of the message, and
 * its first name stays on the icon's line so a line never ends on the icon
 * alone.
 */
function PathChipBody({ icon, text }: { icon: ReactNode; text: string }) {
  const lead = /^[^\\/]*[\\/]?[^\\/]*/.exec(text)?.[0] ?? "";
  const held =
    text.length <= MAX_PATH_LABEL_LENGTH
      ? text
      : lead.length <= 16
        ? lead
        : text.slice(0, 1);
  return (
    <>
      <span className="whitespace-nowrap">
        <span className={INLINE_CHIP_ICON_SLOT_CLASS_NAME}>{icon}</span>
        {held}
      </span>
      <span className="wrap-anywhere whitespace-pre-wrap">
        {text.slice(held.length)}
      </span>
    </>
  );
}
