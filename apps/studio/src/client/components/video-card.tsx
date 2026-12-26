import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import { useFilePresence } from "@/client/hooks/use-file-presence";
import {
  getComputerFileUrl,
  getComputerThumbnailUrl,
  versionOfComputerFileUrl,
} from "@/client/lib/computer-file-url";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { AbsentFileCard } from "./absent-file-card";
import { VideoCameraSlashIcon } from "@phosphor-icons/react/VideoCameraSlash";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";

import { CardVersionContext } from "./card-version";
import { FileActionsMenuItems } from "./file-actions-menu";
import {
  knownShapes,
  MISSING_SHAPE,
  PictureLine,
  PicturePlaceholder,
  usePictureSlot,
} from "./picture-card";
import { type PictureShape, PLACEHOLDER_RATIO } from "./picture-rows-layout";
import { useTheme } from "./theme-provider";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { contextMenuComponents } from "./ui/menu-components";
import {
  formatVideoTime,
  skimTime,
  storyboardCrop,
  VIDEO_PLACEHOLDER_RATIO,
} from "./video-skim";

/** How long the pointer rests before a storyboard skim seeks the video for a sharp frame. */
const REST_MS = 120;
/**
 * How long the pointer stays on a card before its storyboard is asked for,
 * so a card the pointer only crossed queues no ffmpeg run.
 */
const DWELL_MS = 300;
/** Shorter than this, a video has no storyboard (`planStoryboard`), so none is asked for. */
const STORYBOARD_MIN_SECONDS = 15;

/** The card skimming now, put back to its still when another starts. */
let stopSkimming: (() => void) | undefined;

/**
 * A video a reply hands over, as a picture that moves: a still of it at its
 * own shape, its length in a pill, and the line a picture has under it.
 * Moving the pointer across the frame shows the moment under it, and
 * pressing opens the video at that moment.
 *
 * At rest it is the system's picture of the video, with no `<video>` loaded
 * (where there is none, as on Linux, a `<video>` showing its first frame).
 * The `<video>` skimming seeks is made on the first hover, and the
 * storyboard asked for once the pointer has stayed a moment: frames from its
 * sheet follow the pointer at once, and the video, seeked once the pointer
 * rests, sharpens the frame. Until then, and for a video with no storyboard,
 * the video is seeked as the pointer moves, one seek at a time.
 */
