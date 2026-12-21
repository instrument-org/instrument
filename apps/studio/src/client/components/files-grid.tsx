import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useShowChatFile } from "@/client/hooks/use-show-chat-file";
import {
  type FileType,
  getFileType,
  isMediaFile,
} from "@/shared/get-file-type";
import {
  isFileInChatFolder,
  isRootChatFile,
} from "@/client/lib/chat-file-visibility";
import { type OpenTarget } from "@/shared/open-target";
import { cn } from "@/client/lib/utils";
import { CHAT_FOLDER_NAMES } from "@instrument-org/workspace/client";
import { fork } from "radashi";

import { type CardVersion, CardVersionContext } from "./card-version";
import { FilePreviewCard } from "./file-preview-card";
import { FilePreviewListItem } from "./file-preview-list-item";
import { MEDIA_CARD_ASPECT } from "./media-card-shape";
import { MiddleOrOptionClickOpens } from "./middle-or-option-click-opens";
import { PictureCard, PicturePlaceholder, PictureRows } from "./picture-card";
import { VideoCard } from "./video-card";
import { VIDEO_PLACEHOLDER_RATIO } from "./video-skim";
import { Skeleton } from "./ui/skeleton";

/**
 * The columns row cards stand in, the same the media tiles above take, so a
 * lone tile's edge lands on one of these. Three only once there is room for a
 * filename beside a thumbnail in a third of the column. Shared with the
 * folders a reply names, which stand as row cards of their own.
 */
const ROW_CARD_GRID = "grid grid-cols-1 gap-2 @sm:grid-cols-2 @xl:grid-cols-3";

/**
 * The row card grid in the conversation's column, where the cards sit under
 * bubbles rather than in a pane: columns of at least 11rem, two across a chat
 * of the usual width, so the edges of a set line up.
 */
const CHAT_ROW_CARD_GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-2";

/**
 * The grid a set of row cards stands in, and the cell each takes. In the
 * conversation's column a card alone in its set is as wide as its name needs,
 * up to the column, keeping the room for its menu so it does not grow under
 * the pointer. Shared with the folders a reply names.
 */
export function rowCardLayout({
  chatColumn,
  count,
}: {
  chatColumn: boolean;
  count: number;
}) {
  const isLoneInChat = chatColumn && count === 1;
  return {
    keepsActionsRoom: isLoneInChat,
    cell: isLoneInChat
      ? "col-span-full max-w-full justify-self-start"
      : undefined,
    grid: chatColumn ? CHAT_ROW_CARD_GRID : ROW_CARD_GRID,
  };
}

interface FilesGridProps {
  alignEnd?: boolean;
  /**
   * Lays the cards out for the conversation's column rather than a pane: see
   * `rowCardLayout`, and a lone media tile takes the whole width.
   */
  chatColumn?: boolean;
  compact?: boolean;
  files: ViewerFile[];
  /**
   * Paths still being typed, each drawn as an empty tile in the place its card
   * will take.
   *
   * The point is the box, not the file: a half-typed path resolves to nothing,
   * so nothing is resolved. What it buys is that the row is already the height
   * it settles at when the finished line replaces the tile -- which matters
   * because a fence's last line is withheld until its closing fence arrives.
   *
   * Media reserves a tile, whose height follows from its width, and a file
   * drawn as a row card reserves a row card's box, whose height is its padding
   * around the thumbnail whatever the file. A file drawn any other way
   * reserves nothing.
   *
   * A path that is whole but whose place on the computer is not known yet is
   * held the same way.
   */
  pendingFilePaths?: readonly string[];
  // Takes the list as given instead of bucketing it by folder. For a set
  // an agent chose and ordered: the buckets exist to find the deliverables in
  // everything a turn touched, which is a judgment already made here, and they
  // drop anything outside the chat's folder -- including a shared folder's files.
  preserveOrder?: boolean;
  /** The version each card stands for, by its file's host path, where its chat numbers them. */
  versions?: ReadonlyMap<string, CardVersion>;
}

