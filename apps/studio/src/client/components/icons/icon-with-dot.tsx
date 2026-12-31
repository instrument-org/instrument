import { useDotArrival } from "@/client/hooks/use-dot-arrival";
import { cn } from "@/client/lib/utils";
import { type ReactNode, useLayoutEffect, useRef } from "react";

/**
 * What an icon's dot is colored for: a question, something that stopped or
 * broke, or something new. `warning` is the app's own trouble, an exclamation
 * mark in the dot's place, so a plain dot can always mean a chat.
 */
export type DotTone = "asking" | "stopped" | "unread" | "warning";

const DOT_FILL: Record<DotTone, string> = {
  asking: "fill-warning-500",
  stopped: "fill-destructive",
  unread: "fill-brand-500 dark:fill-brand-400",
  warning: "fill-warning-500",
};

const HALO: Record<DotTone, string> = {
  asking: "stroke-warning-500",
  stopped: "stroke-destructive",
  unread: "stroke-brand-500 dark:stroke-brand-400",
  warning: "stroke-warning-500",
};

/**
 * The dot in the icons' own units, 256 to the icon's side: centered on the
 * outline's top right, reaching 16 past the icon's box at its top and right.
 */
const DOT = { r: 60, x: 212, y: 48 };

/** The exclamation mark's disc, wide enough for the mark to read at 16px. */
const WARNING = { r: 76, x: 206, y: 54 };

/** The dot's center in the icon's box, which it grows from and shrinks to. */
const DOT_ORIGIN = {
  transformOrigin: `${(DOT.x * 100) / 256}% ${(DOT.y * 100) / 256}%`,
};

/** What masks out a clear ring around the dot, for a spinner in the icon's place. */
const DOT_CLEARING = { 14: clearingAt(14), 16: clearingAt(16) };

function clearingAt(size: number): string {
  const px = (units: number) => ((units * size) / 256).toFixed(2);
  const clear = DOT.r + 18;
  return `radial-gradient(circle at ${px(DOT.x)}px ${px(DOT.y)}px, transparent ${px(clear)}px, black ${px(clear + 6)}px)`;
}

/**
 * Each icon's lines, whole and drawn short of the dot. They are Phosphor's
 * bold strokes (MIT) rather than its icons with a circle masked out, which
 * slices lines at whatever angle they meet it. Every line ends about 18 from
 * the dot. A pair has the same commands in the same order, so the browser can
 * ease one into the other, and an icon is one path, so a see-through ink
 * doesn't darken where its lines meet. Shortening a line with dashes instead
 * lands off by up to a pixel at these sizes, where curves are measured
 * coarsely. `ring` is the open drawing with everything but its circle folded
 * away, which is how an icon looks as a spinner becomes it. `wide` ends
 * clear of the larger exclamation mark.
 */
const SHAPES = {
  // The far end shrinks away under the dot, which stands in for it.
  branch: {
    open: "M104,64a24,24,0,1,1-48,0a24,24,0,1,1,48,0M104,192a24,24,0,1,1-48,0a24,24,0,1,1,48,0M212,48a1,1,0,1,1-2,0a1,1,0,1,1,2,0M80,88V168V160a16,16,0,0,1,16-16h80a16,16,0,0,0,14-8V136",
    whole:
      "M104,64a24,24,0,1,1-48,0a24,24,0,1,1,48,0M104,192a24,24,0,1,1-48,0a24,24,0,1,1,48,0M224,64a24,24,0,1,1-48,0a24,24,0,1,1,48,0M80,88V168V144a16,16,0,0,1,16-16h88a16,16,0,0,0,16-16V88",
  },
  chat: {
    open: "M223.6,136.9A96,96,0,0,1,79.93,211.11L42.54,223.58a8,8,0,0,1-10.12-10.12L44.9,176.1A96,96,0,0,1,123.8,32.1",
    ring: "M223.6,136.9A96,96,0,0,1,79.93,211.11L79.93,211.11a96,96,0,0,1-35.03-35.01L44.9,176.1A96,96,0,0,1,123.8,32.1",
    whole:
      "M197.5,61.8A96,96,0,0,1,79.93,211.11L42.54,223.58a8,8,0,0,1-10.12-10.12L44.9,176.1A96,96,0,0,1,197.5,61.8",
  },
  // The question mark moves over with the ring's opening.
  help: {
    open: "M223.6,136.9A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,123.8,32.1M116,148v-8c15.46,0,28-11.2,28-25s-12.54-25-28-25S88,101.2,88,115v2M120,186a4,4,0,1,1-8,0a4,4,0,1,1,8,0",
    whole:
      "M197.5,61.8A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,197.5,61.8M128,140v-8c17.67,0,32-12.54,32-28s-14.33-28-32-28S96,88.54,96,104v4M132,180a4,4,0,1,1-8,0a4,4,0,1,1,8,0",
  },
  paused: {
    open: "M223.6,136.9A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,123.8,32.1M94,103v64M142,103v64",
    ring: "M223.6,136.9A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,123.8,32.1M128,128v0M128,128v0",
    whole:
      "M197.5,61.8A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,197.5,61.8M104,96v64M152,96v64",
  },
  scheduled: {
    open: "M223.6,136.9A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,123.8,32.1M128,84v44h44",
    ring: "M223.6,136.9A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,123.8,32.1M128,128v0h0",
    whole:
      "M197.5,61.8A96,96,0,0,1,128,224A96,96,0,0,1,32,128A96,96,0,0,1,197.5,61.8M128,72v56h56",
  },
  sidebar: {
    open: "M224,137V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H122a8,8,0,0,1,0,0M88,48v160",
    whole:
      "M224,56V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H216a8,8,0,0,1,8,8M88,48v160",
    wide: "M224,160V200a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H100a8,8,0,0,1,0,0M88,48v160",
  },
} satisfies Record<
  string,
  { open: string; ring?: string; whole: string; wide?: string }
