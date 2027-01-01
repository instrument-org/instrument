import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { Button } from "@/client/components/ui/button";
import { cn } from "@/client/lib/utils";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

/** A box on screen, in on-screen px, as `getBoundingClientRect` reads it. */
export type Box = Pick<DOMRect, "height" | "left" | "top" | "width">;

const isSameBox = (a: Box | undefined, b: Box | undefined) =>
  a?.left === b?.left &&
  a?.top === b?.top &&
  a?.width === b?.width &&
  a?.height === b?.height;

/** The box around `elements`, cut to `within`'s; undefined for none. */
export function boxAround(
  elements: readonly Element[],
  within: Element,
): DOMRect | undefined {
  const bounds = within.getBoundingClientRect();
  const boxes = elements.map((element) => element.getBoundingClientRect());
  if (boxes.length === 0) {
    return undefined;
  }
  const left = Math.max(bounds.left, Math.min(...boxes.map((box) => box.left)));
  const right = Math.min(
    bounds.right,
    Math.max(...boxes.map((box) => box.right)),
  );
  const top = Math.max(bounds.top, Math.min(...boxes.map((box) => box.top)));
  const bottom = Math.min(
    bounds.bottom,
    Math.max(...boxes.map((box) => box.bottom)),
  );
  return right > left && bottom > top
    ? DOMRect.fromRect({
        height: bottom - top,
        width: right - left,
        x: left,
        y: top,
      })
    : undefined;
}

/**
 * Where `find` places what a coach mark points at, read every frame while
 * the mark is up, so it follows a sidebar sliding out or a panel opening;
 * undefined while there is nothing to point at.
 */
