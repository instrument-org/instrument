import { cn } from "@/client/lib/utils";

/** A limit this full is drawn as running low. */
const RUNNING_LOW_PERCENT = 80;

/**
 * One usage limit as a row: its name and when it resets on the left, a thin
 * meter and the percentage used on the right. It has a row's height and type
 * and no side padding of its own, so `className` sets it in a card or under
 * a row's words. The meter keeps its width at any window size, amber from
 * 80% and red when full.
 */
export function UsageMeter({
  className,
  detail,
  label,
  percent,
}: {
  className?: string;
  detail?: string;
  label: string;
  percent: number;
}) {
  const shown = Math.min(100, Math.max(0, Math.round(percent)));
  const isFull = shown >= 100;
  const isHigh = shown >= RUNNING_LOW_PERCENT;
  return (
    <div
      className={cn("flex min-h-14 items-center gap-4 py-3", className)}
      data-usage-meter={label}
    >
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-5 font-medium">{label}</div>
        {detail && (
          <div className="mt-0.5 text-[13px] leading-[18px] text-muted-foreground">
            {detail}
          </div>
        )}
      </div>
      <div
        aria-label={label}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={shown}
        className="h-1.5 w-40 shrink-0 overflow-hidden rounded-full bg-foreground/8"
        role="meter"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width]",
            isFull
              ? "bg-destructive"
              : isHigh
                ? "bg-warning-500"
                : "bg-brand-500",
          )}
          // A sliver stays visible at 0%, so the track reads as a meter.
          style={{ width: `${Math.max(shown, 3)}%` }}
        />
      </div>
      <span
        className={cn(
          "w-10 shrink-0 text-right text-sm tabular-nums",
          isFull
            ? "font-medium text-destructive"
            : isHigh && "font-medium text-warning-700 dark:text-warning-300",
        )}
      >
        {shown}%
      </span>
    </div>
  );
}
