import { cn } from "@/client/lib/utils";
import { useId } from "react";

const SHIELD =
  "M14.86 2.82a2.3 2.3 0 0 1 2.28 0c3.03 1.74 6.2 2.72 9.52 3.02A1.9 1.9 0 0 1 28.4 7.73V15c0 6.6-4.36 11.72-11.5 14.56a2.4 2.4 0 0 1-1.8 0C7.96 26.72 3.6 21.6 3.6 15V7.73c0-.98.75-1.8 1.74-1.89 3.32-.3 6.49-1.28 9.52-3.02Z";

/**
 * Ad blocking's own icon, drawn in color as an extension's is, since it sits
 * among them: a teal shield with a check while it blocks, and a gray one
 * struck through while it is off, here or everywhere.
 */
export function AdBlockingShield({
  className,
  isBlocking,
}: {
  className?: string;
  isBlocking: boolean;
}) {
  // Each drawing names its own gradients, so two on screen never share one.
  const id = useId();
  const fill = `${id}-fill`;
  const shine = `${id}-shine`;
  const clip = `${id}-clip`;
  return (
    <svg
      aria-hidden
      className={cn(
        "shrink-0 overflow-visible drop-shadow-[0_0.5px_0.5px_rgb(0_0_0/0.4)]",
        className,
      )}
      viewBox="0 0 32 32"
    >
      <defs>
        <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
          {isBlocking ? (
            <>
              <stop offset="0" stopColor="#45b3a1" />
              <stop offset=".5" stopColor="#0e7869" />
              <stop offset="1" stopColor="#0a4a42" />
            </>
          ) : (
            <>
              <stop offset="0" stopColor="#a3a3a3" />
              <stop offset=".5" stopColor="#737373" />
              <stop offset="1" stopColor="#525252" />
            </>
          )}
        </linearGradient>
        <linearGradient id={shine} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".7" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".12" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={clip}>
          <path d={SHIELD} />
        </clipPath>
      </defs>
      <path d={SHIELD} fill={`url(#${fill})`} />
      <path
        clipPath={`url(#${clip})`}
        d={SHIELD}
        fill="none"
        stroke={`url(#${shine})`}
        strokeWidth="2.2"
      />
      <path
        d={isBlocking ? "M10.7 15.9l3.7 3.7 7-7.3" : "M11 10.5l10 10"}
        fill="none"
        stroke="#fff"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="2.8"
      />
    </svg>
  );
}
