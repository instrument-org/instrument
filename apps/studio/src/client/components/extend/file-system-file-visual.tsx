import {
  FileThumbnail,
  useNaturalAspectRatio,
} from "@/client/components/extend/file-thumbnail";
import { cn } from "@/client/lib/utils";
import { ArrowRight, ChevronLeft } from "lucide-react";
import * as React from "react";

import type { FileEntry, FileSystemFileItem } from "./file-system-types";
import { fileExtension } from "./file-system-paths";
import { FileTypeIcon } from "./file-system-icons";

function FileGenericPreview({ file }: { file: FileEntry }) {
  const extension = fileExtension(file.name);
  return (
    <div className="flex size-full flex-col items-center justify-center gap-1.5 bg-card">
      <FileTypeIcon
        className="size-1/3 min-h-4 min-w-4"
        {...(file.contentType === undefined
          ? {}
          : { contentType: file.contentType })}
        fileName={file.name}
      />
      {extension ? (
        <span className="text-[min(0.625rem,18cqw)] font-semibold tracking-wide uppercase">
          {extension}
        </span>
      ) : null}
    </div>
  );
}
export function filePreviewUrls(
  file: Pick<FileSystemFileItem, "previewImageUrl" | "previewImageUrls">,
) {
  if (file.previewImageUrls?.length) return file.previewImageUrls;
  return file.previewImageUrl ? [file.previewImageUrl] : [];
}
export function FileVisual({
  className,
  enters = true,
  file,
  generic,
  pageable = false,
  previewAspectRatio,
  previewClassName,
  style,
}: {
  className?: string;
  /** Whether the picture fades in as it loads, as `FileThumbnail` takes it. */
  enters?: boolean;
  file: FileEntry;
  /** What stands in for a file with no picture; its type's icon on a page unless given. */
  generic?: React.ReactNode;
  /** Show a hover pager over multi-page thumbnails. */
  pageable?: boolean;
  /**
   * The shape to draw the preview in, width over height, when neither the
   * file nor the loaded image says. A file's own `previewAspectRatio` wins;
   * failing that, an image that has loaded is drawn in its own shape.
   */
  previewAspectRatio?: number;
  previewClassName?: string;
  style?: React.CSSProperties;
}) {
  const previewUrls = filePreviewUrls(file);
  const totalPages = previewUrls.length;
  const [pageIndex, setPageIndex] = React.useState(0);
  const clampedPageIndex = Math.min(pageIndex, Math.max(totalPages - 1, 0));
  const previewUrl = previewUrls[clampedPageIndex] ?? null;
  const naturalAspectRatio = useNaturalAspectRatio(previewUrl);
  const resolvedAspectRatio =
    file.previewAspectRatio ?? naturalAspectRatio ?? previewAspectRatio;
  const [previousFilePath, setPreviousFilePath] = React.useState(file.path);
  if (!Object.is(previousFilePath, file.path)) {
    setPreviousFilePath(file.path);
    setPageIndex(0);
  }
  const showPager = pageable && totalPages > 1;
  const isIcon = file.previewIsIcon === true;
  const thumbnail = (
    <FileThumbnail
      bare={isIcon}
      className={cn(
        "@container",
        !showPager && className,
        // An icon carries its own shape and shadow.
        isIcon && "rounded-none shadow-none",
      )}
      enters={enters}
      file={{ name: file.name, type: file.contentType ?? "" }}
      previewAspectRatio={resolvedAspectRatio}
      // No backing behind the image: an opaque picture never needs one, and
      // one painted a frame ahead of its picture flashes as a blank tile.
      // What shows through a transparent picture is the box's own fill, as
      // in the Finder.
      previewClassName={previewClassName}
      previewContent={
        previewUrl ? undefined : (generic ?? <FileGenericPreview file={file} />)
      }
      previewImageUrl={previewUrl ?? undefined}
      previewUnavailableContent={generic ?? <FileGenericPreview file={file} />}
      style={showPager ? undefined : style}
    />
  );
  if (!showPager) return thumbnail;
  return (
    <div className={cn("group/pager relative", className)} style={style}>
      {thumbnail}
      <div className="absolute inset-x-0 bottom-1.5 flex items-center justify-center gap-1 opacity-0 transition-opacity group-focus-within/pager:opacity-100 group-hover/pager:opacity-100">
        <button
          aria-label="Previous page"
          className="flex size-6 items-center justify-center rounded-md bg-background/80 text-foreground shadow-xs backdrop-blur-sm outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
          disabled={clampedPageIndex === 0}
          onClick={(event) => {
            event.stopPropagation();
            setPageIndex((previous) => Math.max(0, previous - 1));
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          tabIndex={-1}
          type="button"
        >
          <ChevronLeft className="size-3.5" />
        </button>
        <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums shadow-xs backdrop-blur-sm">
          {clampedPageIndex + 1}/{totalPages}
        </span>
        <button
          aria-label="Next page"
          className="flex size-6 items-center justify-center rounded-md bg-background/80 text-foreground shadow-xs backdrop-blur-sm outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
          disabled={clampedPageIndex >= totalPages - 1}
          onClick={(event) => {
            event.stopPropagation();
            setPageIndex((previous) => Math.min(totalPages - 1, previous + 1));
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          tabIndex={-1}
          type="button"
        >
          <ArrowRight className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
/**
 * The shape a file's thumbnail is known to have, width over height: what the
 * manifest says, or what its cover image turned out to be once it loaded.
 * Undefined for a file that has said nothing yet, and null for one whose cover
 * image could not be loaded.
 */
function useFileAspectRatio(file: FileEntry) {
  const naturalAspectRatio = useNaturalAspectRatio(filePreviewUrls(file)[0]);
  return file.previewAspectRatio ?? naturalAspectRatio;
}
/**
 * The width, in rem, of a thumbnail of a known shape drawn inside a box: as
 * wide as the box, unless it would run out of height first.
 */
function fittedWidth(
  aspectRatio: number,
  box: { height: number; width: number },
) {
  return `${Math.min(box.width, box.height * aspectRatio)}rem`;
}
const FADE_CLASS =
  "transition-opacity duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none";
/**
 * A thumbnail sized to the file's own shape inside a box: a photo keeps its
 * proportions rather than being cut down to a page. A photo whose shape is not
 * known yet is a plain square, which it fades in over. A document until its
 * shape is known, or a file with no picture at all, is a page: `pageClassName`
 * gives it a page's width, which the page's proportions turn into a height.
 */
export function FittedFileVisual({
  box,
  className,
  file,
  generic,
  pageClassName,
}: {
  /** The room the thumbnail has, in rem. */
  box: { height: number; width: number };
  className?: string;
  file: FileEntry;
  /** What stands in for a file with no picture, as `FileVisual` takes it. */
  generic?: React.ReactNode;
  /** The width of a thumbnail drawn as a page. */
  pageClassName: string;
}) {
  const aspectRatio = useFileAspectRatio(file);
  const isPhoto =
    file.contentType?.startsWith("image/") === true &&
    filePreviewUrls(file).length > 0;
  const isAwaited = isPhoto && aspectRatio === undefined;
  const side = `${Math.min(box.height, box.width)}rem`;
  const visual = (
    <FileVisual
      className={cn(
        className,
        isPhoto && FADE_CLASS,
        isAwaited ? "opacity-0" : aspectRatio == null && pageClassName,
      )}
      enters={!isPhoto}
      file={file}
      generic={generic}
      previewAspectRatio={isAwaited ? 1 : 0.78}
      style={
        isAwaited
          ? { width: side }
          : aspectRatio == null
            ? undefined
            : { width: fittedWidth(aspectRatio, box) }
      }
    />
  );
  if (!isPhoto) return visual;
  return (
    <span className="relative flex items-center justify-center">
      <span
        aria-hidden
        className={cn(
          "absolute rounded-sm bg-foreground/6",
          FADE_CLASS,
          !isAwaited && "opacity-0",
        )}
        style={{ height: side, width: side }}
      />
      {visual}
    </span>
  );
}