export function VideoCard({
  detail,
  file,
  isStreaming = false,
  layoutKey,
  onOpen,
  onShape,
  onStill,
  ratio: givenRatio,
}: {
  /** What stands after its name in the line under it, in place of its size. */
  detail?: React.ReactNode;
  file: ViewerFile;
  /** The text naming it is still arriving; see `PictureCard`. */
  isStreaming?: boolean;
  /** The card's key in the rows it stands in; its path when left out. */
  layoutKey?: string;
  /** Opens the video, at the moment in seconds the press was on when there is one. */
  onOpen: (at?: number) => void;
  /** Told of the video's own shape once it is read. */
  onShape?: (shape: PictureShape) => void;
  /** Told once a picture of the video is up. */
  onStill?: () => void;
  /** Width over height to draw it at, as wide as its box, whatever its own shape. */
  ratio?: number;
}) {
  const { filename, hostPath, url } = file;
  const { absence, isMissing, percent, ref, service, size } =
    useFilePresence<HTMLSpanElement>(url);
  // A file still on its way from iCloud Drive takes the missing card's room
  // and says where it stands; nothing reads it until it is here.
  const isAbsent = absence !== undefined;
  const { resolvedTheme } = useTheme();
  const version = useContext(CardVersionContext);
  const dragProps = useFileDrag(file);
  const [resolveOpenTarget, setResolveOpenTarget] = useState(false);

  // Read once the card is near and the file is there.
  const probe = useQuery(
    rpcClient.files.probeMedia.queryOptions({
      input: size === undefined || isAbsent ? skipToken : { path: hostPath },
      retry: false,
      staleTime: 60_000,
    }),
  );
  const [elementShape, setElementShape] = useState<PictureShape>();
  const [elementDuration, setElementDuration] = useState<number>();
  const shape = useVideoShape(url, probe.data ?? undefined, elementShape);
  const duration = probe.data?.durationSeconds ?? elementDuration;
  const tellShape = useEffectEvent((read: PictureShape) => {
    onShape?.(read);
  });
  useEffect(() => {
    if (shape) {
      tellShape(shape);
    }
  }, [shape]);

  const still = getComputerThumbnailUrl({
    hostPath,
    size: 1024,
    theme: resolvedTheme,
    version: versionOfComputerFileUrl(url),
  });
  const [failedStill, setFailedStill] = useState<string>();
  const hasStill = still !== "" && failedStill !== still;

  const skim = useSkim({ duration, hostPath });

  const key = layoutKey ?? hostPath;
  const { inRows, slot } = usePictureSlot(
    key,
    isAbsent ? MISSING_SHAPE : shape,
    VIDEO_PLACEHOLDER_RATIO,
  );
  const ratio =
    givenRatio ??
    (shape ? shape.width / shape.height : VIDEO_PLACEHOLDER_RATIO);
  const outer: React.CSSProperties = slot
    ? { marginInlineEnd: slot.end, width: slot.width }
    : givenRatio !== undefined
      ? { width: "100%" }
      : inRows
        ? { width: 0 }
        : {
            maxWidth: isAbsent ? MISSING_SHAPE.width : shape?.width,
            width: "100%",
          };
  const box: React.CSSProperties = slot
    ? { height: slot.height }
    : {
        aspectRatio:
          isAbsent && givenRatio === undefined ? PLACEHOLDER_RATIO : ratio,
      };

  const readElement = (element: HTMLVideoElement) => {
    if (element.videoWidth > 0 && element.videoHeight > 0) {
      setElementShape({
        height: element.videoHeight,
        width: element.videoWidth,
      });
    }
    if (Number.isFinite(element.duration) && element.duration > 0) {
      setElementDuration(element.duration);
    }
  };

  if (isStreaming && isMissing) {
    return (
      <PicturePlaceholder layoutKey={key} ratio={VIDEO_PLACEHOLDER_RATIO} />
    );
  }

  if (absence !== undefined) {
    return (
      <AbsentFileCard
        absence={absence}
        service={service}
        box={box}
        filename={filename}
        missingGlyph={VideoCameraSlashIcon}
        outer={outer}
        percent={percent}
        ref={ref}
        slot="video-card"
      />
    );
  }

  const shownTime = skim.time ?? duration;

  const card = (
    <span
      className="group/picture not-prose flex min-w-0 shrink-0 flex-col select-none"
      data-slot="video-card"
      onFocus={() => {
        setResolveOpenTarget(true);
      }}
      onMouseEnter={() => {
        setResolveOpenTarget(true);
      }}
      ref={ref}
      style={outer}
      {...dragProps}
    >
      <span
        className="relative block overflow-hidden rounded-xl bg-muted/60 ring-1 ring-black/5 dark:ring-white/10"
        onPointerLeave={skim.leave}
        onPointerMove={skim.move}
        style={box}
      >
        {hasStill ? (
          <img
            alt={filename}
            className="block size-full object-cover"
            draggable={false}
            onError={() => {
              setFailedStill(still);
            }}
            onLoad={onStill}
            src={still}
          />
        ) : (
          <ReleasedVideo
            className="block size-full object-cover"
            onLoadedMetadata={(element) => {
              readElement(element);
              onStill?.();
            }}
            src={url}
          />
        )}
        {skim.sheet && skim.time !== undefined && skim.box && (
          <span
            className="absolute inset-0 bg-no-repeat"
            data-slot="video-storyboard-frame"
            style={{
              backgroundImage: `url("${skim.sheet.url}")`,
              ...storyboardCrop(skim.sheet.storyboard, skim.time, skim.box),
            }}
          />
        )}
        {skim.isWanted && (
          <ReleasedVideo
            className={cn(
              "absolute inset-0 block size-full object-cover",
              !skim.showsVideo && "opacity-0",
            )}
            onLoadedMetadata={(element) => {
              readElement(element);
              skim.onLoadedMetadata();
            }}
            onSeeked={skim.onSeeked}
            onElement={skim.holdVideo}
            src={url}
          />
        )}
        <button
          aria-label={`Open ${filename}`}
          className="absolute inset-0 size-full cursor-pointer rounded-xl outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:[outline-style:solid]"
          onClick={(event) => {
            // A press from the keyboard has no place across the frame.
            const at = event.detail === 0 ? undefined : skim.timeAt(event);
            onOpen(at);
          }}
          type="button"
        />
        {version && (
          <span className="pointer-events-none absolute top-2.5 right-2.5 inline-flex h-5 items-center rounded-md bg-black/55 px-1.5 text-xs font-semibold text-white tabular-nums backdrop-blur">
            v{version.number}
          </span>
        )}
        {shownTime !== undefined && (
          <span
            className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex h-5 items-center gap-1 rounded-md bg-black/55 px-1.5 text-xs font-semibold text-white tabular-nums backdrop-blur"
            data-slot="video-time"
          >
            <PlayIcon className="size-3 shrink-0" weight="fill" />
            {formatVideoTime(shownTime)}
          </span>
        )}
        {skim.time !== undefined && duration !== undefined && (
          <span
            className="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-white shadow-[0_0_2px_rgb(0_0_0/0.5)]"
            data-slot="video-playhead"
            style={{ width: `${(skim.time / duration) * 100}%` }}
          />
        )}
      </span>
      <PictureLine
        canCopy={false}
        detail={detail}
        file={file}
        name={filename}
        resolveOpenTarget={resolveOpenTarget}
        size={size}
        title={hostPath}
      />
    </span>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
      <ContextMenuContent>
        <FileActionsMenuItems
          canCopy={false}
          file={file}
          menuComponents={contextMenuComponents}
        />
      </ContextMenuContent>
    </ContextMenu>
  );
}

