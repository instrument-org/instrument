import { useShownSince } from "@/client/hooks/use-shown-since";
import { shownName } from "@instrument-org/shared";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import {
  fileAbsenceLabel,
  useFilePresence,
} from "@/client/hooks/use-file-presence";
import { useComputerNames } from "@/client/hooks/use-computer-names";
import { useComputersHolding } from "@/client/hooks/use-computers-holding";
import {
  keepMiddleButtonFromScrolling,
  useOpenGestures,
} from "@/client/hooks/use-open-target";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import { getComputerFileUrl, KEPT_COPY } from "@/client/lib/computer-file-url";
import { getFileKindLabel, getFileType } from "@/shared/get-file-type";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  isAddressableChatFilePath,
  isFolderPath,
  parseFilesBlock,
} from "@instrument-org/workspace/client";
import { ArrowUpRightIcon } from "@phosphor-icons/react/ArrowUpRight";
import { fork } from "radashi";
import { useContext, useState } from "react";

import { type CardVersion } from "./card-version";
import { ClipsDrawnContext } from "./clips-drawn-context";
import { FileTypeIcon } from "./extend/file-system-icons";
import { FolderRowCard, UnreachableFileRowCard } from "./file-preview-card";
import {
  type AbsentVersion,
  FilesGrid,
  reservesRoom,
  ROW_CARD_GRID,
} from "./files-grid";
import { FilesLayoutContext } from "./files-layout-context";
import { CardFileVersionsContext } from "./transcript/card-file-versions-context";
import { useTranscriptHostPaths } from "./transcript/transcript-data";
import { useRestoreFileVersion } from "./window/file-versions";
import { SystemFolderIcon } from "./icons/folder-glyph";
import { MarkdownChatContext } from "./markdown-chat-context";
import { MiddleOrOptionClickOpens } from "./middle-or-option-click-opens";
import { OutsideHintTooltip } from "./outside-hint";
import { VersionTag } from "./version-tag";

/**
 * Renders a ```files fence: the files the agent chose to show, in the order it
 * listed them. A line ending in a slash is a folder, which is how a reply
 * hands over a set of files at once rather than a set of lines.
 *
 * This is the agent's own presentation, so it is not the change list. It shows
 * what the agent named and nothing it did not, wherever the file lives -- which
 * is the point, now that a shared folder is somewhere the agent can write and
 * a watcher on the chat's folder cannot see.
 *
 * Every card is drawn from its path and the id of the reply that named it,
 * without asking disk whether the file is there. A transcript is a record of
 * what a reply handed over, and whether those bytes still exist is a question
 * with a different answer every minute; the honest time to ask it is when
 * someone acts on the file. An image answers it for free -- the file channel it
 * loads from is a static file server, so the thumbnail either loads or 404s onto
 * the fallback card.
 *
 * The id rides in the URL because two replies naming one path that was
 * rewritten between them would otherwise ask for the same URL, and the renderer
 * hands the second one the picture it already decoded for the first. That is
 * how a reply reporting a change draws the file as it was before it.
 */
export function AgentFilesBlock({
  chatColumn,
  className,
  content,
  isArriving = false,
}: {
  /** Lays the cards out for the conversation's column; see `FilesGrid`. */
  chatColumn?: boolean;
  /** Replaces the block's own margins, for a column that spaces its rows itself. */
  className?: string;
  content: string;
  /** The fence has not closed yet, so its last line may still be being typed. */
  isArriving?: boolean;
}) {
  // A fence still arriving ends mid-path: the model has typed `work/ch` of
  // `work/chart.png`, and an optimistic card would be drawn and replaced on
  // every further keystroke. A line is finished once a newline follows it.
  const lineBreak = content.lastIndexOf("\n");
  const settledContent = isArriving ? content.slice(0, lineBreak + 1) : content;
  const named = parseFilesBlock(settledContent).filter(isDrawablePath);
  const isDrawnAbove = useIsDrawnAbove(named);
  const paths = named.filter((path) => !isDrawnAbove(path));

  // The line still being typed, which the grid holds a place for without
  // drawing. Every fence has one until it closes -- the code node drops the
  // newline before the closing fence, so the last path is unfinished by this
  // reckoning right up to the frame the closing fence arrives in, and that is
  // the frame it would otherwise arrive in unannounced.
  //
  // Only a file path whose card the grid can reserve an exact box for: media
  // or a row card (`reservesRoom`). Folders take a grid of their own above it.
  const pendingPath = isArriving
    ? parseFilesBlock(content.slice(lineBreak + 1))
        .filter(isDrawablePath)
        .find(
          (path) =>
            !isFolderPath(path) &&
            reservesRoom({ filename: path }) &&
            !paths.includes(path) &&
            !isDrawnAbove(path),
        )
    : undefined;

  return (
    <FilePathsGrid
      chatColumn={chatColumn}
      className={className}
      isHeld={isArriving}
      paths={paths}
      pendingFilePath={pendingPath}
    />
  );
}