export function FilesGrid({
  alignEnd = false,
  chatColumn = false,
  compact = false,
  files,
  pendingFilePaths = [],
  preserveOrder = false,
  versions,
}: FilesGridProps) {
  const showChatFile = useShowChatFile();

  // A card here always came from a task's transcript, so the task's own path
  // is what the pane and the conversation address it by.
  const handleFileClick = (file: ViewerFile) => {
    showChatFile(chatPathOf(file));
  };

  const mainFiles = preserveOrder ? files : bucketByChatFolder(files);

  const [pictureFiles, mediaFiles] = fork(
    compact ? [] : mainFiles.filter(isMediaFile),
    standsInPictureRows,
  );
  const listFiles = compact
    ? mainFiles
    : mainFiles.filter((file) => !isMediaFile(file));
  const rowCardFiles = compact ? [] : listFiles.filter(hasRowCardPreview);
  const otherFiles = compact
    ? listFiles
    : listFiles.filter((file) => !hasRowCardPreview(file));

  // See `pendingFilePaths`.
  const pending = compact
    ? []
    : pendingFilePaths.map((filename) => ({ filename }));
  const [pendingMedia, pendingOthers] = fork(pending, isMediaFile);
  const [pendingPictures, pendingTiles] = fork(
    pendingMedia,
    standsInPictureRows,
  );
  const pendingRowCards = pendingOthers.filter(hasRowCardPreview);

  const mediaTileCount = mediaFiles.length + pendingTiles.length;
  const isSingleMediaFile = mediaTileCount === 1;

  // How wide one tile is, as a share of the row.
  //
  // Every section below is laid out on the same columns -- two of them, three
  // once the column is wide enough to read a row card at -- so that the edges
  // line up down the whole grid. A tile in a set takes one column; one on its
  // own is the reply's subject and takes all but the last, which is what gives
  // it an edge to line up on rather than a width of its own.
  //
  // Container queries, not viewport ones: the same grid is drawn in a message
  // column, a pane, and a card.
  const mediaTileWidth = cn(
    "shrink-0 grow-0",
    isSingleMediaFile
      ? chatColumn
        ? "w-full"
        : "w-full @xl:w-[calc((100%/3*2)-(0.5rem/3))]"
      : "w-[calc((100%/2)-(0.5rem/2))] @xl:w-[calc((100%/3)-(0.5rem*2/3))]",
  );
  const rowCards = rowCardLayout({
    chatColumn,
    count: rowCardFiles.length + pendingRowCards.length,
  });

  // And what shape it takes at that width. A tile in a set is square, so that
  // the row's height is settled before the slowest card in it arrives; a lone
  // tile has no row to agree with, and at this width a square one is a deep
  // band of empty card above and below a landscape picture. It takes the shape
  // the files an agent hands over are usually in instead.
  const mediaTileShape = isSingleMediaFile ? "wide" : "square";

  const gridSections = (
    <>
      {/* Pictures and videos stand at their own shapes, in rows that share a
          height, in the order they were named. */}
      {(pictureFiles.length > 0 || pendingPictures.length > 0) && (
        <PictureRows
          order={[
            ...pictureFiles.map((file) => file.hostPath),
            ...pendingPictures.map(pendingKey),
          ]}
        >
          {pictureFiles.map((file) => (
            <CardVersionContext
              key={file.hostPath}
              value={versions?.get(file.hostPath)}
            >
              <MiddleOrOptionClickOpens target={targetOf(file)}>
                {getFileType(file) === "video" ? (
                  <VideoCard
                    file={file}
                    onOpen={(at) => {
                      showChatFile(
                        chatPathOf(file),
                        at === undefined ? undefined : { time: at },
                      );
                    }}
                  />
                ) : (
                  <PictureCard
                    file={file}
                    onOpen={() => {
                      handleFileClick(file);
                    }}
                  />
                )}
              </MiddleOrOptionClickOpens>
            </CardVersionContext>
          ))}
          {pendingPictures.map((file) => (
            <PicturePlaceholder
              key={pendingKey(file)}
              layoutKey={pendingKey(file)}
              {...(getFileType(file) === "video"
                ? { ratio: VIDEO_PLACEHOLDER_RATIO }
                : {})}
            />
          ))}
        </PictureRows>
      )}

      {mediaTileCount > 0 && (
        <div className="@container">
          <div
            className={cn("flex flex-wrap gap-2", alignEnd && "justify-end")}
          >
            {mediaFiles.map((file) => (
              <div
                className={mediaTileWidth}
                data-slot="files-grid-media"
                key={file.hostPath}
              >
                <CardVersionContext value={versions?.get(file.hostPath)}>
                  <MiddleOrOptionClickOpens target={targetOf(file)}>
                    <FilePreviewCard
                      file={file}
                      onClick={() => {
                        handleFileClick(file);
                      }}
                      shape={mediaTileShape}
                    />
                  </MiddleOrOptionClickOpens>
                </CardVersionContext>
              </div>
            ))}
            {pendingTiles.map((file) => (
              <div
                className={mediaTileWidth}
                data-slot="files-grid-media"
                key={pendingKey(file)}
              >
                <Skeleton
                  className={cn(
                    "w-full rounded-2xl",
                    MEDIA_CARD_ASPECT[mediaTileShape],
                  )}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {(rowCardFiles.length > 0 || pendingRowCards.length > 0) && (
        <div className="@container">
          <div
            className={cn(rowCards.grid, alignEnd && "justify-items-end")}
            data-slot="files-grid-cards"
          >
            {rowCardFiles.map((file) => (
              <div
                className={rowCards.cell}
                data-slot="files-grid-card"
                key={file.hostPath}
              >
                <CardVersionContext value={versions?.get(file.hostPath)}>
                  <MiddleOrOptionClickOpens target={targetOf(file)}>
                    <FilePreviewCard
                      keepsActionsRoom={rowCards.keepsActionsRoom}
                      file={file}
                      onClick={() => {
                        handleFileClick(file);
                      }}
                    />
                  </MiddleOrOptionClickOpens>
                </CardVersionContext>
              </div>
            ))}
            {pendingRowCards.map((file) => (
              <div
                className={rowCards.cell}
                data-slot="files-grid-card"
                key={pendingKey(file)}
              >
                {/* A row card's height without its contents: its padding
                    around the thumbnail, which is the tallest thing in it, and
                    the border it takes in dark mode. */}
                <Skeleton className="w-56 max-w-full rounded-2xl py-3 dark:border dark:border-transparent">
                  <div className="h-11.5" />
                </Skeleton>
              </div>
            ))}
          </div>
        </div>
      )}

      {otherFiles.length > 0 && (
        <div
          className={cn(
            "flex flex-wrap items-start gap-2",
            alignEnd && "justify-end",
          )}
        >
          {otherFiles.map((file) => (
            <div className="h-12 max-w-48 min-w-0" key={file.hostPath}>
              <MiddleOrOptionClickOpens target={targetOf(file)}>
                <FilePreviewListItem
                  file={file}
                  onClick={() => {
                    handleFileClick(file);
                  }}
                />
              </MiddleOrOptionClickOpens>
            </div>
          ))}
        </div>
      )}
    </>
  );

  // Every path was filtered out above, so the grid has nothing to draw. Render
  // nothing rather than an empty box, which a flex parent still gives a gap.
  if (
    mainFiles.length === 0 &&
    pendingMedia.length === 0 &&
    pendingRowCards.length === 0
  ) {
    return null;
  }

  // Every file a reply named is drawn. What the agent chose to hand over is
  // the reply, so there is nothing here worth putting behind a control: a set
  // long enough to be in the way is a set the reader still has to be able to
  // see the end of.
  return <div className="flex flex-col gap-2">{gridSections}</div>;
}

// Groups a turn's changed files into the folders that reach the user, richest
// preview first within each. Root files cover a deliverable an agent saved to
// the root of the chat's folder.
function bucketByChatFolder(files: ViewerFile[]) {
  const [attachmentFiles, nonAttachmentFiles] = fork(files, (file) =>
    isFileInChatFolder(chatPathOf(file), CHAT_FOLDER_NAMES.attachments),
  );
  const [downloadFiles, nonDownloadFiles] = fork(nonAttachmentFiles, (file) =>
    isFileInChatFolder(chatPathOf(file), CHAT_FOLDER_NAMES.downloads),
  );
  const [rootFiles] = fork(nonDownloadFiles, (file) =>
    isRootChatFile(chatPathOf(file)),
  );

  const sortedAttachmentFiles = sortByRichPreview(attachmentFiles);
  const sortedDownloadFiles = sortByRichPreview(downloadFiles);
  const sortedRootFiles = sortByRichPreview(rootFiles);

  return [...sortedRootFiles, ...sortedAttachmentFiles, ...sortedDownloadFiles];
}

// Which types get a full-width preview row rather than a compact chip. Images
// and video are the exceptions: they have their rows above.
//
// Exhaustive rather than a list of matches, so a new `FileType` has to say
// which it is. As a list, adding the document types silently moved Word, Excel,
// PowerPoint and CSV attachments from rows to chips, because those files used
// to arrive here as `unknown` and `code`.
const ROW_CARD_PREVIEW: Record<FileType, boolean> = {
  archive: true,
  audio: true,
  code: true,
  csv: true,
  docx: true,
  excalidraw: true,
  html: true,
  image: false,
  iwork: true,
  jsonl: true,
  markdown: true,
  notebook: true,
  parquet: true,
  pdf: true,
  photoshop: true,
  pptx: true,
  sqlite: true,
  text: true,
  unknown: true,
  video: false,
  xlsx: true,
};

/** The key the room for a file with no card yet takes. */
function pendingKey(file: { filename: string }) {
  return `pending:${file.filename}`;
}

/** A picture or a video, which stand in `PictureRows`; drawings keep their media tiles. */
function standsInPictureRows(file: { filename: string; mimeType?: string }) {
  const type = getFileType(file);
  return type === "image" || type === "video";
}

/**
 * Whether the grid can hold the exact room for a file whose line is still
 * arriving: one drawn as a media tile, a picture or a row card. Not a file of
 * no known type, which is also every path still being typed (`output/ch`).
 */
export function reservesRoom(file: { filename: string }) {
  const type = getFileType(file);
  return type !== "unknown" && (isMediaFile(file) || ROW_CARD_PREVIEW[type]);
}

function hasRowCardPreview(file: { filename: string; mimeType?: string }) {
  return ROW_CARD_PREVIEW[getFileType(file)];
}

function sortByRichPreview(files: ViewerFile[]) {
  const [media, rest] = fork(files, isMediaFile);
  const [rowCard, other] = fork(rest, hasRowCardPreview);
  return [...media, ...rowCard, ...other];
}

/** The path the agent wrote for a file, which every card in this grid has. */
function chatPathOf(file: ViewerFile) {
  return file.chatFile?.filePath ?? file.hostPath;
}

/** A card's file as a link names it, for what a middle click on the card opens. */
function targetOf(file: ViewerFile): OpenTarget {
  return {
    ...(file.chatFile && { chatId: file.chatFile.chatId }),
    kind: "path",
    path: chatPathOf(file),
  };
}