>;

export type DottedShape = keyof typeof SHAPES;

/** Closes a spinner's arc into the icon it stood in for, as it goes. */
const SETTLE = { duration: 320, easing: "cubic-bezier(0.2, 0, 0, 1)" };

/**
 * An icon with a dot at its top right that says one thing by its color, the
 * icon's lines drawn to end short of it. The dot springs in as it arrives and
 * the outline opens for it, and both go back as it leaves. While there is a
 * `busyMark`, a spinner as wide as the icon's circle, that stands in the
 * icon's place, and once it goes its ring closes into the icon. `className`
 * is for the icon alone, to fade it and leave the dot at full strength. The
 * dot reaches 1px past the icon's box, so what holds it must not clip it.
 */
export function IconWithDot({
  busyMark,
  className,
  dot,
  hasHalo = false,
  shape,
  size,
}: {
  busyMark?: ReactNode;
  className?: string;
  dot: DotTone | undefined;
  /** Whether a faint ring spreads from the dot as it arrives. */
  hasHalo?: boolean;
  shape: DottedShape;
  /** The icon's size, in px. */
  size: 14 | 16;
}) {
  const drawing: {
    open: string;
    ring?: string;
    whole: string;
    wide?: string;
  } = SHAPES[shape];
  const lines = !dot
    ? drawing.whole
    : dot === "warning"
      ? (drawing.wide ?? drawing.open)
      : drawing.open;
  const pathRef = useRef<SVGPathElement>(null);
  const isBusy = busyMark !== undefined;
  const wasBusy = useRef(isBusy);
  useLayoutEffect(() => {
    const hasSettled = wasBusy.current && !isBusy;
    wasBusy.current = isBusy;
    if (
      !hasSettled ||
      drawing.ring === undefined ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    pathRef.current?.animate(
      [
        {
          d: `path("${drawing.ring}")`,
          offset: 0,
          strokeDasharray: "0.7 1",
          transform: "rotate(-150deg)",
        },
        // No `d`, so it lands on whichever drawing the icon has by then: a
        // reply read the moment it ends has a dot for only a frame or two.
        { offset: 1, strokeDasharray: "1 1", transform: "rotate(0deg)" },
      ],
      SETTLE,
    );
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- plays as the spinner goes, never for a later change of the icon
  }, [isBusy]);
  return (
    <span
      className={cn(
        "relative flex shrink-0",
        size === 16 ? "size-4" : "size-3.5",
      )}
    >
      {isBusy ? (
        // A spinner turns, so its ring can't end short of the dot as an
        // icon's lines do, and is cut away around it.
        <span
          className="grid size-full place-items-center"
          style={dot && { maskImage: DOT_CLEARING[size] }}
        >
          {busyMark}
        </span>
      ) : (
        <svg
          aria-hidden
          className={cn("size-full overflow-visible", className)}
          data-icon-shape={shape}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="24"
          viewBox="0 0 256 256"
        >
          <path
            className="origin-center transition-[d] duration-300 ease-out motion-reduce:transition-none"
            d={lines}
            pathLength={1}
            ref={pathRef}
          />
        </svg>
      )}
      <IconDot dot={dot} hasHalo={hasHalo} />
    </span>
  );
}

/**
 * The dot by itself, over whatever fills the box it is in. It is drawn in the
 * icon's own box and units, so it stays round and keeps its distance from the
 * lines wherever the box lands between pixels.
 */
export function IconDot({
  dot,
  hasHalo = false,
}: {
  dot: DotTone | undefined;
  hasHalo?: boolean;
}) {
  const { dotRef, haloRef } = useDotArrival(dot !== undefined);
  return (
    <>
      {hasHalo && dot && (
        <span
          className="pointer-events-none absolute inset-0 opacity-0"
          ref={haloRef}
          style={DOT_ORIGIN}
        >
          <DotCircle className={cn("fill-none stroke-24", HALO[dot])} />
        </span>
      )}
      <span
        className={cn(
          "pointer-events-none absolute inset-0",
          // Arriving is the spring's (`useDotArrival`), so only leaving and a
          // change of color ease here.
          !dot &&
            "scale-0 transition-[scale] duration-200 ease-out motion-reduce:transition-none",
        )}
        data-icon-dot={dot}
        ref={dotRef}
        style={DOT_ORIGIN}
      >
        <DotCircle
          className={cn(
            "transition-[fill] duration-200 ease-out motion-reduce:transition-none",
            dot ? DOT_FILL[dot] : "fill-transparent",
          )}
          isWarning={dot === "warning"}
        />
      </span>
    </>
  );
}

function DotCircle({
  className,
  isWarning = false,
}: {
  className: string;
  isWarning?: boolean;
}) {
  const { r, x, y } = isWarning ? WARNING : DOT;
  return (
    <svg
      aria-hidden
      className="absolute inset-0 size-full overflow-visible"
      viewBox="0 0 256 256"
    >
      <circle className={className} cx={x} cy={y} r={r} />
      {isWarning && (
        <path
          className="fill-none stroke-white stroke-22"
          d={`M${x},${y - 38}v42M${x},${y + 34}v0.1`}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}
