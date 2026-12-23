import { cssZoomOf } from "@/client/lib/middle-truncate";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { RailMegaphoneIcon } from "@/client/components/icons/rail-megaphone-icon";
import { useTheme } from "@/client/components/theme-provider";
import { ButtonGroup } from "@/client/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { feedbackReport } from "@/client/lib/problem-reports";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  type Capture,
  type CaptureContext,
  captureUrl,
} from "@/shared/captures";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { XIcon } from "@phosphor-icons/react/X";
import { useQuery } from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import {
  CAPTURE_UI_ATTRIBUTE,
  captureContext,
  captureLead,
  capturesChanged,
  copyCaptureText,
  captureEditorAtom,
  captureRequestAtom,
  captureThumbnailAtom,
  nextPaint,
  openCaptureEditor,
} from "./capture-store";
import { copyCaptureImage } from "./capture-stamp";

const CaptureEditor = lazy(() =>
  import("./capture-editor").then((m) => ({ default: m.CaptureEditor })),
);

/**
 * How long a capture waits after the window draws with the thumbnail hidden.
 * Drawn is not yet on screen, and `capturePage` copies what is on screen, so
 * without it a busy computer's capture can still show the thumbnail before it.
 * Nothing tells the page when a frame reaches the screen, so this is a margin,
 * not a guarantee.
 */
const PRESENT_MS = 80;
/** How long the white flash over the window takes to fade. */
const FLASH_MS = 220;
/** How long the picture takes to shrink into the corner. */
const FLY_MS = 520;
/** How long the thumbnail waits in the corner while the pointer is off it. */
const THUMBNAIL_MS = 6000;
/** The thumbnail's width and its distance from the corner, in layout px. */
const THUMB = { gap: 12, w: 224 };
/** How far the thumbnail is dragged right before letting go sends it away. */
const THROW_PX = 60;
/** How long it takes to slide out once thrown. */
const THROW_MS = 180;

/** Puts a capture's picture on the clipboard. */
async function copyImage(capture: Capture) {
  try {
    await copyCaptureImage(capture);
    toast.success("Copied the capture", { lead: captureLead(capture) });
  } catch (error) {
    toast.error("Couldn’t copy the capture", { cause: error });
  }
}

/** Loads a picture before it is shown, so the shrink never starts on a blank. */
function loaded(src: string) {
  const image = new Image();
  image.src = src;
  return image.decode().catch(() => undefined);
}

/**
 * Takes the capture, then flies it into the corner: the picture appears at the
 * window's size, one render starts the shrink and the flash fading, and
 * nothing renders again until it lands, so the flight runs undisturbed.
 */
async function takeAndFly({
  context,
  measure,
  setFlying,
  setHidden,
  setLanding,
  setSize,
  setThumbnail,
}: {
  context: CaptureContext;
  measure: () => { height: number; width: number };
  setFlying: (capture: Capture | null) => void;
  setHidden: (hidden: boolean) => void;
  setLanding: (landing: boolean) => void;
  setSize: (size: { height: number; width: number }) => void;
  setThumbnail: (capture: Capture | null) => void;
}) {
  const chatId = ChatIdSchema.safeParse(context.chatId);
  const [chatTitle] = await Promise.all([
    chatId.success
      ? rpcClient.workspace.chats.byId
          .call({ id: chatId.data })
          .then((chat) => chat?.title)
          .catch(() => undefined)
      : undefined,
    nextPaint().then(
      () =>
        new Promise((resolve) => {
          // oxlint-disable-next-line studio/no-loose-timers -- no event says a frame is on screen; resolving late only delays the capture
          setTimeout(resolve, PRESENT_MS);
        }),
    ),
  ]);
  const capture = await rpcClient.captures.take.call({
    ...context,
    ...(chatTitle && { chatTitle }),
  });
  await loaded(captureUrl(capture));
  setSize(measure());
  setThumbnail(null);
  setLanding(false);
  setFlying(capture);
  setHidden(false);
  await nextPaint();
  setLanding(true);
  await new Promise((resolve) => {
    setTimeout(resolve, FLY_MS);
  });
  setThumbnail(capture);
  setFlying(null);
  capturesChanged();
}

/**
 * Developer captures in one window: takes one when asked (the shortcut, the
 * strip's button), with the corner thumbnail hidden first so no capture shows
 * the one before it, shrinks the picture from the whole window into the
 * corner, leaves it there a while to copy, edit or find, and shows the editor
 * when one is opened.
 */
