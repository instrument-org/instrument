import { type ViewerFile } from "@/client/atoms/viewer-file";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import {
  IMAGE_PANZOOM_VIEWPORT_CLASS,
  useImagePanzoom,
} from "@/client/hooks/use-image-panzoom";
import { copyFile } from "@/client/lib/file-actions";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import {
  formatOfBytes,
  formatOfName,
  IMAGE_SIGNATURE_LENGTH,
  photoshopPixels,
} from "@/client/lib/image-format";
import { keepOpenedPicture } from "@/client/lib/opened-picture";
import { setPictureKeys } from "@/client/lib/picture-keys";
import { cn } from "@/client/lib/utils";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import { WINDOW_MENU_SHORTCUTS } from "@/shared/window-shortcuts";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { MagnifyingGlassMinusIcon } from "@phosphor-icons/react/MagnifyingGlassMinus";
import { MagnifyingGlassPlusIcon } from "@phosphor-icons/react/MagnifyingGlassPlus";
import * as SliderPrimitive from "@radix-ui/react-slider";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { ImageWithFallback } from "./image-with-fallback";
import { type PictureSteps, PictureStepsContext } from "./picture-steps";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

const PICTURE_CLASS =
  "size-auto max-h-full max-w-full object-contain shadow-sm ring-1 ring-foreground/10 select-none";

/**
 * The picture the last viewer to show one drew, while it may still be on
 * screen. A step from one file to the next mounts the next viewer in the
 * commit that takes the last one down, so once that task is over without a
 * viewer taking its place, the picture is gone and nothing holds it.
 */
class DrawnPicture {
  /** Whether the viewer that drew it is still up. */
  isMounted = true;
  /** What the bar under it said, for a viewer holding it to keep saying. */
  line: null | string = null;
  private letGo: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly src: string,
    /** The element that drew it, with the picture decoded in it. */
    readonly image: HTMLImageElement,
  ) {}

  /**
   * A viewer took its place and keeps it on screen, in `place`, until its own
   * is ready. The very element that drew it goes there, which its viewer has
   * let go of: a new one for the same address loads and decodes again, and is
   * blank until it has.
   */
  keep(place: HTMLElement | null) {
    clearTimeout(this.letGo);
    this.letGo = undefined;
    this.image.className = cn(PICTURE_CLASS, "checkerboard");
    this.image.decoding = "sync";
    place?.replaceChildren(this.image);
  }

  /** A viewer showing `src`, or holding this picture, went. */
  release(src: string) {
    if (src === this.src) {
      this.isMounted = false;
    }
    if (!this.isMounted && this.letGo === undefined) {
      this.letGo = setTimeout(() => {
        if (drawnPicture === this) {
          drawnPicture = null;
        }
      });
    }
  }
}

let drawnPicture: DrawnPicture | null = null;

/** Whether the picture stepped from had the keyboard, for the one stepped to. */
let isKeyboardCarried = false;

/**
 * Whether the keyboard is in a picture, or on the file's frame around it,
 * which has it from the file opening until the picture is drawn, and after a
 * press on a step with nowhere left to go.
 */
function hasKeyboard(viewport: HTMLElement | null): boolean {
  const place = document.activeElement;
  return (
    viewport !== null &&
    place !== null &&
    place !== document.body &&
    (viewport.contains(place) || place.contains(viewport))
  );
}

/** The picture a viewer mounting for `src` keeps on screen until its own is decoded. */
function heldPictureFor(src: string): DrawnPicture | null {
  return drawnPicture !== null && drawnPicture.src !== src
    ? drawnPicture
    : null;
}

/**
 * A single image, fitted to the space it is given on a ground of its own, with
 * pinch and Cmd+wheel zoom and a two-finger scroll that moves around it. A
 * click on a picture larger than its pane zooms in there, and a click while
 * zoomed fits it again. A press gives it the keyboard, where the window's zoom
 * chords zoom it and the arrows move around it.
 *
 * Nothing is drawn over the picture: a bar under it says how large it is and
 * holds its zoom.
 *
 * `onError` reports upward rather than being handled here because the failure
 * outlives this component: the host swaps the whole viewer for the
 * preview-unavailable card and drops the header's Copy action.
 */
