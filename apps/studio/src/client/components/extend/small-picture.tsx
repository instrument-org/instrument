import { cn } from "@/client/lib/utils";
import * as React from "react";

// Pictures that did not load, so one drawn again goes straight to its
// fallback rather than trying the picture once per mount.
const failed = new Set<string>();
// Pictures that have loaded once, so one drawn again shows at once rather
// than its fallback while the cached image decodes.
const loaded = new Set<string>();

/** Whether a picture has failed to load since the window opened. */
export function hasPictureFailed(src: string) {
  return failed.has(src);
}

/**
 * A picture drawn at an icon's size, in its own shape with a hairline around
 * it, centered in the box `className` sizes. `fallback`, the file's type icon,
 * stands in until it has loaded and where it does not load. `earlier`, a
 * picture of the same thing that loaded before, stands in first.
 */
export function SmallPicture({
  className = "size-4",
  earlier,
  fallback,
  onLoaded,
  src,
}: {
  className?: string;
  earlier?: string;
  fallback: React.ReactNode;
  onLoaded?: (src: string) => void;
  src: string;
}) {
  const [lastFailed, setLastFailed] = React.useState<string>();
  const [lastLoaded, setLastLoaded] = React.useState(earlier);
  // The picture is sized by its own shape, so until it has loaded it is
  // drawn at no size and its hairline shows as a speck. Until then the last
  // one shown here, the file before it was written again, stands in for it,
  // and the fallback where there was none.
  const hasFailed = lastFailed === src || failed.has(src);
  const shown = hasFailed ? undefined : loaded.has(src) ? src : lastLoaded;
  return (
    <span
      className={cn(
        "relative flex shrink-0 items-center justify-center",
        className,
      )}
    >
      {shown === undefined ? fallback : null}
      {(hasFailed ? [] : [...new Set([shown, src])]).map((each) =>
        each === undefined ? null : (
          <img
            alt=""
            className={cn(
              "max-h-full max-w-full rounded-[1.5px] object-contain shadow-[0_0_0_0.5px_color-mix(in_oklab,var(--color-foreground)_35%,transparent)]",
              each !== shown && "invisible absolute",
            )}
            draggable={false}
            key={each}
            onError={() => {
              failed.add(each);
              loaded.delete(each);
              if (each === src) {
                setLastFailed(each);
              } else {
                setLastLoaded(undefined);
              }
            }}
            onLoad={() => {
              loaded.add(each);
              if (each === src) {
                setLastLoaded(each);
                onLoaded?.(each);
              }
            }}
            src={each}
          />
        ),
      )}
    </span>
  );
}
