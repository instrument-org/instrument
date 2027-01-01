import { useHoldWindow } from "@/client/hooks/use-hold-window";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { logger } from "@/client/lib/logger";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { type PptxViewerController } from "@extend-ai/react-pptx";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { XIcon } from "@phosphor-icons/react/X";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

/** How long the controls stay up once the pointer rests. */
const CONTROLS_MS = 2000;

/** What a key does in a slideshow, a clicker's Page Up and Page Down among them. */
const KEY_STEPS: Partial<
  Record<string, "first" | "last" | "next" | "previous">
> = {
  " ": "next",
  ArrowDown: "next",
  ArrowLeft: "previous",
  ArrowRight: "next",
  ArrowUp: "previous",
  Backspace: "previous",
  End: "last",
  Enter: "next",
  Home: "first",
  PageDown: "next",
  PageUp: "previous",
};

/**
 * A deck filling the screen a slide at a time. Hidden slides are left out, as
 * PowerPoint leaves them out. The slides before and after are drawn ahead, and
 * the one on screen stays until the next is ready, so nothing blinks between.
 */
export function PptxSlideshow({
  controller,
  deck,
  onClose,
  startIndex,
}: {
  controller: PptxViewerController;
  deck: { slideAspectRatio: number; slideWidth: number };
  /** Over, with the slide it ended on. */
  onClose: (slideIndex: number) => void;
  startIndex: number;
}) {
  const container = usePortalContainer();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [wanted, setWanted] = useState(startIndex);
  const [ready, setReady] = useState<ReadonlySet<number>>(new Set());
  const [shown, setShown] = useState(startIndex);
  const [screen, setScreen] = useState({ height: 0, width: 0 });

  const slides = (controller.getDocument()?.slides ?? []).flatMap(
    ({ hidden }, index) => (hidden && index !== startIndex ? [] : [index]),
  );
  const position = Math.max(
    0,
    slides.findLastIndex((slide) => slide <= wanted),
  );
  const current = slides[position] ?? 0;
  if (ready.has(current) && shown !== current) {
    setShown(current);
  }
  const drawn = new Set([
    shown,
    current,
    slides[position - 1] ?? current,
    slides[position + 1] ?? current,
  ]);

  const step = (to: "first" | "last" | "next" | "previous") => {
    const target =
      to === "first"
        ? 0
        : to === "last"
          ? slides.length - 1
          : position + (to === "next" ? 1 : -1);
    // The last slide stays up past its end.
    setWanted(slides[target] ?? current);
  };

  const close = useEffectEvent(() => {
    onClose(current);
  });
  useHoldWindow(true, {
    onClose: () => {
      onClose(current);
    },
  });

  useEffect(() => {
    if (!root) {
      return;
    }
    const before = document.activeElement;
    root.focus({ preventScroll: true });
    let isOver = false;
    root.requestFullscreen().catch((error: unknown) => {
      if (!isOver) {
        logger.error("The slideshow could not go full screen", error);
        toast.error("Couldn’t start the slideshow");
        close();
      }
    });
    // Escape leaves full screen without the page seeing the key.
    const onChange = () => {
      if (document.fullscreenElement !== root) {
        close();
      }
    };
    root.addEventListener("fullscreenchange", onChange);
    const observer = new ResizeObserver(() => {
      setScreen({ height: root.clientHeight, width: root.clientWidth });
    });
    observer.observe(root);
    return () => {
      isOver = true;
      root.removeEventListener("fullscreenchange", onChange);
      observer.disconnect();
      if (document.fullscreenElement === root) {
        void document.exitFullscreen();
      }
      if (before instanceof HTMLElement) {
        before.focus({ preventScroll: true });
      }
    };
  }, [root]);

  const { hide, isAwake, wake } = useAwakePointer();
  const slideHeight = deck.slideWidth / deck.slideAspectRatio;
  const scale = Math.min(
    screen.width / deck.slideWidth,
    screen.height / slideHeight,
  );

  return createPortal(
    <div
      aria-label="Slideshow"
      className={cn(
        "fixed inset-0 z-50 overflow-hidden bg-black outline-none select-none",
        !isAwake && "cursor-none",
      )}
      onClick={(event) => {
        // A link in a slide is followed.
        if (!(event.target instanceof Element && event.target.closest("a"))) {
          step("next");
        }
      }}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        const isOnButton =
          event.target instanceof Element && event.target.closest("button, a");
        const to =
          isOnButton && (event.key === "Enter" || event.key === " ")
            ? undefined
            : KEY_STEPS[event.key];
        if (to) {
          event.preventDefault();
          event.stopPropagation();
          hide();
          step(to);
        } else if (event.key === "Escape") {
          event.stopPropagation();
          onClose(current);
        }
      }}
      onPointerMove={wake}
      ref={setRoot}
      role="dialog"
      tabIndex={-1}
    >
      {[...drawn].map((index) => (
        <div
          className={cn(
            "absolute top-1/2 left-1/2 bg-white",
            index !== shown && "invisible",
          )}
          data-slideshow-slide={index}
          key={index}
          style={{
            height: slideHeight,
            transform: `translate(-50%, -50%) scale(${scale})`,
            width: deck.slideWidth,
          }}
        >
          <SlideshowSlide
            controller={controller}
            deck={deck}
            index={index}
            onDrawn={(isDrawn) => {
              setReady((before) => {
                const after = new Set(before);
                if (isDrawn) {
                  after.add(index);
                } else {
                  after.delete(index);
                }
                return after;
              });
            }}
            width={deck.slideWidth}
          />
        </div>
      ))}
      <div
        className={cn(
          "absolute bottom-6 left-1/2 flex -translate-x-1/2 cursor-default items-center gap-1 rounded-full bg-black/80 p-1 text-white ring-1 ring-white/15 transition-opacity duration-150",
          !isAwake && "pointer-events-none opacity-0",
        )}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <SlideshowButton
          disabled={position === 0}
          label="Previous slide"
          onClick={() => {
            step("previous");
          }}
        >
          <CaretLeftIcon className="size-4" />
        </SlideshowButton>
        <span className="px-1 text-[13px] tabular-nums">
          {position + 1} / {slides.length}
        </span>
        <SlideshowButton
          disabled={position === slides.length - 1}
          label="Next slide"
          onClick={() => {
            step("next");
          }}
        >
          <CaretRightIcon className="size-4" />
        </SlideshowButton>
        <SlideshowButton
          label="Exit slideshow"
          onClick={() => {
            onClose(current);
          }}
        >
          <XIcon className="size-4" />
        </SlideshowButton>
      </div>
    </div>,
    container ?? document.body,
  );
}