export function ImageViewer({
  file,
  fullSizeUrl,
  onError,
  previewUrl,
}: {
  // Only the name and the bytes are certain: this also draws images a markdown
  // embed pointed at by URL, which name no file anyone could be handed.
  file: Partial<Pick<ViewerFile, "hostPath">> &
    Pick<ViewerFile, "filename" | "url">;
  /** The picture in a format the window draws, where the file's own is not one. */
  fullSizeUrl?: string;
  onError: () => void;
  /** A rendered preview when the original file is not browser-decodable. */
  previewUrl?: string;
}) {
  const { filename, hostPath, url } = file;
  const queryClient = useQueryClient();
  const src = fullSizeUrl ?? previewUrl ?? url;
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [pixels, setPixels] = useState<null | {
    height: number;
    width: number;
  }>(null);
  // Stepping from one picture to the next mounts a new viewer, and the
  // picture it took the place of stays drawn until this one's is decoded,
  // so the step is one frame from picture to picture with no ground between.
  const [held, setHeld] = useState(() => heldPictureFor(src));
  const [heldLine, setHeldLine] = useState(() => held?.line ?? null);
  const [handoff] = useState(() => drawnPicture);
  const heldRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Gone before this commit, or its viewer still up after it: not a step
    // but a viewer opened elsewhere (Quick Look over the folder's).
    if (handoff !== drawnPicture || handoff?.isMounted) {
      // oxlint-disable-next-line react/set-state-in-effect -- whether the last viewer went in this commit is known only once it is committed, and before the frame is painted
      setHeld(null);
      setHeldLine(null);
      return;
    }
    handoff?.keep(heldRef.current);
  }, [handoff]);
  useLayoutEffect(() => () => drawnPicture?.release(src), [src]);
  const showPicture = (image: HTMLImageElement) => {
    setHeld(null);
    drawnPicture = new DrawnPicture(src, image);
  };
  // The bar's line appears whole, once the picture and its file have both
  // been read, rather than a reading at a time. Until then a step keeps the
  // line of the picture it took the place of, as it keeps the picture.
  const facts = useImageFileFacts(hostPath === undefined ? undefined : url);
  const ownLine =
    isLoaded && facts.settled
      ? sizeLine({
          facts: facts.data,
          filename,
          // A rendered preview's pixels are the preview's; the file's own
          // come from its header where it names them.
          pixels:
            previewUrl === undefined ? pixels : (facts.data?.pixels ?? null),
        })
      : null;
  const line = ownLine ?? heldLine;
  useLayoutEffect(() => {
    if (drawnPicture?.src === src) {
      drawnPicture.line = line;
    }
  });
  const zoom = useImagePanzoom({ contentRef, viewportRef });
  // One of a set of pictures steps to the one before or after on ← and →
  // while it fits, as Preview does; zoomed in, the arrows pan it.
  const givenSteps = use(PictureStepsContext);
  const { canPan } = zoom;
  // A step from a picture with the keyboard hands it to the next, which is
  // drawn afresh once its file is read.
  const carryKeyboard = (step: (() => void) | undefined) =>
    step &&
    (() => {
      isKeyboardCarried = hasKeyboard(viewportRef.current);
      step();
    });
  const steps = givenSteps && {
    at: givenSteps.at,
    count: givenSteps.count,
    next: carryKeyboard(givenSteps.next),
    previous: carryKeyboard(givenSteps.previous),
  };
  useEffect(() => {
    if (isKeyboardCarried) {
      isKeyboardCarried = false;
      viewportRef.current?.focus({ preventScroll: true });
    }
  }, []);
  useEffect(() => {
    if (!givenSteps) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const isBack = event.key === "ArrowLeft";
      if (
        (!isBack && event.key !== "ArrowRight") ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        canPan ||
        !hasKeyboard(viewportRef.current)
      ) {
        return;
      }
      event.preventDefault();
      const step = isBack ? givenSteps.previous : givenSteps.next;
      if (step) {
        isKeyboardCarried = true;
        step();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [canPan, givenSteps]);
  // Always on: which of the two gestures a press means is settled by the
  // panzoom hook, which leaves the press alone once the image has nowhere to
  // move, and nowhere else. Setting it from the zoom level here as well
  // would be the same decision made twice, in two places that can disagree.
  const dragProps = useFileDrag(hostPath ? { hostPath } : undefined);

  return (
    <div
      className={`${IMAGE_PANZOOM_VIEWPORT_CLASS} flex size-full flex-col bg-foreground/6`}
    >
      <div className="relative min-h-0 flex-1">
        <div
          className={cn(
            // No focus ring, as in Preview: the picture filling the pane is
            // where the keyboard is, and a ring inside the pane's rounded
            // corners would be clipped by them.
            "flex size-full touch-none items-center justify-center overflow-hidden p-6 outline-none",
            // A browser's own image view: grab to move around a zoomed
            // picture, and where there is nothing to move, a click's way out.
            zoom.isZoomed &&
              (zoom.canPan
                ? "cursor-grab active:cursor-grabbing"
                : "cursor-zoom-out"),
          )}
          // After the file list: the picture has the keyboard when the folder
          // beside it is put away.
          data-keyboard-home="2"
          data-picture-keys
          // Copy with the picture holding the keyboard copies the picture,
          // as Preview's does; words selected anywhere copy as words.
          onCopy={(event) => {
            if (!hostPath || window.getSelection()?.isCollapsed === false) {
              return;
            }
            event.preventDefault();
            // A failure is told in a toast by the copy itself.
            void copyFile({ filename, hostPath, url }).catch(() => undefined);
          }}
          ref={viewportRef}
          tabIndex={0}
        >
          <div
            className="flex items-center justify-center"
            ref={contentRef}
            style={{ height: "100%", width: "100%" }}
          >
            <ImageWithFallback
              alt={filename}
              className={cn(
                PICTURE_CLASS,
                zoom.clickZoomsIn && "cursor-zoom-in",
                held !== null && "invisible",
              )}
              // Taking a picture's place it is shown once decoded, so the frame
              // it appears in draws it whole.
              {...(held === null ? {} : { decoding: "sync" as const })}
              enters={held === null}
              filename={filename}
              onError={onError}
              onLoad={(event) => {
                setIsLoaded(true);
                if (hostPath !== undefined) {
                  keepOpenedPicture(queryClient, hostPath);
                }
                const image = event.currentTarget;
                setPixels({
                  height: image.naturalHeight,
                  width: image.naturalWidth,
                });
                const show = () => {
                  showPicture(image);
                };
                if (held === null) {
                  show();
                  return;
                }
                image.decode().then(show, show);
              }}
              showCheckerboard
              src={src}
              {...dragProps}
            />
          </div>
        </div>
        {held !== null && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
            ref={heldRef}
          />
        )}
      </div>
      {/* Laid out from the start, so the picture fits the room it keeps; its
          line waits for a picture to read. A file the app cannot preview
          only reports that once its load has actually failed, and controls
          in the meantime would appear and then vanish as the
          preview-unavailable card replaces the viewer. Remounted per file by
          the host's `key`, so this starts empty again for the next one. */}
      <ImageBar
        {...zoom}
        line={line}
        ready={isLoaded || held !== null}
        steps={steps}
        viewportRef={viewportRef}
      />
    </div>
  );
}

