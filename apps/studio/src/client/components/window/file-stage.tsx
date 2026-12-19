import { type FileSystemFileItem } from "@/client/components/extend/file-system-types";
import { getFileType } from "@/shared/get-file-type";
import { cn } from "@/client/lib/utils";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { FileThumbnail } from "./file-thumbnail";
import { fileTabOf } from "./finder-actions";

/** A page's width over its height, the shape a document's picture is drawn in. */
const PAGE_ASPECT = 0.78;

// The player (Video.js and its skin) loads the first time a video is played
// here, not with the columns.
const VideoPlayer = lazy(() =>
  import("../media-player").then((module) => ({
    default: module.VideoPlayer,
  })),
);

/**
 * What the columns' preview draws above a file's name and details. A video
 * is `playable` in the preview of one file: its picture with a play button,
 * as the Finder's column preview has, never starting by itself.
 */
export function renderFileStage(
  file: FileSystemFileItem,
  { playable = false }: { playable?: boolean } = {},
) {
  const tab = fileTabOf(file);
  // A picture at its own size: the thumbnail the rows and
  // tiles use is too small for a pane this wide.
  if (
    tab &&
    file.url &&
    getFileType({
      filename: tab.name,
      mimeType: file.contentType,
    }) === "image"
  ) {
    return (
      <StagePicture
        fallbackAspect={4 / 3}
        {...(file.previewImageUrl ? { placeholder: file.previewImageUrl } : {})}
        src={file.url}
      />
    );
  }
  // An app's icon at the size the grid already holds, which
  // is more than the pane draws it at, and bare.
  if (tab && file.previewImageUrl && file.previewIsIcon) {
    return <StagePicture bare fallbackAspect={1} src={file.previewImageUrl} />;
  }
  // Anything else the system draws is drawn here as the grid
  // draws it, by the system, larger: the one picture of a
  // file wherever it is shown.
  if (tab && file.previewImageUrl) {
    const larger = new URL(file.previewImageUrl);
    larger.searchParams.set("thumbnail", "1024");
    if (
      playable &&
      file.url &&
      getFileType({ filename: tab.name, mimeType: file.contentType }) ===
        "video"
    ) {
      return (
        <StageVideo hostPath={tab.hostPath} key={tab.hostPath} src={file.url}>
          <StagePicture
            fallbackAspect={16 / 9}
            placeholder={file.previewImageUrl}
            src={larger.href}
          />
        </StageVideo>
      );
    }
    return (
      <StagePicture
        fallbackAspect={
          file.contentType?.startsWith("image/") ? 4 / 3 : PAGE_ASPECT
        }
        placeholder={file.previewImageUrl}
        src={larger.href}
      />
    );
  }
  // Text the system has no picture of (code, mostly) reads as
  // a thumbnail of the document in its viewer.
  if (!tab || !isTextLike(file)) {
    return null;
  }
  return (
    <FileThumbnail
      hostPath={tab.hostPath}
      key={tab.hostPath}
      name={tab.name}
      url={file.url}
      version={file.updatedAt}
    />
  );
}

/**
 * A video in the columns' preview: its picture with a play button until it
 * is pressed, then the file viewer's player in the picture's place, at its
 * shape, playing. Keyed per file by the caller, so the next file selected
 * starts at its picture again. While it plays it is marked
 * `data-stage-playing`, and a drag or double click inside it stays with the
 * player rather than dragging or opening the file.
 */
function StageVideo({
  children,
  hostPath,
  src,
}: {
  children: React.ReactNode;
  hostPath: string;
  src: string;
}) {
  const pictureRef = useRef<HTMLDivElement>(null);
  const [playingAspect, setPlayingAspect] = useState<number>();
  const [broken, setBroken] = useState(false);
  if (playingAspect !== undefined && !broken) {
    return (
      <div
        className="w-full overflow-hidden rounded-xl bg-black shadow-sm ring-1 ring-border"
        data-stage-playing
        onDoubleClick={(event) => {
          event.stopPropagation();
        }}
        style={{ aspectRatio: playingAspect }}
      >
        <Suspense fallback={null}>
          <VideoPlayer
            autoPlay
            hostPath={hostPath}
            onError={() => {
              setBroken(true);
            }}
            src={src}
          />
        </Suspense>
      </div>
    );
  }
  return (
    <div className="relative" ref={pictureRef}>
      {children}
      {broken ? null : (
        <button
          aria-label="Play"
          className="absolute inset-0 m-auto size-fit rounded-full bg-background/90 p-3 shadow-lg"
          onClick={() => {
            const box = pictureRef.current?.getBoundingClientRect();
            setPlayingAspect(
              box && box.height > 0 ? box.width / box.height : 16 / 9,
            );
          }}
          onDoubleClick={(event) => {
            event.stopPropagation();
          }}
          type="button"
        >
          <PlayIcon
            className="size-5 fill-foreground text-foreground"
            weight="fill"
          />
        </button>
      )}
    </div>
  );
}

