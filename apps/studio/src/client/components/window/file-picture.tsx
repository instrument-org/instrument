import { IsCountedContext } from "@/client/components/counted-mark";
import { FileTypeIcon } from "@/client/components/extend/file-system-icons";
import { isDrawnAsItself } from "@/client/components/extend/file-system-row-glyph";
import { SmallPicture } from "@/client/components/extend/small-picture";
import { useTheme } from "@/client/components/theme-provider";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { useKeptVersion } from "@/client/lib/opened-picture";
import { useSeenSrc } from "@/client/lib/use-seen-src";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { renderedKindOf } from "@/shared/rendered-kinds";
import { useQuery } from "@tanstack/react-query";
import { use, useState } from "react";

/**
 * A file beside its name by what is in it, as Files' rows draw one: a picture
 * as itself, small, and any other kind by its type's icon, which also stands
 * in for a picture not in yet and one there is none of (moved, not downloaded,
 * unreadable, or in a folder macOS would ask about, `listed-thumbnail.ts`
 * in main). `className` sizes the box, the same either way.
 */
export function FilePicture({
  className = "size-4",
  hostPath,
  name,
}: {
  className?: string;
  hostPath: string;
  name: string;
}) {
  const isCounted = use(IsCountedContext);
  return isCounted || !isDrawnAsItself({ name }) ? (
    <FileTypeIcon className={className} fileName={name} />
  ) : (
    // A place that goes from one file to another starts over, so the last
    // file's picture never stands for the next.
    <OwnPicture
      className={className}
      hostPath={hostPath}
      key={hostPath}
      name={name}
    />
  );
}

// The last picture shown of each file, which a row drawn again shows while it
// asks for the file as it is now.
const lastShown = new Map<string, string>();

/** Asked for once it has been on screen, as every thumbnail is. */
function OwnPicture({
  className,
  hostPath,
  name,
}: {
  className: string;
  hostPath: string;
  name: string;
}) {
  const { resolvedTheme } = useTheme();
  // With no watch on it, the file's time is not known, and the window reuses a
  // picture by its URL alone, so the URL names the minute: a file written
  // since, or one there was no picture of, is asked about once a minute at
  // most, by the next row drawn.
  const [minute] = useState(() => Math.floor(Date.now() / 60_000));
  // What the watch of a viewer that has the file open says of it
  // (`useWatchedFileUrl`), read here without starting one: each write gives
  // the picture a new URL, and a file gone has none.
  const { data: watched } = useQuery({
    ...rpcClient.files.live.info.experimental_liveOptions({
      input: { path: hostPath },
    }),
    enabled: false,
  });
  const version = useKeptVersion(
    hostPath,
    watched ? watched.modifiedAt : `minute-${minute}`,
  );
  const { ref, src: seenPath } = useSeenSrc(hostPath);
  const src =
    seenPath === undefined || watched === null
      ? ""
      : getComputerThumbnailUrl({
          hostPath: seenPath,
          isListed: true,
          size: 64,
          // Only a picture the app draws itself differs between themes.
          theme: renderedKindOf(name) === undefined ? "light" : resolvedTheme,
          version,
        });
  const typeIcon = <FileTypeIcon className="size-full" fileName={name} />;
  return src === "" ? (
    <span
      className={cn("flex shrink-0 items-center justify-center", className)}
      ref={seenPath === undefined ? ref : undefined}
    >
      {typeIcon}
    </span>
  ) : (
    <SmallPicture
      className={className}
      earlier={lastShown.get(hostPath)}
      fallback={typeIcon}
      onLoaded={(shown) => lastShown.set(hostPath, shown)}
      src={src}
    />
  );
}