/** Zoom levels the menu jumps to, as a share of the picture's actual size. */
const ZOOM_LEVELS = [0.5, 1, 2, 4];
// The slider's steps between Fit and the furthest in, on a log scale so a
// drag zooms evenly however far in it is.
const SLIDER_STEPS = 1000;

/**
 * The bar under the picture: on the left the steps through the pictures it is
 * one of, where it is one of a set, and how large the file is; on the
 * right its zoom as a slider between Zoom out and Zoom in, then how far in it
 * is, opening a menu of set levels. Every way of zooming moves the same
 * slider, so any one of them shows the others.
 */
function ImageBar({
  actualScale,
  actualSize,
  fit,
  isZoomed,
  line,
  maxScale,
  ready,
  scale,
  steps,
  viewportRef,
  zoomIn,
  zoomOut,
  zoomTo,
}: ReturnType<typeof useImagePanzoom> & {
  /** How large the picture is, or nothing until all of it is known. */
  line: null | string;
  ready: boolean;
  steps: null | PictureSteps;
  viewportRef: RefObject<HTMLDivElement | null>;
}) {
  const isFit = !isZoomed;
  // Rounded before it is compared, so a size that reads 100% is checked as it.
  const percent = actualScale ? Math.round((scale / actualScale) * 100) : null;
  const reach = Math.log(maxScale);
  const sliderValue =
    reach > 0 ? Math.round((Math.log(scale) / reach) * SLIDER_STEPS) : 0;
  // With the bar holding the keyboard the zoom chords still mean this picture.
  // Its arrows are the slider's, so Quick Look does not take them for walking
  // the folder.
  const answerChords = (element: HTMLDivElement) =>
    setPictureKeys(element, {
      canPan: () => true,
      pan: () => undefined,
      zoom: (chord) => {
        if (chord === "zoomIn") {
          zoomIn();
        } else if (chord === "zoomOut") {
          zoomOut();
        } else {
          fit();
        }
      },
    });
  return (
    <div
      className="@container/picture-bar flex h-10 shrink-0 items-center gap-2 border-t border-border/60 bg-background px-3"
      data-picture-keys
      ref={answerChords}
    >
      {steps && (
        <div className="-ml-1.5 flex shrink-0 items-center">
          <BarButton
            accelerator="Left"
            disabled={!steps.previous}
            label="Previous picture"
            onClick={() => steps.previous?.()}
          >
            <CaretLeftIcon className="size-4" />
          </BarButton>
          {/* As wide at every step, so the arrow after it stays under the
              pointer: two numbers of the count's digits and the word between. */}
          <span
            className="px-0.5 text-center text-xs text-foreground tabular-nums"
            style={{ minWidth: `${String(steps.count).length * 2 + 4}ch` }}
          >
            {steps.at} of {steps.count}
          </span>
          <BarButton
            accelerator="Right"
            disabled={!steps.next}
            label="Next picture"
            onClick={() => steps.next?.()}
          >
            <CaretRightIcon className="size-4" />
          </BarButton>
          <span aria-hidden className="ml-1 h-4 w-px bg-border" />
        </div>
      )}
      <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">
        {line}
      </span>
      {ready && (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <BarButton
            accelerator={WINDOW_MENU_SHORTCUTS.zoomOut.accelerator}
            disabled={isFit}
            label="Zoom out"
            onClick={zoomOut}
          >
            <MagnifyingGlassMinusIcon className="size-4" />
          </BarButton>
          <SliderPrimitive.Root
            className={cn(
              "relative mx-1 flex h-5 w-32 touch-none items-center select-none",
              // A narrow side has no room for it beside the steps; the
              // buttons and the menu zoom without it.
              steps && "hidden @lg/picture-bar:flex",
            )}
            max={SLIDER_STEPS}
            min={0}
            onValueChange={([value = 0]) => {
              zoomTo(Math.exp((value / SLIDER_STEPS) * reach), true);
            }}
            step={1}
            value={[sliderValue]}
          >
            <SliderPrimitive.Track className="relative h-1 grow overflow-hidden rounded-full bg-foreground/12">
              <SliderPrimitive.Range className="absolute h-full bg-foreground/45" />
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb
              aria-label="Zoom"
              className="block size-3.5 rounded-full bg-white shadow-sm inset-ring-1 inset-ring-foreground/20 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          </SliderPrimitive.Root>
          <BarButton
            accelerator={WINDOW_MENU_SHORTCUTS.zoomIn.accelerator}
            disabled={scale >= maxScale}
            label="Zoom in"
            onClick={zoomIn}
          >
            <MagnifyingGlassPlusIcon className="size-4" />
          </BarButton>
          <ZoomMenu
            actualScale={actualScale}
            actualSize={actualSize}
            fit={fit}
            isFit={isFit}
            maxScale={maxScale}
            percent={percent}
            viewportRef={viewportRef}
            zoomIn={zoomIn}
            zoomOut={zoomOut}
            zoomTo={zoomTo}
          />
        </div>
      )}
    </div>
  );
}

