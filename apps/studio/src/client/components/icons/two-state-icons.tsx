import { cn } from "@/client/lib/utils";
import { useState } from "react";

/**
 * Icons that ease one drawing into the other. A pair has the same commands in
 * the same order, so the browser can (`d` is a CSS property). The lines and
 * outlines are Phosphor's bold ones (MIT), split where the other drawing
 * needs another point. The star's fill grows from its middle, which is the
 * hole in the outline closing.
 */
const DRAWINGS = {
  checked: {
    off: "M40,128L128,128L216,128",
    on: "M40,144L96,200L224,72",
  },
  playing: {
    off: "M64,39.9C64,28,76,20,88.3,26.4L146,61.7C146,61.7,146,61.7,146,61.7L146,194.3C146,194.3,146,194.3,146,194.3L88.3,229.6C76,236,64,228,64,216.1ZM142,59.2C142,59.2,142,59.2,142,59.2L232.4,114.5C237.2,117.4,240,122.6,240,128L240,128C240,133.4,237.2,138.6,232.4,141.5L142,196.8C142,196.8,142,196.8,142,196.8Z",
    on: "M40,48C40,39.16,47.16,32,56,32L96,32C104.84,32,112,39.16,112,48L112,208C112,216.84,104.84,224,96,224L56,224C47.16,224,40,216.84,40,208ZM144,48C144,39.16,151.16,32,160,32L200,32C208.84,32,216,39.16,216,48L216,208C216,216.84,208.84,224,200,224L160,224C151.16,224,144,216.84,144,208Z",
  },
  starred: {
    off: "M243,96A20.33,20.33,0,0,0,225.26,82L168.67,77.43L146.83,24.62A20.36,20.36,0,0,0,109.17,24.62L87.35,77.44L30.76,82A20.45,20.45,0,0,0,19.1,117.88L62.28,155.12L49.08,210.82A20.37,20.37,0,0,0,79.57,233L128,203.19L176.43,233A20.39,20.39,0,0,0,206.92,210.85L193.72,155.15L236.9,117.91A20.43,20.43,0,0,0,243,96ZM172.53,141.7A12,12,0,0,0,168.69,153.56L181.58,208L134.29,178.92A12,12,0,0,0,121.71,178.92L74.42,208L87.31,153.6A12,12,0,0,0,83.47,141.74L41.2,105.24L96.6,100.77A12,12,0,0,0,106.73,93.39L128,41.89L149.27,93.39A12,12,0,0,0,159.4,100.77L214.8,105.24Z",
    on: "M243,96A20.33,20.33,0,0,0,225.26,82L168.67,77.43L146.83,24.62A20.36,20.36,0,0,0,109.17,24.62L87.35,77.44L30.76,82A20.45,20.45,0,0,0,19.1,117.88L62.28,155.12L49.08,210.82A20.37,20.37,0,0,0,79.57,233L128,203.19L176.43,233A20.39,20.39,0,0,0,206.92,210.85L193.72,155.15L236.9,117.91A20.43,20.43,0,0,0,243,96ZM128.45,125.11A0.12,0.12,0,0,0,128.41,125.23L128.54,125.78L128.06,125.48A0.12,0.12,0,0,0,127.94,125.48L127.46,125.78L127.59,125.23A0.12,0.12,0,0,0,127.55,125.11L127.13,124.75L127.69,124.7A0.12,0.12,0,0,0,127.79,124.63L128,124.11L128.21,124.63A0.12,0.12,0,0,0,128.31,124.7L128.87,124.75Z",
  },
  stop: {
    off: "M56,112L56,112L128,40L128,40L200,112L200,112M128,40L128,216",
    on: "M128,186L70,186L70,70L186,70L186,186L128,186M128,70L128,186",
  },
} satisfies Record<string, { off: string; on: string }>;

/**
 * Icons whose two drawings have too little in common to ease between, so the
 * parts of one leave as the other's arrive (`globals.css` has the timing).
 * Also Phosphor's bold ones, but for the muted speaker's X, which is a slash
 * there.
 */
