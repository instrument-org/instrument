import { useSeenSrc } from "@/client/lib/use-seen-src";
import * as React from "react";

type ThumbnailFile = {
  name: string;
  type: string;
};
export type FileThumbnailProps = {
  file: ThumbnailFile | File;
  /** Whether the image fades in as it loads. Off where the host fades in the whole thumbnail. */
  enters?: boolean;
  /** Drawn with no card or backing behind it, for an icon that is its own shape. */
  bare?: boolean;
  className?: string;
  previewAspectRatio?: number;
  previewClassName?: string;
  previewContent?: React.ReactNode;
  previewImageUrl?: string | null;
  /** Drawn in the image's place when it fails to load, instead of an empty box. */
  previewUnavailableContent?: React.ReactNode;
  isLoading?: boolean;
  hasError?: boolean;
  style?: React.CSSProperties;
};
function cx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}
// Preview URLs that have completed a reveal this session. View/tab switches
// remount thumbnails; URLs in this set render instantly instead of replaying
// the blur-in, so only an image's first load animates.
const revealedPreviewImageUrls = new Set<string>();
// An image that arrives this soon after its tile mounts, or after the tile
// is given another file's image, was already on hand (the HTTP cache after a
// reload, mostly), so it is shown as it is rather than faded in over a
// placeholder that was only up for a frame or two.
const INSTANT_REVEAL_MS = 300;
// The shape of every preview image that has loaded this session, width over
// height by URL. A file's own shape is not in its manifest, so the box a
// preview is drawn in starts as a page and takes the image's shape once the
// image has said what it is. Null for one that could not be loaded.
const naturalAspectRatios = new Map<string, null | number>();
const naturalAspectRatioListeners = new Set<() => void>();
function subscribeToNaturalAspectRatios(listener: () => void) {
  naturalAspectRatioListeners.add(listener);
  return () => {
    naturalAspectRatioListeners.delete(listener);
  };
}
function recordNaturalAspectRatio(imageUrl: string, ratio: null | number) {
  if (naturalAspectRatios.get(imageUrl) === ratio) return;
  naturalAspectRatios.set(imageUrl, ratio);
  for (const listener of naturalAspectRatioListeners) listener();
}
/**
 * The shape a preview image turned out to have, width over height, once it
 * has loaded anywhere on the page; undefined until then, or for no URL, and
 * null for one that could not be loaded.
 */
