import { type FileSystemFileItem } from "@/client/components/extend/file-system-types";
import { getFileType } from "@/client/lib/get-file-type";
import { cn } from "@/client/lib/utils";
import { useEffect, useState } from "react";

import { FileThumbnail } from "./file-thumbnail";
import { fileTabOf } from "./finder-actions";

/** A page's width over its height, the shape a document's picture is drawn in. */
const PAGE_ASPECT = 0.78;

/** What the columns' preview draws above a file's name and details. */
export function renderFileStage(file: FileSystemFileItem) {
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