const COPY = {
  check: "M40,144L96,200L224,72",
  sheets:
    "M168,168L216,168L216,40L88,40L88,88M40,88L168,88L168,216L40,216L40,88",
};

const PIN = {
  hole: "M163.89,147.33A12,12,0,0,0,161.66,161.17C165.09,168.03,168.56,182.17,155.38,201.82L54.08,100.53C75.17,85.94,93.61,93.89,95.08,94.53A11.67,11.67,0,0,0,108.89,92.24L163.32,37.63L218.32,92.63Z",
  whole:
    "M238.15,78.54L177.46,17.86A20,20,0,0,0,149.16,17.86L97.2,70C84.77,66.67,60.52,64.28,35.46,84.5A20,20,0,0,0,33.86,114.23L79.32,159.7L39.52,199.5A12,12,0,0,0,56.52,216.5L96.32,176.69L141.79,222.15A20,20,0,0,0,155.91,228C156.37,228,156.84,228,157.31,227.95A20,20,0,0,0,171.87,220C176.56,213.77,182.87,203.87,186.31,192S189.76,169.12,186.47,158.6L238.17,106.73A20,20,0,0,0,238.15,78.54Z",
};

const SPEAKER = {
  horn: "M80,168H32a8,8,0,0,1-8-8V96a8,8,0,0,1,8-8H80l72-56V224L80,168V88",
  waves:
    "M192,106.85C202.6,118.95,202.6,137.05,192,149.15M221.67,80C246.1,107.3,246.1,148.7,221.67,176",
  x: "M192,104L240,152M240,104L192,152",
};

type IconProps = { className?: string; size?: number };

const EASE = "duration-300 ease-out motion-reduce:transition-none";

/** An icon drawn in lines. */
function LineIcon({
  children,
  className,
  size,
  ...label
}: IconProps & {
  "aria-label"?: string;
  children: React.ReactNode;
  "data-copied"?: "";
  "data-muted"?: "";
}) {
  return (
    <svg
      aria-hidden={label["aria-label"] === undefined || undefined}
      className={className}
      fill="none"
      height={size ?? "1em"}
      role={label["aria-label"] === undefined ? undefined : "img"}
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="24"
      viewBox="0 0 256 256"
      width={size ?? "1em"}
      {...label}
    >
      {children}
    </svg>
  );
}

/** An icon drawn as filled outlines. */
function FilledIcon({
  className,
  drawing,
  isOn,
  size,
  ...label
}: IconProps & {
  "aria-label"?: string;
  drawing: { off: string; on: string };
  isOn: boolean;
}) {
  return (
    <svg
      aria-hidden={label["aria-label"] === undefined || undefined}
      className={className}
      fill="currentColor"
      height={size ?? "1em"}
      role={label["aria-label"] === undefined ? undefined : "img"}
      viewBox="0 0 256 256"
      width={size ?? "1em"}
      {...label}
    >
      <path
        className={cn("transition-[d]", EASE)}
        d={isOn ? drawing.on : drawing.off}
      />
    </svg>
  );
}

/**
 * A checkbox's check, drawn in one stroke as it is checked and gone at once
 * as it is not. A dash, for a box over some that are checked, bends into it.
 * One checked from the start is whole from its first frame.
 */
export function DrawnCheckIcon({
  isDash = false,
  isShown,
  ...rest
}: IconProps & { isDash?: boolean; isShown: boolean }) {
  return (
    <LineIcon {...rest}>
      <path
        className={cn(
          "[stroke-dasharray:1]",
          isShown
            ? "transition-[d,stroke-dashoffset] duration-200 ease-out [stroke-dashoffset:0] motion-reduce:transition-none"
            : "opacity-0 [stroke-dashoffset:1]",
        )}
        d={isDash ? DRAWINGS.checked.off : DRAWINGS.checked.on}
        pathLength={1}
      />
    </LineIcon>
  );
}

