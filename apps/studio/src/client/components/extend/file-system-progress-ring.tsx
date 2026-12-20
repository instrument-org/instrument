import { cn } from "@/client/lib/utils";
import type * as React from "react";

/**
 * A glyph for something still being made or downloaded: the glyph faded,
 * with a ring over it that fills as `progress` goes from 0 to 1. Without
 * `progress` it is the glyph alone.
 */
export function WithProgressRing({
  children,
  className,
  progress,
}: {
  children: React.ReactNode;
  className?: string;
  progress: number | undefined;
}) {
  if (progress === undefined) {
    return children;
  }
  const circumference = 2 * Math.PI * 9;
  const filled = Math.min(1, Math.max(0, progress));
  return (
    <span
      className={cn(
        "relative inline-flex items-center justify-center",
        className,
      )}
      data-progress={Math.round(filled * 100)}
      role="progressbar"
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(filled * 100)}
    >
      <span className="inline-flex opacity-40">{children}</span>
      <svg
        aria-hidden
        className="absolute top-1/2 left-1/2 size-[min(100%,1.5rem)] min-h-3.5 min-w-3.5 -translate-x-1/2 -translate-y-1/2 -rotate-90"
        viewBox="0 0 24 24"
      >
        <circle
          className="stroke-foreground/20"
          cx="12"
          cy="12"
          fill="none"
          r="9"
          strokeWidth="3"
        />
        <circle
          className="stroke-foreground transition-[stroke-dashoffset] duration-100"
          cx="12"
          cy="12"
          fill="none"
          r="9"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - filled)}
          strokeLinecap="round"
          strokeWidth="3"
        />
      </svg>
    </span>
  );
}
