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
import { FilePreviewCard, UnreachableFileRowCard } from "./file-preview-card";
import { FilePreviewListItem } from "./file-preview-list-item";
import { MEDIA_CARD_ASPECT } from "./media-card-shape";
import { MiddleOrOptionClickOpens } from "./middle-or-option-click-opens";
import {
  AbsentVersionCard,
  PictureCard,
  PicturePlaceholder,
  PictureRows,
} from "./picture-card";
import { VideoCard } from "./video-card";
import { VIDEO_PLACEHOLDER_RATIO } from "./video-skim";
import { Skeleton } from "./ui/skeleton";

/**
 * The columns row cards stand in: one, and two where each has room for a
 * name to be read beside its thumbnail, none wider than a card gets. Shared
 * with the folders a reply names, which stand as row cards of their own.
 */
export const ROW_CARD_GRID =
  "grid grid-cols-[minmax(0,20rem)] gap-2 @lg:grid-cols-[repeat(2,minmax(0,20rem))]";

/** A card for a version of a file whose contents are not on this computer. */
export interface AbsentVersion {
  /** Where they are, or that they are missing. */
  label: string;
  number: number | undefined;
}

interface FilesGridProps {
  /** The files whose cards stand for a version not on this computer, by host path: each keeps its place and opens nothing. */
  absent?: ReadonlyMap<string, AbsentVersion>;
  alignEnd?: boolean;
  /**
   * Lays the media tiles out for the conversation's column rather than a
   * pane: a lone one takes the whole width.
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
  absent,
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

  // A drawing with no contents here has no picture for a tile, only a row.
  const standsAsMedia = (file: ViewerFile) =>
    isMediaFile(file) &&
    (standsInPictureRows(file) || !absent?.has(file.hostPath));
  const [pictureFiles, mediaFiles] = fork(
    compact ? [] : mainFiles.filter(standsAsMedia),
    standsInPictureRows,
  );
  const listFiles = compact
    ? mainFiles
    : mainFiles.filter((file) => !standsAsMedia(file));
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
  // The tiles are laid out on columns of their own, two of them and three once
  // there is room. A tile in a set takes one column; one on its own is the
  // reply's subject and takes all but the last.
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
          {pictureFiles.map((file) => {
            const missing = absent?.get(file.hostPath);
            if (missing) {
              return (
                <AbsentVersionCard
                  filename={file.filename}
                  isVideo={getFileType(file) === "video"}
                  key={file.hostPath}
                  label={missing.label}
                  layoutKey={file.hostPath}
                  number={missing.number}
                />
              );
            }
            return (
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
            );
          })}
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
                {/* The tile's box, and the room of the line under it. */}
                <Skeleton
                  className={cn(
                    "mb-7 w-full rounded-2xl",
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
            className={cn(ROW_CARD_GRID, alignEnd && "justify-items-end")}
            data-slot="files-grid-cards"
          >
            {rowCardFiles.map((file) => {
              const missing = absent?.get(file.hostPath);
              return (
                <div data-slot="files-grid-card" key={file.hostPath}>
                  {missing ? (
                    <UnreachableFileRowCard
                      label={missing.label}
                      number={missing.number}
                      path={chatPathOf(file)}
                    />
                  ) : (
                    <CardVersionContext value={versions?.get(file.hostPath)}>
                      <MiddleOrOptionClickOpens target={targetOf(file)}>
                        <FilePreviewCard
                          file={file}
                          onClick={() => {
                            handleFileClick(file);
                          }}
                        />
                      </MiddleOrOptionClickOpens>
                    </CardVersionContext>
                  )}
                </div>
              );
            })}
            {pendingRowCards.map((file) => (
              <div data-slot="files-grid-card" key={pendingKey(file)}>
                {/* A row card's box without its contents: its edge and its
                    padding around the thumbnail, the tallest thing in it. */}
                <Skeleton className="rounded-xl border border-transparent py-2.5">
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
