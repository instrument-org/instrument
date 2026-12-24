import { useShownSince } from "@/client/hooks/use-shown-since";
import { shownName } from "@instrument-org/shared";
import { FileSystemFolderGlyph } from "@/client/components/extend/file-system-icons";
import { useTheme } from "@/client/components/theme-provider";
import { FileMark } from "@/client/components/window/file-mark";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { useState } from "react";

/**
 * A file at the start of a dialog's row, drawn small, or its type's mark where
 * there is no picture of it. A folder is its own shape, with no tile.
 */
export function FileRowPicture({
  hostPath,
  isFolder = false,
  version,
}: {
  hostPath: string;
  isFolder?: boolean;
  /** When the file was last written, or `KEPT_COPY`; nothing where that is unknown. */
  version: number | string | undefined;
}) {
  const { resolvedTheme } = useTheme();
  const since = useShownSince();
  const src = isFolder
    ? ""
    : getComputerThumbnailUrl({
        hostPath,
        size: 64,
        theme: resolvedTheme,
        version: version ?? since,
      });
  const [failed, setFailed] = useState<string>();
  if (isFolder) {
    return (
      <div className="flex size-10 shrink-0 items-center justify-center">
        <FileSystemFolderGlyph className="h-7.5 w-auto" />
      </div>
    );
  }
  return (
    <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted ring-1 ring-border">
      {src && failed !== src ? (
        <img
          alt=""
          className="size-full object-contain"
          draggable={false}
          onError={() => {
            setFailed(src);
          }}
          src={src}
        />
      ) : (
        <FileMark
          className="size-5"
          hostPath={hostPath}
          name={shownName(hostPath)}
        />
      )}
    </div>
  );
}