export function useTargetBox(find: () => Box | undefined): Box | undefined {
  const [box, setBox] = useState<Box>();
  const findNow = useEffectEvent(find);
  useEffect(() => {
    let frame = 0;
    let last: Box | undefined;
    const read = () => {
      const next = findNow();
      const shown =
        next && next.width > 0 && next.height > 0 ? next : undefined;
      if (!isSameBox(last, shown)) {
        last = shown && {
          height: shown.height,
          left: shown.left,
          top: shown.top,
          width: shown.width,
        };
        setBox(last);
      }
      frame = requestAnimationFrame(read);
    };
    read();
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  return box;
}

/** How far the ring stands off what it rings, in on-screen px. */
const RING_GAP = 3;

/** The even teal ring a coach mark draws around what it points at, standing off it by `RING_GAP`. */
export function CoachRing({ box }: { box: Box }) {
  const container = usePortalContainer();
  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed z-(--layer-float) rounded-xl border-2 border-brand-500 shadow-[0_0_0_4px_color-mix(in_oklab,var(--color-brand-500)_12%,transparent)]"
      data-coach-ring=""
      style={{
        height: box.height + RING_GAP * 2,
        left: box.left - RING_GAP,
        top: box.top - RING_GAP,
        width: box.width + RING_GAP * 2,
      }}
    />,
    container ?? document.body,
  );
}

/**
 * How long a coach mark waits for what it points at before it goes on as
 * its button would, or as `onMissing` says: a step with nothing on screen to
 * point at (an extension's side panel in place of the app's, say) has no
 * button to press.
 */
const MISSING_TARGET_MS = 2000;

/**
 * A hint at something new, and one step of an upgrade introduction: an even
 * teal ring around part of the window, the window left as it is under it, and
 * a plain popover card beside it with a picture in a well at its top where it
 * has one, what the part is for, and the way on. Neither Escape nor a click
 * elsewhere puts it away.
 */
export function CoachMark({
  action,
  children,
  dismiss,
  find,
  keepsCaret = false,
  onMissing,
  picture,
  side,
  step,
  title,
}: {
  /** The button that goes on, and what it does. */
  action: { label: string; onClick: () => void };
  children: ReactNode;
  /** The quieter button beside `action`, for one that does more than go on. */
  dismiss?: { label: string; onClick: () => void };
  /** What the mark points at, found fresh each frame. */
  find: () => Box | undefined;
  /** Leaves the caret where it is, for a mark that can come up while the person types. */
  keepsCaret?: boolean;
  /**
   * What happens in place of `action` once there has been nothing to point
   * at for `MISSING_TARGET_MS`, and whether the mark was on screen before.
   */
  onMissing?: (wasShown: boolean) => void;
  /**
   * A small drawing of what the mark introduces, centered in the card's well.
   * It is decoration: the title and the words say everything it does.
   */
  picture?: ReactNode;
  side: "left" | "right";
  /** Which step this is of how many, for one of several. */
  step?: { at: number; of: number };
  title: string;
}) {
  const box = useTargetBox(find);
  const isMissing = box === undefined;
  const wasShown = useRef(false);
  const goOn = useEffectEvent(() => {
    if (onMissing) {
      onMissing(wasShown.current);
    } else {
      action.onClick();
    }
  });
  useEffect(() => {
    if (!isMissing) {
      wasShown.current = true;
      return;
    }
    // Timed only while the window is in sight: hidden, it draws no frames,
    // so what the mark points at can't be found.
    let timer: number | undefined;
    const time = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") {
        timer = window.setTimeout(goOn, MISSING_TARGET_MS);
      }
    };
    time();
    document.addEventListener("visibilitychange", time);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", time);
    };
  }, [isMissing]);
  if (!box) {
    return null;
  }
  const anchor = {
    current: {
      getBoundingClientRect: () =>
        DOMRect.fromRect({
          height: box.height,
          width: box.width,
          x: box.left,
          y: box.top,
        }),
    },
  };
  return (
    <>
      <CoachRing box={box} />
      <Popover open>
        <PopoverAnchor virtualRef={anchor} />
        <PopoverContent
          align="center"
          aria-label={title}
          className="w-82 overflow-visible rounded-2xl p-0 shadow-float-md"
          collisionPadding={16}
          data-upgrade-intro=""
          onEscapeKeyDown={(event) => {
            event.preventDefault();
          }}
          onInteractOutside={(event) => {
            event.preventDefault();
          }}
          onOpenAutoFocus={(event) => {
            if (keepsCaret) {
              event.preventDefault();
            }
          }}
          side={side}
          sideOffset={14}
          updatePositionStrategy="always"
        >
          <PopoverPrimitive.Arrow asChild height={7} width={14}>
            {/* Outlined on its two outer edges only, and a pixel into the
                card so its fill covers the card's own edge where they meet. */}
            <svg
              className="block -translate-y-px overflow-visible"
              viewBox="0 0 14 7"
            >
              <path className="fill-popover" d="M0 0L7 7L14 0Z" />
              <path
                className="fill-none stroke-foreground/8"
                d="M0 0L7 7L14 0"
                strokeWidth={1}
              />
            </svg>
          </PopoverPrimitive.Arrow>
          {picture !== undefined && (
            <div className="px-2 pt-2">
              {/* The well: the window's own ground, a step under the card in
                  both themes, so a picture's cards stand on it as the card
                  stands on the window. */}
              <div
                aria-hidden
                className="flex min-h-26 items-center justify-center overflow-hidden rounded-[10px] bg-gray-100 py-4 dark:bg-background dark:inset-ring dark:inset-ring-white/6"
                data-coach-picture=""
              >
                {picture}
              </div>
            </div>
          )}
          <div
            className={cn(
              "relative px-4 pb-4",
              picture === undefined ? "pt-4" : "pt-3",
            )}
          >
            <h2 className="text-[15px] leading-6 font-semibold">{title}</h2>
            <p className="mt-1 text-[13px] leading-5 text-pretty text-muted-foreground">
              {children}
            </p>
            <div className="mt-4 flex items-center justify-end gap-2">
              {step && (
                <span className="flex-1 text-xs text-muted-foreground tabular-nums">
                  {step.at} of {step.of}
                </span>
              )}
              {dismiss && (
                <Button
                  onClick={dismiss.onClick}
                  size="sm"
                  variant="ghost-muted"
                >
                  {dismiss.label}
                </Button>
              )}
              <Button onClick={action.onClick} size="sm" variant="brand">
                {action.label}
              </Button>
            </div>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
