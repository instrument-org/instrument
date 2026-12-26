import { useTheme } from "@/client/components/theme-provider";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { cn } from "@/client/lib/utils";
import { type ReactNode, useState } from "react";

/**
 * The picture the system makes of a file, as the Finder shows it, or
 * `fallback` where it has none. `fallback` stands in while the picture is
 * drawn too, so a file with none never flashes an empty box first.
 */
export function SystemPicture({
  className,
  fallback,
  hostPath,
  version,
}: {
  className?: string;
  fallback: ReactNode;
  hostPath: string;
  /** Which bytes it is a picture of (`getComputerFileUrl`). */
  version: number | string;
}) {
  const { resolvedTheme } = useTheme();
  const picture = getComputerThumbnailUrl({
    hostPath,
    size: 512,
    theme: resolvedTheme,
    version,
  });
  const [failed, setFailed] = useState<string>();
  const [loaded, setLoaded] = useState<string>();
  if (!picture || failed === picture) {
    return fallback;
  }
  const isLoaded = loaded === picture;
  return (
    <>
      {isLoaded ? null : fallback}
      <img
        alt=""
        className={cn("object-contain", className, !isLoaded && "hidden")}
        draggable={false}
        onError={() => {
          setFailed(picture);
        }}
        onLoad={() => {
          setLoaded(picture);
        }}
        src={picture}
      />
    </>
  );
}