// How long the last file's picture stays in the preview while the next one
// loads. Arrowing through a folder shows each picture as it arrives with no
// empty frame between them, and a slow picture never leaves the last file's
// up for long.
const STAGE_HOLD_MS = 150;

/**
 * The picture in the columns' preview. Until it has arrived it holds the
 * shape it is expected in, so the name and details under it stand where
 * they will stay rather than jumping down once it loads. Meanwhile it shows
 * the last file's picture for a moment, then `placeholder` (the smaller
 * picture the rows and tiles already loaded) once that has loaded.
 */
function StagePicture({
  bare = false,
  fallbackAspect,
  placeholder,
  src,
}: {
  /** No frame around it, for an icon that carries its own shape. */
  bare?: boolean;
  /** Width over height while the picture is on its way. */
  fallbackAspect: number;
  /** A smaller picture of the same file, shown until this one arrives. */
  placeholder?: string;
  src: string;
}) {
  const [loaded, setLoaded] = useState<string>();
  const [broken, setBroken] = useState<string>();
  const [placeholderLoaded, setPlaceholderLoaded] = useState<string>();
  const [heldUntil, setHeldUntil] = useState<string>();
  const isLoaded = loaded === src;
  const held = !isLoaded && loaded !== undefined && heldUntil !== src;
  const showsPlaceholder =
    !isLoaded &&
    !held &&
    placeholder !== undefined &&
    placeholderLoaded === placeholder;
  useEffect(() => {
    if (isLoaded) return;
    const timer = setTimeout(() => {
      setHeldUntil(src);
    }, STAGE_HOLD_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isLoaded, src]);
  if (broken === src) {
    return null;
  }
  const isShowing = isLoaded || held || showsPlaceholder;
  return (
    <div
      className={cn(
        "relative w-full overflow-hidden",
        !bare && "rounded-xl shadow-sm ring-1 ring-border",
        !isShowing && !bare && "bg-muted",
      )}
      style={isShowing ? undefined : { aspectRatio: fallbackAspect }}
    >
      {held ? (
        <img
          alt=""
          className="w-full"
          draggable={false}
          key={loaded}
          src={loaded}
        />
      ) : null}
      {placeholder && !isLoaded ? (
        <img
          alt=""
          className={cn(
            "w-full",
            !showsPlaceholder && "invisible absolute inset-0",
          )}
          draggable={false}
          onLoad={() => {
            setPlaceholderLoaded(placeholder);
          }}
          src={placeholder}
        />
      ) : null}
      <img
        alt=""
        // Held out of the flow until it has loaded, inside the box, so an
        // image of unknown width never widens the pane it waits in.
        className={cn("w-full", !isLoaded && "invisible absolute inset-0")}
        draggable={false}
        onError={() => {
          setBroken(src);
        }}
        onLoad={() => {
          setLoaded(src);
        }}
        src={src}
      />
    </div>
  );
}

const TEXT_EXTENSIONS = new Set([
  "css",
  "csv",
  "html",
  "js",
  "json",
  "jsx",
  "md",
  "py",
  "sh",
  "toml",
  "ts",
  "tsx",
  "txt",
  "xml",
  "yaml",
  "yml",
]);

/** A file that reads as text: by its declared type, or by an extension a person would open in an editor. */
function isTextLike(file: FileSystemFileItem) {
  if (file.contentType?.startsWith("text/")) {
    return true;
  }
  const extension = file.path.split(".").at(-1)?.toLowerCase() ?? "";
  return TEXT_EXTENSIONS.has(extension);
}