export function CaptureLayer() {
  const request = useAtomValue(captureRequestAtom);
  const [thumbnail, setThumbnail] = useAtom(captureThumbnailAtom);
  const editing = useAtomValue(captureEditorAtom);
  const [hidden, setHidden] = useState(false);
  // The capture shrinking into the corner, and whether it has started moving.
  const [flying, setFlying] = useState<Capture | null>(null);
  const [landing, setLanding] = useState(false);
  const [pointedAt, setPointedAt] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // The thumbnail being dragged off to the right, and whether it was let go
  // far enough to go.
  const [swipe, setSwipe] = useState<{
    dx: number;
    from: number;
    thrown: boolean;
  } | null>(null);
  const [size, setSize] = useState({ height: 0, width: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const { resolvedTheme } = useTheme();
  const { data: workspace } = useQuery(
    rpcClient.workspaces.current.queryOptions(),
  );
  const handled = useRef(request);
  const busy = useRef(false);

  useEffect(() => {
    if (request === handled.current) {
      return;
    }
    // One asked for while one is being taken is dropped.
    handled.current = request;
    if (busy.current) {
      return;
    }
    busy.current = true;
    // Read before anything moves; what the capture UI draws is left out.
    const context = captureContext({
      theme: resolvedTheme,
      workspace: workspace?.name,
    });
    setHidden(true);
    void takeAndFly({
      context,
      measure: () => ({
        height: rootRef.current?.offsetHeight ?? 0,
        width: rootRef.current?.offsetWidth ?? 0,
      }),
      setFlying,
      setHidden,
      setLanding,
      setSize,
      setThumbnail,
    })
      .catch((error: unknown) => {
        toast.error("Couldn’t capture the window", { cause: error });
      })
      .finally(() => {
        busy.current = false;
        setHidden(false);
      });
  }, [request, resolvedTheme, setThumbnail, workspace?.name]);

  // The thumbnail goes on its own after a while, unless the pointer is on it.
  useEffect(() => {
    if (!thumbnail || pointedAt || menuOpen || editing) {
      return;
    }
    const timer = setTimeout(() => {
      setThumbnail(null);
    }, THUMBNAIL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [editing, menuOpen, pointedAt, setThumbnail, thumbnail]);

  const { showInFileManager } = osConventions();
  // Only a transform moves, so the shrink runs on the compositor: the picture
  // keeps the window's size and is scaled to the thumbnail's width, landing
  // where the thumbnail, drawn at the window's shape, then takes its place.
  const scale = size.width > 0 ? THUMB.w / size.width : 1;
  const flight = landing
    ? `translate(${size.width - THUMB.gap - THUMB.w}px, ${size.height - THUMB.gap - size.height * scale}px) scale(${scale})`
    : "none";
  const shape = thumbnail?.meta?.edited ? undefined : thumbnail?.meta?.window;

  return (
    <div
      className="pointer-events-none absolute inset-0 *:pointer-events-auto"
      ref={rootRef}
      {...{ [CAPTURE_UI_ATTRIBUTE]: "" }}
    >
      {flying && (
        <img
          alt=""
          className="pointer-events-none! absolute top-0 left-0 z-[60] shadow-2xl ring-1 ring-black/15"
          src={captureUrl(flying)}
          style={{
            height: size.height,
            transform: flight,
            transformOrigin: "0 0",
            transition: `transform ${FLY_MS}ms cubic-bezier(0.34, 1.2, 0.5, 1)`,
            width: size.width,
            willChange: "transform",
          }}
        />
      )}
      {flying && (
        <div
          className="pointer-events-none! absolute inset-0 z-[61] bg-white/20"
          style={{
            opacity: landing ? 0 : 1,
            transition: `opacity ${FLASH_MS}ms ease-out`,
          }}
        />
      )}
      {thumbnail && !hidden && !editing && (
        <div
          className="group absolute right-3 bottom-3 z-50 w-56 touch-none overflow-hidden rounded-lg bg-background shadow-2xl ring-1 ring-black/15"
          onPointerCancel={() => {
            setSwipe(null);
          }}
          onPointerDown={(event) => {
            // The buttons on it take their own clicks, and so does its copy
            // menu, a portal whose presses React passes up to here.
            if (
              event.button !== 0 ||
              !(event.target instanceof Element) ||
              !event.currentTarget.contains(event.target) ||
              event.target.closest("button")
            ) {
              return;
            }
            event.currentTarget.setPointerCapture(event.pointerId);
            setSwipe({ dx: 0, from: event.clientX, thrown: false });
          }}
          onPointerEnter={() => {
            setPointedAt(true);
          }}
          onPointerLeave={() => {
            setPointedAt(false);
          }}
          onPointerMove={(event) => {
            if (swipe && !swipe.thrown) {
              setSwipe({
                ...swipe,
                dx: Math.max(
                  0,
                  (event.clientX - swipe.from) / cssZoomOf(event.currentTarget),
                ),
              });
            }
          }}
          onPointerUp={() => {
            if (!swipe || swipe.thrown) {
              return;
            }
            if (swipe.dx < THROW_PX) {
              setSwipe(null);
              return;
            }
            // Thrown off to the right: it slides out, then goes.
            setSwipe({ ...swipe, dx: THUMB.w + THUMB.gap * 2, thrown: true });
            setTimeout(() => {
              setThumbnail(null);
              setSwipe(null);
              setPointedAt(false);
            }, THROW_MS);
          }}
          style={{
            opacity: swipe?.thrown ? 0 : 1,
            transform: swipe ? `translateX(${swipe.dx}px)` : undefined,
            transition:
              swipe && !swipe.thrown && swipe.dx > 0
                ? "none"
                : `transform ${THROW_MS}ms ease-out, opacity ${THROW_MS}ms ease-out`,
          }}
        >
          <img
            alt="The newest capture"
            className="block w-full object-contain"
            draggable={false}
            src={captureUrl(thumbnail, { small: true })}
            style={{
              aspectRatio: shape
                ? `${shape.width} / ${shape.height}`
                : "16 / 10",
            }}
          />
          <div
            className={cn(
              "absolute inset-0 flex flex-col justify-between bg-black/45 p-2 opacity-0 transition-opacity",
              "group-hover:opacity-100 has-focus-visible:opacity-100",
              menuOpen && "opacity-100",
            )}
          >
            <div className="flex justify-between">
              <button
                aria-label="Put away"
                className="grid size-6 place-items-center rounded-full bg-white/90 text-black hover:bg-white"
                onClick={() => {
                  setThumbnail(null);
                  setPointedAt(false);
                }}
                type="button"
              >
                <XIcon className="size-3" weight="bold" />
              </button>
              <div className="flex gap-1.5">
                <button
                  aria-label="Send feedback"
                  className="grid size-6 place-items-center rounded-full bg-white/90 text-black hover:bg-white"
                  onClick={() => {
                    setThumbnail(null);
                    setPointedAt(false);
                    openReportDialog(
                      feedbackReport({
                        captures: [thumbnail],
                        surface: "capture",
                        tag: "bug",
                      }),
                    );
                  }}
                  title="Send feedback"
                  type="button"
                >
                  <RailMegaphoneIcon className="size-3.5" />
                </button>
                <button
                  aria-label={showInFileManager}
                  className="grid size-6 place-items-center rounded-full bg-white/90 text-black hover:bg-white"
                  onClick={() => {
                    void rpcClient.captures.show
                      .call({ name: thumbnail.name })
                      .catch((error: unknown) => {
                        toast.error("Couldn’t show the capture", {
                          cause: error,
                        });
                      });
                  }}
                  title={showInFileManager}
                  type="button"
                >
                  <FolderSimpleIcon className="size-3.5" />
                </button>
              </div>
            </div>
            <div className="flex gap-1.5">
              <ButtonGroup className="w-auto flex-1 overflow-hidden rounded-md bg-white text-xs font-medium text-black">
                <button
                  className="flex-1 py-1 hover:bg-black/5"
                  onClick={() => {
                    void copyImage(thumbnail);
                  }}
                  type="button"
                >
                  Copy
                </button>
                <DropdownMenu onOpenChange={setMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <button
                      aria-label="More ways to copy"
                      className="grid w-6 place-items-center hover:bg-black/5"
                      type="button"
                    >
                      <CaretDownIcon className="size-3" weight="bold" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" side="top">
                    <DropdownMenuItem
                      onSelect={() => {
                        void copyImage(thumbnail);
                      }}
                    >
                      Copy image
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        void copyCaptureText(thumbnail, "agent");
                      }}
                    >
                      Copy for an agent
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        void copyCaptureText(thumbnail, "path");
                      }}
                    >
                      Copy path
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
              <button
                className="flex-1 rounded-md bg-white py-1 text-xs font-medium text-black hover:bg-white/90"
                onClick={() => {
                  setPointedAt(false);
                  openCaptureEditor(thumbnail);
                }}
                type="button"
              >
                Edit
              </button>
            </div>
          </div>
        </div>
      )}
      {editing && (
        <Suspense fallback={null}>
          <CaptureEditor capture={editing} />
        </Suspense>
      )}
    </div>
  );
}