export function useNaturalAspectRatio(
  previewImageUrl: string | null | undefined,
) {
  return React.useSyncExternalStore(subscribeToNaturalAspectRatios, () =>
    previewImageUrl ? naturalAspectRatios.get(previewImageUrl) : undefined,
  );
}
// Pulses over the preview box's own muted fill rather than adding fills of
// its own: muted is a translucent white in dark mode, and stacked layers of
// it read as a bright tile. It fades in only once INSTANT_REVEAL_MS has
// passed, so an image that is on hand never shows it.
function FileThumbnailLoadingOverlay() {
  return (
    <div
      aria-hidden="true"
      className="absolute inset-0 z-10 animate-in duration-300 fade-in-0 [animation-delay:300ms] [animation-fill-mode:backwards]"
    >
      <div className="absolute inset-0 animate-pulse bg-background/55 motion-reduce:animate-none" />
    </div>
  );
}
// What the box shows while its picture is on the way, where the caller says
// what stands in for one: that, faded in once INSTANT_REVEAL_MS has passed
// like the overlay, and faded out as the picture fades in over it, so a grid
// scrolled faster than its pictures arrive shows each file's type.
function FileThumbnailWaiting({
  children,
  isWaiting,
}: {
  children: React.ReactNode;
  isWaiting: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "absolute inset-0 z-10 transition-opacity duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        isWaiting ? "opacity-100" : "pointer-events-none opacity-0",
      )}
    >
      <div className="size-full animate-in duration-300 fade-in-0 [animation-delay:300ms] [animation-fill-mode:backwards]">
        {children}
      </div>
    </div>
  );
}
export function FileThumbnail({
  bare = false,
  className,
  enters = true,
  previewAspectRatio,
  previewClassName,
  previewContent,
  previewImageUrl,
  previewUnavailableContent,
  isLoading = false,
  hasError = false,
  style,
}: FileThumbnailProps) {
  const imageRef = React.useRef<HTMLImageElement | null>(null);
  const revealFrameRef = React.useRef<number | null>(null);
  // When the tile was given its current image: at mount, and again each time
  // it is given another.
  const previewSinceRef = React.useRef(performance.now());
  const [instantPreviewImageUrl, setInstantPreviewImageUrl] = React.useState<
    string | null
  >(null);
  const [loadedPreviewImageUrl, setLoadedPreviewImageUrl] = React.useState<
    string | null
  >(() =>
    previewImageUrl && revealedPreviewImageUrls.has(previewImageUrl)
      ? previewImageUrl
      : null,
  );
  const [failedPreviewImageUrl, setFailedPreviewImageUrl] = React.useState<
    string | null
  >(null);
  // Asked for once the box has been on screen a moment (useSeenSrc).
  const { ref: boxRef, src: askedPreviewImageUrl } =
    useSeenSrc(previewImageUrl);
  const imageFailed = Boolean(
    previewImageUrl && failedPreviewImageUrl === previewImageUrl,
  );
  const isImageLoading = Boolean(
    previewImageUrl &&
    loadedPreviewImageUrl !== previewImageUrl &&
    !imageFailed &&
    !revealedPreviewImageUrls.has(previewImageUrl),
  );
  const showLoading = isLoading || isImageLoading;
  const hasPreviewContent = Boolean(previewContent);
  const showFallback =
    !showLoading &&
    (hasError || imageFailed || (!previewImageUrl && !hasPreviewContent));
  const cancelImageReveal = React.useCallback(() => {
    if (revealFrameRef.current === null) return;
    window.cancelAnimationFrame(revealFrameRef.current);
    revealFrameRef.current = null;
  }, []);
  const markImageLoaded = React.useCallback(
    (image: HTMLImageElement, imageUrl: string | null | undefined) => {
      if (!imageUrl) return;
      const didLoad = image.naturalWidth > 0 && image.naturalHeight > 0;
      setFailedPreviewImageUrl(didLoad ? null : imageUrl);
      // Before the reveal, so the box takes the image's shape and the
      // image fades into it, rather than fading in and then reshaping.
      recordNaturalAspectRatio(
        imageUrl,
        didLoad ? image.naturalWidth / image.naturalHeight : null,
      );
      if (didLoad) {
        revealedPreviewImageUrls.add(imageUrl);
        cancelImageReveal();
        if (
          !enters ||
          performance.now() - previewSinceRef.current < INSTANT_REVEAL_MS
        ) {
          setInstantPreviewImageUrl(imageUrl);
          setLoadedPreviewImageUrl(imageUrl);
          return;
        }
        revealFrameRef.current = window.requestAnimationFrame(() => {
          revealFrameRef.current = window.requestAnimationFrame(() => {
            setLoadedPreviewImageUrl(imageUrl);
            revealFrameRef.current = null;
          });
        });
      }
    },
    [cancelImageReveal, enters],
  );
  React.useEffect(() => {
    cancelImageReveal();
    previewSinceRef.current = performance.now();
  }, [cancelImageReveal, previewImageUrl]);
  React.useEffect(() => cancelImageReveal, [cancelImageReveal]);
  React.useEffect(() => {
    const image = imageRef.current;
    if (!image || !askedPreviewImageUrl) return;
    if (image.complete) {
      markImageLoaded(image, askedPreviewImageUrl);
    }
  }, [askedPreviewImageUrl, markImageLoaded]);
  return (
    <div
      ref={boxRef}
      className={cx(
        "group overflow-hidden text-foreground",
        !bare && "rounded-lg border bg-background",
        className,
      )}
      style={style}
    >
      <div
        className={cx(
          "relative aspect-square overflow-hidden [contain:layout_paint]",
          !bare && "bg-muted",
          previewClassName,
        )}
        style={
          previewAspectRatio
            ? { aspectRatio: String(previewAspectRatio) }
            : undefined
        }
      >
        {askedPreviewImageUrl ? (
          <img
            ref={imageRef}
            src={askedPreviewImageUrl}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            className={cx(
              "absolute inset-0 block size-full object-contain transition-[opacity,filter] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              showLoading ? "opacity-0 blur-sm" : "blur-0 opacity-100",
              instantPreviewImageUrl === previewImageUrl && "transition-none",
            )}
            onLoad={(event) => {
              markImageLoaded(event.currentTarget, previewImageUrl);
            }}
            onError={() => {
              if (previewImageUrl) {
                revealedPreviewImageUrls.delete(previewImageUrl);
                cancelImageReveal();
                setFailedPreviewImageUrl(previewImageUrl);
                recordNaturalAspectRatio(previewImageUrl, null);
                setLoadedPreviewImageUrl((currentUrl) =>
                  currentUrl === previewImageUrl ? null : currentUrl,
                );
              }
            }}
          />
        ) : null}
        {previewContent ? (
          <div
            className={cx(
              "absolute inset-0 size-full transition-[opacity,filter] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              showLoading ? "opacity-0 blur-sm" : "blur-0 opacity-100",
            )}
          >
            {previewContent}
          </div>
        ) : null}
        {previewImageUrl &&
        previewUnavailableContent &&
        !imageFailed &&
        instantPreviewImageUrl !== previewImageUrl ? (
          // Keyed by the image, so its fade-in waits again for each file.
          <FileThumbnailWaiting isWaiting={showLoading} key={previewImageUrl}>
            {previewUnavailableContent}
          </FileThumbnailWaiting>
        ) : showLoading ? (
          <FileThumbnailLoadingOverlay key={previewImageUrl} />
        ) : null}
        {showFallback ? (
          previewUnavailableContent ? (
            <div className="absolute inset-0 size-full">
              {previewUnavailableContent}
            </div>
          ) : (
            <div className="absolute inset-0 bg-muted" aria-hidden="true" />
          )
        ) : null}
      </div>
    </div>
  );
}