/** A step of the bar, through the pictures or in and out, naming its shortcut on hover. */
function BarButton({
  accelerator,
  children,
  disabled,
  label,
  onClick,
}: {
  accelerator: ShortcutAccelerator;
  children: ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          className="size-7"
          disabled={disabled}
          onClick={onClick}
          size="icon-sm"
          variant="ghost-muted"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2" side="top">
        {label}
        <ShortcutKeys accelerator={accelerator} />
      </TooltipContent>
    </Tooltip>
  );
}

/** How far in the picture is, opening the set levels and the steps. */
function ZoomMenu({
  actualScale,
  actualSize,
  fit,
  isFit,
  maxScale,
  percent,
  viewportRef,
  zoomIn,
  zoomOut,
  zoomTo,
}: {
  actualScale: null | number;
  actualSize: () => void;
  fit: () => void;
  isFit: boolean;
  maxScale: number;
  percent: null | number;
  viewportRef: RefObject<HTMLDivElement | null>;
  zoomIn: () => void;
  zoomOut: () => void;
  zoomTo: (scale: number) => void;
}) {
  return (
    // Non-modal, so the picture stays in reach while it is open.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        {/* As wide as its reading, which changes a digit at a time in
            tabular figures. */}
        <Button
          aria-label={
            isFit || percent === null ? "Zoom: Fit" : `Zoom: ${percent}%`
          }
          className="ml-1 min-w-14 shrink-0 gap-0.5 px-1.5 text-xs tabular-nums has-[>svg]:px-1.5 data-[state=open]:bg-foreground/7 dark:data-[state=open]:bg-accent/50"
          size="sm"
          variant="ghost"
        >
          {percent === null ? "Fit" : `${percent}%`}
          <CaretDownIcon className="size-2.5 opacity-60" weight="bold" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-48"
        data-picture-keys
        // The picture, not the trigger, is where the keyboard goes after a pick.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          viewportRef.current?.focus({ preventScroll: true });
        }}
        side="top"
      >
        <DropdownMenuCheckboxItem checked={isFit} onSelect={fit}>
          Fit
          <DropdownMenuShortcut>
            {formatAcceleratorText(
              WINDOW_MENU_SHORTCUTS.actualSize.accelerator,
            )}
          </DropdownMenuShortcut>
        </DropdownMenuCheckboxItem>
        {ZOOM_LEVELS.map((level) => {
          const target = actualScale === null ? null : actualScale * level;
          return (
            <DropdownMenuCheckboxItem
              checked={!isFit && percent === level * 100}
              // Only the levels between Fit and the furthest in.
              disabled={target === null || target <= 1 || target > maxScale}
              key={level}
              onSelect={() => {
                if (level === 1) {
                  actualSize();
                } else if (target !== null) {
                  zoomTo(target);
                }
              }}
            >
              {level === 1 ? "Actual Size" : `${level * 100}%`}
            </DropdownMenuCheckboxItem>
          );
        })}
        <DropdownMenuSeparator />
        {/* Left open on a press, since one step is rarely the whole way. */}
        <DropdownMenuItem
          onSelect={(event) => {
            event.preventDefault();
            zoomIn();
          }}
        >
          <MagnifyingGlassPlusIcon className="size-4" />
          <span>Zoom in</span>
          <DropdownMenuShortcut>
            {formatAcceleratorText(WINDOW_MENU_SHORTCUTS.zoomIn.accelerator)}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={isFit}
          onSelect={(event) => {
            event.preventDefault();
            zoomOut();
          }}
        >
          <MagnifyingGlassMinusIcon className="size-4" />
          <span>Zoom out</span>
          <DropdownMenuShortcut>
            {formatAcceleratorText(WINDOW_MENU_SHORTCUTS.zoomOut.accelerator)}
          </DropdownMenuShortcut>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The bar's line: the picture's pixels, its file's bytes, and a format its name hides. */