function SlideshowButton({
  children,
  disabled,
  label,
  onClick,
}: {
  children: ReactNode;
  disabled?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      className="grid size-8 place-items-center rounded-full outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40 disabled:hover:bg-transparent"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

/** One slide at its own size, redrawn under the one on screen when the deck is saved over. */
function SlideshowSlide({
  controller,
  deck,
  index,
  onDrawn,
  width,
}: {
  controller: PptxViewerController;
  deck: object;
  index: number;
  /** Whether the slide is there to show: true once drawn, false as it goes. */
  onDrawn: (isDrawn: boolean) => void;
  width: number;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const drawn = useEffectEvent(onDrawn);
  const cleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }
    const next = document.createElement("div");
    next.style.cssText = "position:absolute;inset:0;visibility:hidden";
    host.append(next);
    let isStale = false;
    controller.renderThumbnail(index, next, { width }).then(
      (dispose) => {
        if (isStale) {
          dispose();
          next.remove();
          return;
        }
        cleanupRef.current?.();
        next.style.visibility = "";
        cleanupRef.current = () => {
          dispose();
          next.remove();
        };
        drawn(true);
      },
      (error: unknown) => {
        next.remove();
        if (!isStale) {
          // A blank slide, which the show can go on from.
          logger.error("A slide could not be drawn", error);
          drawn(true);
        }
      },
    );
    return () => {
      isStale = true;
    };
    // `deck` is new for each deck the one controller goes on to show.
  }, [controller, deck, index, width]);
  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      drawn(false);
    },
    [],
  );
  return <div className="absolute inset-0" ref={hostRef} />;
}

/** Whether the pointer moved in the last moment, for showing it and the controls. */
function useAwakePointer() {
  const [isAwake, setAwake] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const hide = () => {
    clearTimeout(timerRef.current);
    setAwake(false);
  };
  return {
    hide,
    isAwake,
    wake: () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(hide, CONTROLS_MS);
      setAwake(true);
    },
  };
}