/**
 * Copy, whose sheets fade as a check is drawn once it has copied. Without
 * `isCopied`, a `data-copied` on what holds it says so, which costs no render
 * (`.markdown-table-row-copy`).
 */
export function CopyCheckIcon({
  isCopied = false,
  ...rest
}: IconProps & { isCopied?: boolean }) {
  return (
    <LineIcon {...rest} data-copied={isCopied ? "" : undefined}>
      <path className="copy-sheets" d={COPY.sheets} />
      <path className="copy-check" d={COPY.check} pathLength={1} />
    </LineIcon>
  );
}

/** Send's arrow, whose head widens into Stop's square. */
export function SendStopIcon({
  isStop,
  ...rest
}: IconProps & { isStop: boolean }) {
  return (
    <LineIcon {...rest}>
      <path
        className={cn(
          "fill-current transition-[d,fill-opacity]",
          EASE,
          !isStop && "[fill-opacity:0]",
        )}
        d={isStop ? DRAWINGS.stop.on : DRAWINGS.stop.off}
      />
    </LineIcon>
  );
}

/** A speaker, whose waves slide back into it as an X grows while it is muted. */
export function SpeakerMuteIcon({
  isMuted,
  ...rest
}: IconProps & { "aria-label"?: string; isMuted: boolean }) {
  return (
    <LineIcon {...rest} data-muted={isMuted ? "" : undefined}>
      <path d={SPEAKER.horn} />
      <path className="speaker-waves" d={SPEAKER.waves} />
      <path className="speaker-x" d={SPEAKER.x} />
    </LineIcon>
  );
}

/** Play's triangle, or the two bars of Pause while something plays. */
export function PlayPauseIcon({
  isPlaying,
  ...rest
}: IconProps & { isPlaying: boolean }) {
  return <FilledIcon {...rest} drawing={DRAWINGS.playing} isOn={isPlaying} />;
}

/** A star, filled once what it is for is bookmarked. */
export function StarFillIcon({
  isFilled,
  ...rest
}: IconProps & { isFilled: boolean }) {
  return <FilledIcon {...rest} drawing={DRAWINGS.starred} isOn={isFilled} />;
}

/**
 * A pin, filled while what it is for is pinned. It lifts, pushes in and fills
 * as it lands, and is pulled out as it is unpinned. One that only shows while
 * pinned can't see the change itself, so what holds it passes the `motion`.
 */
export function PinFillIcon({
  className,
  isFilled,
  motion,
  size,
  ...label
}: IconProps & {
  "aria-label"?: string;
  isFilled: boolean;
  motion?: PinMotion;
}) {
  const own = usePinMotion(isFilled);
  const { className: moving, onEnd } = motion ?? own;
  return (
    <svg
      aria-hidden={label["aria-label"] === undefined || undefined}
      className={cn(className, moving)}
      data-pinned={isFilled ? "" : undefined}
      fill="currentColor"
      height={size ?? "1em"}
      onAnimationEnd={onEnd}
      role={label["aria-label"] === undefined ? undefined : "img"}
      viewBox="0 0 256 256"
      width={size ?? "1em"}
      {...label}
    >
      <path className="pin-outline" d={PIN.whole + PIN.hole} />
      <path className="pin-hole" d={PIN.hole} />
      <path className="pin-whole" d={PIN.whole} />
    </svg>
  );
}

type PinMotion = ReturnType<typeof usePinMotion>;

/** How a pin moves as it is pinned or unpinned: once, and still as it first shows. */
export function usePinMotion(isPinned: boolean) {
  const [was, setWas] = useState(isPinned);
  const [moving, setMoving] = useState<"pin-in" | "pin-out">();
  if (isPinned !== was) {
    setWas(isPinned);
    setMoving(isPinned ? "pin-in" : "pin-out");
  }
  return {
    className: moving,
    onEnd: () => {
      setMoving(undefined);
    },
  };
}