function sizeLine({
  facts,
  filename,
  pixels,
}: {
  facts: ImageFileFacts | null | undefined;
  filename: string;
  pixels: null | { height: number; width: number };
}): string {
  const named = formatOfName(filename);
  return [
    pixels && `${pixels.width} × ${pixels.height}`,
    facts?.bytes !== undefined && formatByteSize(facts.bytes),
    // Said only where the bytes and the name disagree; otherwise the name says it.
    facts?.format !== undefined &&
      named !== undefined &&
      facts.format !== named &&
      `${facts.format} image`,
  ]
    .filter(Boolean)
    .join(" · ");
}

type ImageFileFacts = {
  bytes: number | undefined;
  format: ReturnType<typeof formatOfBytes>;
  /** Width and height from the header, for a file shown through a rendered preview. */
  pixels: ReturnType<typeof photoshopPixels>;
};

/**
 * The file's size in bytes, the format its first bytes name and, for a
 * Photoshop document, the width and height its header names, from one
 * read of its opening bytes: the file channel answers a range with the whole
 * length in `Content-Range`. Skipped for a picture with no file behind it.
 */
function useImageFileFacts(url: string | undefined) {
  const query = useQuery({
    queryFn:
      url === undefined
        ? skipToken
        : async ({ signal }) => {
            const response = await fetch(url, {
              headers: { Range: `bytes=0-${IMAGE_SIGNATURE_LENGTH - 1}` },
              signal,
            });
            if (!response.ok) {
              return null;
            }
            const total = response.headers
              .get("Content-Range")
              ?.match(/\/(\d+)$/)?.[1];
            const length = response.headers.get("Content-Length");
            // A channel that ignores the range sends the whole file; the first
            // chunk is enough, and the rest is never read.
            const reader = response.body?.getReader();
            const first = reader ? await reader.read() : undefined;
            await reader?.cancel();
            const head = first?.value?.subarray(0, IMAGE_SIGNATURE_LENGTH);
            const bytes =
              total === undefined
                ? response.status === 200 && length !== null
                  ? Number(length)
                  : undefined
                : Number(total);
            return {
              bytes,
              format: head === undefined ? undefined : formatOfBytes(head),
              pixels: head === undefined ? undefined : photoshopPixels(head),
            } satisfies ImageFileFacts;
          },
    queryKey: ["image-file-facts", url],
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  // Settled once answered or failed, and at once when there is nothing to ask.
  return { data: query.data, settled: url === undefined || !query.isPending };
}