/**
 * Whether a path is a clip the transcript draws itself (`ClipsDrawnContext`),
 * named as the reply was given it or by another path to the same file. A video
 * whose place is not known yet is taken for one until it is.
 */
function useIsDrawnAbove(paths: readonly string[]) {
  const { chatId } = useContext(MarkdownChatContext);
  const clips = useContext(ClipsDrawnContext);
  const hostPaths = useTranscriptHostPaths(
    clips.length === 0 ? [] : [...clips, ...paths],
    chatId,
  );
  return (path: string) => {
    if (clips.length === 0 || getFileType({ filename: path }) !== "video") {
      return false;
    }
    const place = hostPaths[path];
    return (
      place === undefined ||
      clips.includes(path.replace(/^\.\//, "")) ||
      (place !== null && clips.some((clip) => hostPaths[clip] === place))
    );
  };
}

/**
 * A list of paths, drawn as the grid a reply shows its files in.
 *
 * Shared rather than inlined because a second producer draws the same thing:
 * the retired `data-fileChanges` part, which is how a task from before the
 * fence still shows what a turn produced. Two grids that are meant to be
 * indistinguishable should not be two pieces of code.
 */
export function FilePathsGrid({
  chatColumn = false,
  className,
  isHeld = false,
  paths,
  pendingFilePath,
}: {
  /** Lays the cards out for the conversation's column; see `FilesGrid`. */
  chatColumn?: boolean;
  /** Replaces the grid's own margins, for a column that spaces its rows itself. */
  className?: string;
  /**
   * Laid out but out of sight, as while its fence streams: each new card
   * would re-lay the row under the pointer, so the cards load their pictures
   * and shapes in the room they will take and show together, fading in, once
   * it closes. Lines in the list layout never move one another and show as
   * they come.
   */
  isHeld?: boolean;
  paths: string[];
  pendingFilePath?: string;
}) {
  const [wasHeld, setWasHeld] = useState(isHeld);
  if (isHeld && !wasHeld) {
    setWasHeld(true);
  }
  const { assetVersion, chatId } = useContext(MarkdownChatContext);
  const since = useShownSince();
  const versions = useContext(CardFileVersionsContext);
  const layout = useContext(FilesLayoutContext);
  const showChatFile = useShowChatFile();
  const restore = useRestoreFileVersion(chatId);
  const [folderPaths, filePaths] = fork(paths, isFolderPath);
  // The reply names files as the task knows them; the screen shows them by
  // where they are. A file the task cannot reach is drawn as its line and
  // nothing more, and one not yet translated as the room its card will take.
  const hostPaths = useTranscriptHostPaths(filePaths, chatId);
  const folderHostPaths = useTranscriptHostPaths(
    folderPaths.map((path) => path.slice(0, -1)),
    chatId,
  );
  // Where a file that isn't here is, when another computer has it.
  const holding = useComputersHolding(chatId, filePaths);
  // Where an earlier version is, when another computer has its copy.
  const computers = useComputerNames(
    filePaths.flatMap((path) => {
      const version = versions?.get(path);
      return version?.isHere === false && version.awayOn !== undefined
        ? [version.awayOn]
        : [];
    }),
  );
  /** The version a path's card stands for, when its contents are not here; its label waits for the computer's name. */
  const absentVersion = (path: string) => {
    const version = versions?.get(path);
    if (version?.isHere !== false) {
      return;
    }
    const { awayOn, number } = version;
    const computer = awayOn === undefined ? undefined : computers.get(awayOn);
    let label: string | undefined;
    if (awayOn === undefined) {
      label = fileAbsenceLabel("missing");
    } else if (computer !== undefined) {
      label = `On ${computer}`;
    }
    return { label, number };
  };
  const missingLabel = (path: string) => {
    const computer = holding[path];
    return computer === undefined
      ? fileAbsenceLabel("missing")
      : `On ${computer}`;
  };

  if (
    chatId === undefined ||
    (paths.length === 0 && pendingFilePath === undefined)
  ) {
    return null;
  }

  // Answered, and with no place here: still drawn, as missing or as on the
  // computer that has it. A path not answered yet is absent and waits for
  // its answer.
  const isUnreachable = (path: string) =>
    (hostPaths[path] === null || holding[path] !== undefined) &&
    !absentVersion(path);

  const fileOf = (filePath: string): undefined | ViewerFile => {
    // A file a later turn changed is drawn from the copy this one kept.
    const version = versions?.get(filePath);
    if (version?.isHere && version.copy !== undefined) {
      return {
        filename: shownName(filePath),
        hostPath: version.copy,
        chatFile: { filePath: version.copy, chatId },
        url: getComputerFileUrl({ hostPath: version.copy, version: KEPT_COPY }),
      };
    }
    const absent = absentVersion(filePath);
    if (absent) {
      // Its place in the grid alone: the file there now is another version.
      return absent.label === undefined
        ? undefined
        : {
            filename: shownName(filePath),
            hostPath: filePath,
            chatFile: { filePath, chatId },
            url: "",
          };
    }
    const hostPath = hostPaths[filePath];
    if (!hostPath || holding[filePath] !== undefined) {
      return;
    }
    return {
      filename: shownName(filePath),
      hostPath,
      chatFile: { filePath, chatId },
      url: getComputerFileUrl({ hostPath, version: assetVersion ?? since }),
    };
  };

  // Folders and files interleave here, because a line is a line and the order
  // is the reply's. The grid below cannot: it lays its files out by shape, so
  // the folders take a row of their own above them.
  if (layout === "list") {
    return (
      <div
        className={cn(
          "not-prose my-2 flex flex-col gap-1 first:mt-0 last:mb-0",
          className,
        )}
        data-reply-files=""
      >
        {paths.map((path) =>
          isFolderPath(path) ? (
            <FolderLine
              chatId={chatId}
              key={path}
              onClick={() => {
                showChatFile(path);
              }}
              path={path}
            />
          ) : (
            <FileLine
              chatId={chatId}
              file={absentVersion(path) ? undefined : fileOf(path)}
              isUnreachable={isUnreachable(path) || !!absentVersion(path)}
              key={path}
              missingLabel={absentVersion(path)?.label ?? missingLabel(path)}
              number={versions?.get(path)?.number}
              onClick={() => {
                showChatFile(path);
              }}
              path={path}
            />
          ),
        )}
      </div>
    );
  }

  const absent = new Map<string, AbsentVersion>();
  for (const path of filePaths) {
    const { label, number } = absentVersion(path) ?? {};
    if (label !== undefined) {
      absent.set(path, { label, number });
    }
  }
  // Once the chat has a second version of a file, each card for it shows its
  // number, and one drawn from this reply's copy, since a later turn changed
  // the file, opens that version and puts it back from its menu.
  const cardVersions = new Map<string, CardVersion>();
  for (const path of filePaths) {
    const version = versions?.get(path);
    const shown = fileOf(path);
    if (!version?.isHere || version.number === undefined || !shown) {
      continue;
    }
    const { copy, number } = version;
    const file = hostPaths[path];
    cardVersions.set(
      shown.hostPath,
      copy === undefined || !file
        ? { number }
        : {
            number,
            open: () => {
              showChatFile(copy);
            },
            restore: () => {
              void restore({
                copy,
                file,
                said: `Restored version ${String(number)}`,
              });
            },
          },
    );
  }
  const unreachablePaths = filePaths.filter(isUnreachable);
  return (
    <div
      data-reply-files=""
      className={cn(
        "not-prose my-4 flex flex-col gap-2 first:mt-0 last:mb-0",
        isHeld
          ? "invisible"
          : wasHeld &&
              "animate-in duration-300 fade-in-0 motion-reduce:animate-none",
        className,
      )}
    >
      {folderPaths.length > 0 && (
        <div className="@container">
          <div className={ROW_CARD_GRID} data-slot="files-grid-cards">
            {folderPaths.map((path) => (
              <div data-slot="files-grid-card" key={path}>
                <MiddleOrOptionClickOpens
                  target={{ chatId, kind: "path", path }}
                >
                  <FolderRowCard
                    hostPath={folderHostPaths[path.slice(0, -1)] ?? undefined}
                    onClick={() => {
                      showChatFile(path);
                    }}
                    path={path}
                  />
                </MiddleOrOptionClickOpens>
              </div>
            ))}
          </div>
        </div>
      )}
      <FilesGrid
        absent={absent}
        chatColumn={chatColumn}
        files={filePaths.map(fileOf).filter((file) => file !== undefined)}
        pendingFilePaths={[
          ...filePaths.filter((path) => !isUnreachable(path) && !fileOf(path)),
          ...(pendingFilePath === undefined ? [] : [pendingFilePath]),
        ]}
        preserveOrder
        versions={cardVersions}
      />
      {unreachablePaths.length > 0 && (
        <div className="@container">
          <div className={ROW_CARD_GRID} data-slot="files-grid-cards">
            {unreachablePaths.map((path) => (
              <div data-slot="files-grid-card" key={path}>
                <UnreachableFileRowCard
                  label={missingLabel(path)}
                  path={path}
                />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * One file as a line: the shape a fence takes in the conversation's narrow
 * column. The kind beside the name is the one the row cards say ("Text file",
 * "Markdown"), and a file that is no longer there says so in its place, the
 * line staying where the reply put it. A file with no place on the computer
 * yet is the line alone, since there is nothing to ask after.
 */
function FileLine({
  chatId,
  file,
  isUnreachable,
  missingLabel,
  number,
  onClick,
  path,
}: {
  /** The chat whose reply named it, which the path is read against. */
  chatId: ChatId;
  file: undefined | ViewerFile;
  /** This computer has no place for the path, so the line reads as missing. */
  isUnreachable: boolean;
  /** What a missing line says in place of its kind. */
  missingLabel: string;
  /** The version the line stands for, once the chat has a second version of the file. */
  number: number | undefined;
  onClick: () => void;
  path: string;
}) {
  const filename = shownName(path);
  const presence = useFilePresence<HTMLButtonElement>(file?.url);
  const { ref } = presence;
  const isMissing = isUnreachable || presence.isMissing;
  const gestures = useOpenGestures({ chatId, kind: "path", path });
  // A missing file opens nothing, so the line stops being a control: a press
  // that could only end in an error is not offered.
  return (
    <OutsideHintTooltip
      app={isMissing ? undefined : gestures.outsideApp}
      detail={filename}
      maxWidth="24rem"
    >
      <button
        className={cn(
          "flex h-8 w-full items-center gap-2 rounded-md border border-border bg-card px-2 text-left text-xs",
          isMissing ? "text-muted-foreground" : "hover:bg-accent/50",
        )}
        disabled={isMissing}
        onAuxClick={gestures.onAuxClick}
        onClick={gestures.opening(onClick).onClick}
        onContextMenu={isMissing ? undefined : gestures.onContextMenu}
        onMouseDown={keepMiddleButtonFromScrolling}
        ref={ref}
        type="button"
      >
        <FileTypeIcon
          className={cn("size-4", isMissing && "opacity-50")}
          fileName={filename}
        />
        <span className="flex min-w-0 flex-1">
          <MiddleTruncate extension text={filename} />
        </span>
        {number !== undefined && (!isMissing || file === undefined) && (
          <VersionTag className="h-4 text-[10px]" number={number} />
        )}
        <span className="shrink-0 text-[10px] text-muted-foreground">
          {presence.iCloud
            ? fileAbsenceLabel(
                presence.iCloud,
                presence.service,
                presence.percent,
              )
            : isMissing
              ? missingLabel
              : getFileKindLabel({ filename })}
        </span>
        {!isMissing && (
          <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
        )}
      </button>
    </OutsideHintTooltip>
  );
}

/**
 * One folder as a line, beside the files of the same fence: the mark a folder
 * wears everywhere else in the app, its name, and the word for what it is
 * where a file says its kind.
 *
 * The origin is not asked. It serves files, so a folder has no answer there,
 * and the answer it gives instead is a 404 -- which is a line reading "Missing"
 * over a folder that is sitting right where the reply said it was.
 */
function FolderLine({
  chatId,
  onClick,
  path,
}: {
  /** The chat whose reply named it, which the path is read against. */
  chatId: ChatId;
  onClick: () => void;
  path: string;
}) {
  const gestures = useOpenGestures({ chatId, kind: "path", path });
  return (
    <OutsideHintTooltip
      app={gestures.outsideApp}
      detail={shownName(path)}
      maxWidth="24rem"
    >
      <button
        className="flex h-8 w-full items-center gap-2 rounded-md border border-border bg-card px-2 text-left text-xs hover:bg-accent/50"
        onAuxClick={gestures.onAuxClick}
        onClick={gestures.opening(onClick).onClick}
        onContextMenu={gestures.onContextMenu}
        onMouseDown={keepMiddleButtonFromScrolling}
        type="button"
      >
        <SystemFolderIcon className="size-4 shrink-0" />
        <span className="flex min-w-0 flex-1">
          <MiddleTruncate text={shownName(path)} />
        </span>
        <span className="shrink-0 text-[10px] text-muted-foreground">
          Folder
        </span>
        <ArrowUpRightIcon className="size-3 shrink-0 text-muted-foreground" />
      </button>
    </OutsideHintTooltip>
  );
}

// Whether a line in the fence is worth drawing a card for: a path this app can
// address, that also reads as a file reference at all.
//
// The second half is what a fence needs and a link does not. A link was written
// as a link, while a fence is a block of lines, so a stray sentence inside one
// should be ignored rather than drawn as a card naming it. No model in the
// evals has put one there; this is what keeps the first one that does from
// reading as a bug in the file itself.
function isDrawablePath(path: string): boolean {
  return (
    isAddressableChatFilePath(path) &&
    (path.includes("/") || /\.[a-z0-9]{1,8}$/i.test(path))
  );
}
