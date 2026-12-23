import { thumbnailUrlAtSize } from "@/client/lib/computer-file-url";
import { useSeenSrc } from "@/client/lib/use-seen-src";
import { getFileType } from "@/shared/get-file-type";
import { isKeyFolderGlyphUrl } from "@/client/components/icons/folder-glyph";
import * as React from "react";

import type { FileSystemFileItem } from "./file-system-types";
import { mimeTypeForFile } from "./file-system-kinds";
import { FileSystemFolderGlyph, FileTypeIcon } from "./file-system-icons";
import { filePreviewUrls } from "./file-system-file-visual";
import { WithProgressRing } from "./file-system-progress-ring";
import { hasPictureFailed, SmallPicture } from "./small-picture";

// App icons that did not load, so a row drawn again goes straight to the
// file's type icon rather than trying the icon once per mount.
const failedIcons = new Set<string>();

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

/**
 * Whether a file is drawn as its own picture rather than by its type at an
 * icon's size: a picture, by its name where a listing has not said what it is
 * (a tab, a photo from a phone), or design artwork.
 */
export function isDrawnAsItself(file: { contentType?: string; name: string }) {
  return (
    mimeTypeForFile(file).startsWith("image/") ||
    getFileType({ filename: file.name }) === "image" ||
    /\.(?:ai|psd)$/i.test(file.name)
  );
}

function RowGlyphPicture({ entry }: { entry: RowGlyphEntry }) {
  const [, setFailed] = React.useState(false);
  const coverUrl =
    entry.kind === "file" && (entry.previewIsIcon || isDrawnAsItself(entry))
      ? filePreviewUrls(entry)[0]
      : undefined;
  // Drawn sixteen points square, so the smallest picture the app draws, and
  // only once the row has been on screen a moment, as every thumbnail is.
  const glyphUrl = coverUrl && thumbnailUrlAtSize(coverUrl, 64);
  const hasFailed =
    glyphUrl !== undefined &&
    (failedIcons.has(glyphUrl) || hasPictureFailed(glyphUrl));
  const { ref, src } = useSeenSrc(hasFailed ? undefined : glyphUrl);
  if (entry.kind === "folder") {
    return (
      <FileSystemFolderGlyph
        className="h-3.5 w-auto shrink-0"
        data-key-mark={isKeyFolderGlyphUrl(entry.glyphSrc) ? "" : undefined}
        src={entry.glyphSrc}
      />
    );
  }
  const typeIcon = (
    <FileTypeIcon
      className="size-4"
      {...(entry.contentType === undefined
        ? {}
        : { contentType: entry.contentType })}
      fileName={entry.name}
    />
  );
  if (!glyphUrl || hasFailed) {
    return typeIcon;
  }
  if (!src) {
    return (
      <span
        className="flex size-4 shrink-0 items-center justify-center"
        ref={ref}
      >
        {typeIcon}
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
          failedIcons.add(src);
          setFailed(true);
        }}
        src={src}
      />
    );
  }
  return <SmallPicture fallback={typeIcon} src={src} />;
}