/**
 * A video's shape: the one remembered by its source, else what ffprobe read
 * of it (turned as it is shown), else its element's once one has loaded.
 */
function useVideoShape(
  src: string,
  probe: { height?: number; width?: number } | undefined,
  elementShape: PictureShape | undefined,
): PictureShape | undefined {
  const fromProbe = Boolean(probe?.width && probe.height);
  const width = fromProbe ? probe?.width : elementShape?.width;
  const height = fromProbe ? probe?.height : elementShape?.height;
  useEffect(() => {
    const kept = knownShapes.get(src);
    if (width && height && (kept?.width !== width || kept.height !== height)) {
      knownShapes.set(src, { height, width });
    }
  }, [src, width, height]);
  return (
    knownShapes.get(src) ?? (width && height ? { height, width } : undefined)
  );
}

/**
 * What the pointer over a video's frame shows: the moment under it, from the
 * storyboard's sheet where the video has one, and from a muted `<video>`
 * seeked there, one seek at a time.
 */
function useSkim({
  duration,
  hostPath,
}: {
  duration: number | undefined;
  hostPath: string;
}) {
  // Latched on the first hover: the `<video>` is wanted from then on.
  const [isWanted, setWanted] = useState(false);
  // Asked for once the pointer has stayed, and dropped when it leaves before
  // the storyboard came, which takes the ask out of the main process's queue.
  const [asksStoryboardNow, setAsksStoryboard] = useState(false);
  const dwellTimer = useRef<number>(undefined);
  const hasStoryboard = useRef(false);
  const [time, setTime] = useState<number>();
  const [box, setBox] = useState<{ height: number; width: number }>();
  const [seekedTo, setSeekedTo] = useState<number>();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // One for the card's life: the skimming `<video>`, as it is put on the page.
  const [holdVideo] = useState(() => (element: HTMLVideoElement | null) => {
    videoRef.current = element;
  });
  const seek = useRef<{ asked?: number; busy: boolean; next?: number }>({
    busy: false,
  });
  const restTimer = useRef<number>(undefined);

  const asksStoryboard =
    asksStoryboardNow &&
    !(duration !== undefined && duration < STORYBOARD_MIN_SECONDS);
  const storyboard = useQuery(
    rpcClient.files.storyboard.queryOptions({
      input: asksStoryboard ? { path: hostPath } : skipToken,
      retry: false,
      // Asked afresh each time the card is drawn, so a video written since
      // never shows the sheet of what it was.
      gcTime: 0,
    }),
  );
  useEffect(() => {
    hasStoryboard.current = storyboard.data != null;
  }, [storyboard.data]);
  const sheetUrl = storyboard.data
    ? `${getComputerFileUrl({ hostPath, version: storyboard.data.modifiedAt })}&storyboard`
    : undefined;
  const [loadedSheet, setLoadedSheet] = useState<string>();
  useEffect(() => {
    if (sheetUrl === undefined) {
      return;
    }
    const image = new Image();
    image.onload = () => {
      setLoadedSheet(sheetUrl);
    };
    image.src = sheetUrl;
    return () => {
      image.onload = null;
    };
  }, [sheetUrl]);
  const sheet =
    storyboard.data && sheetUrl !== undefined && loadedSheet === sheetUrl
      ? { storyboard: storyboard.data, url: sheetUrl }
      : undefined;

  const seekTo = (at: number) => {
    const video = videoRef.current;
    const state = seek.current;
    if (
      !video ||
      video.readyState < HTMLMediaElement.HAVE_METADATA ||
      state.busy
    ) {
      state.next = at;
      return;
    }
    state.busy = true;
    state.asked = at;
    state.next = undefined;
    video.currentTime = at;
  };

  // One for the card's life, so the card skimming now is known by it.
  const [stop] = useState(() => () => {
    window.clearTimeout(restTimer.current);
    window.clearTimeout(dwellTimer.current);
    dwellTimer.current = undefined;
    if (!hasStoryboard.current) {
      setAsksStoryboard(false);
    }
    seek.current.next = undefined;
    setTime(undefined);
    setSeekedTo(undefined);
  });

  useEffect(
    () => () => {
      window.clearTimeout(restTimer.current);
      window.clearTimeout(dwellTimer.current);
      if (stopSkimming === stop) {
        stopSkimming = undefined;
      }
    },
    [stop],
  );

  const timeAt = (event: React.MouseEvent<HTMLElement>) => {
    if (duration === undefined) {
      return undefined;
    }
    const frame = event.currentTarget.getBoundingClientRect();
    // On-screen px both, so the share across is the same at any zoom.
    return (
      Math.round(
        skimTime({
          across: event.clientX - frame.left,
          duration,
          width: frame.width,
        }) * 10,
      ) / 10
    );
  };

  return {
    box,
    isWanted,
    /** Puts the still back. */
    leave: stop,
    move: (event: React.PointerEvent<HTMLElement>) => {
      setWanted(true);
      if (!asksStoryboardNow && dwellTimer.current === undefined) {
        dwellTimer.current = window.setTimeout(() => {
          setAsksStoryboard(true);
        }, DWELL_MS);
      }
      if (stopSkimming !== stop) {
        stopSkimming?.();
        stopSkimming = stop;
      }
      const at = timeAt(event);
      if (at === undefined) {
        return;
      }
      const frame = event.currentTarget;
      // Layout px, which the frame's background is drawn in at any zoom.
      setBox({ height: frame.offsetHeight, width: frame.offsetWidth });
      setTime(at);
      window.clearTimeout(restTimer.current);
      if (sheet) {
        restTimer.current = window.setTimeout(() => {
          seekTo(at);
        }, REST_MS);
      } else {
        seekTo(at);
      }
    },
    onLoadedMetadata: () => {
      const { next } = seek.current;
      if (next !== undefined) {
        seekTo(next);
      }
    },
    onSeeked: () => {
      const state = seek.current;
      state.busy = false;
      setSeekedTo(state.asked);
      if (state.next !== undefined) {
        seekTo(state.next);
      }
    },
    sheet,
    /**
     * Whether the video is drawn over the still: from its first seek on
     * where it is the only source, and only once it stands at the moment
     * under a resting pointer where the sheet follows the pointer.
     */
    showsVideo:
      time !== undefined &&
      seekedTo !== undefined &&
      (sheet === undefined || seekedTo === time),
    holdVideo,
    time,
    timeAt,
  };
}

/**
 * A muted `<video>` that reads no more than its metadata until it is seeked,
 * emptied of its source when the card goes, so nothing it loaded is held.
 */
function ReleasedVideo({
  className,
  onLoadedMetadata,
  onElement,
  onSeeked,
  src,
}: {
  className: string;
  /** Told of the element as it goes on the page and comes off it. */
  onElement?: (element: HTMLVideoElement | null) => void;
  onLoadedMetadata: (element: HTMLVideoElement) => void;
  onSeeked?: () => void;
  src: string;
}) {
  const held = useRef<HTMLVideoElement | null>(null);
  useEffect(
    () => () => {
      const video = held.current;
      if (video) {
        video.removeAttribute("src");
        video.load();
      }
    },
    [],
  );
  return (
    <video
      className={cn("pointer-events-none", className)}
      muted
      onLoadedMetadata={(event) => {
        onLoadedMetadata(event.currentTarget);
      }}
      onSeeked={onSeeked}
      playsInline
      preload="metadata"
      ref={(element) => {
        if (element) {
          held.current = element;
        }
        onElement?.(element);
      }}
      src={src}
    />
  );
}
