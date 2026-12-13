import { thumbnailUrlAtSize } from "@/client/lib/computer-file-url";
import { useSeenSrc } from "@/client/lib/use-seen-src";
import { isKeyFolderGlyphUrl } from "@/client/components/icons/folder-glyph";
import { cn } from "@/client/lib/utils";
import * as React from "react";

import type { FileSystemFileItem } from "./file-system-types";
import { mimeTypeForFile } from "./file-system-kinds";
import { FileSystemFolderGlyph, FileTypeIcon } from "./file-system-icons";
import { filePreviewUrls } from "./file-system-file-visual";
import { WithProgressRing } from "./file-system-progress-ring";

// Row thumbnails that did not load, so a row drawn again goes straight to the
// file's type icon rather than trying the picture once per mount.
const failedRowThumbnails = new Set<string>();
// Row thumbnails that have loaded once, so a row drawn again shows the
// picture at once rather than the type icon while the cached image decodes.
const loadedRowThumbnails = new Set<string>();
/**
 * The small picture a row leads with: the folder glyph, a picture's own
 * thumbnail in its own shape with a hairline around it, an app's icon, or
 * the file's type. Pictures and design artwork are drawn as themselves at
 * this size; a text document's thumbnail would be a smudge, and its type
 * says more.
 */
export function FileSystemRowGlyph({ entry }: { entry: RowGlyphEntry }) {
  return (
    <WithProgressRing progress={entry.progress}>
      <RowGlyphPicture entry={entry} />
    </WithProgressRing>
  );
}

type RowGlyphEntry = (
  | { glyphSrc?: string; kind: "folder" }
  | (Pick<
      FileSystemFileItem,
      "contentType" | "previewImageUrl" | "previewImageUrls" | "previewIsIcon"
    > & { kind: "file"; name: string })
) & { progress?: number };

function RowGlyphPicture({ entry }: { entry: RowGlyphEntry }) {
  const [, setFailed] = React.useState(false);
  const [loadedSrc, setLoadedSrc] = React.useState<string>();
  const coverUrl =
    entry.kind === "file" &&
    (entry.previewIsIcon ||
      mimeTypeForFile(entry).startsWith("image/") ||
      /\.(?:ai|psd)$/i.test(entry.name))
      ? filePreviewUrls(entry)[0]
      : undefined;
  // Drawn sixteen points square, so the smallest picture the app draws, and
  // only once the row has been on screen a moment, as every thumbnail is.
  const glyphUrl = coverUrl && thumbnailUrlAtSize(coverUrl, 64);
  const { ref, src } = useSeenSrc(
    glyphUrl && !failedRowThumbnails.has(glyphUrl) ? glyphUrl : undefined,
  );
  if (entry.kind === "folder") {
    return (
      <FileSystemFolderGlyph
        className="h-3.5 w-auto shrink-0"
        data-key-mark={isKeyFolderGlyphUrl(entry.glyphSrc) ? "" : undefined}
        src={entry.glyphSrc}
      />
    );
  }
  if (!glyphUrl || failedRowThumbnails.has(glyphUrl)) {
    return (
      <FileTypeIcon
        className="size-4"
        {...(entry.contentType === undefined
          ? {}
          : { contentType: entry.contentType })}
        fileName={entry.name}
      />
    );
  }
  if (!src) {
    return (
      <span
        className="flex size-4 shrink-0 items-center justify-center"
        ref={ref}
      >
        <FileTypeIcon
          className="size-4"
          {...(entry.contentType === undefined
            ? {}
            : { contentType: entry.contentType })}
          fileName={entry.name}
        />
      </span>
    );
  }
  if (entry.previewIsIcon) {
    return (
      <img
        alt=""
        className="size-4 shrink-0 object-contain"
        draggable={false}
        onError={() => {
          failedRowThumbnails.add(src);
          setFailed(true);
        }}
        src={src}
      />
    );
  }
  // The picture is sized by its own shape, so until it has loaded it is
  // drawn at no size and its hairline and white ground show as a speck; the
  // type icon stands in until then.
  const loaded = loadedSrc === src || loadedRowThumbnails.has(src);
  return (
    <span className="relative flex size-4 shrink-0 items-center justify-center">
      {loaded ? null : (
        <FileTypeIcon
          className="size-4"
          {...(entry.contentType === undefined
            ? {}
            : { contentType: entry.contentType })}
          fileName={entry.name}
        />
      )}
      <img
        alt=""
        className={cn(
          "max-h-4 max-w-4 rounded-[1.5px] bg-white object-contain shadow-[0_0_0_0.5px_color-mix(in_oklab,var(--color-foreground)_35%,transparent)]",
          !loaded && "invisible absolute",
        )}
        draggable={false}
        onError={() => {
          failedRowThumbnails.add(src);
          setFailed(true);
        }}
        onLoad={() => {
          loadedRowThumbnails.add(src);
          setLoadedSrc(src);
        }}
        src={src}
      />
    </span>
  );
}
