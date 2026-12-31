import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { describeWhen } from "@/client/lib/billing";
import { cn } from "@/client/lib/utils";
import { type RPCOutput } from "@/client/rpc/client";

/** A limit this full is amber, as in the model picker. */
const RUNNING_LOW_PERCENT = 80;

type UsageWindow = NonNullable<
  RPCOutput["claudeAccount"]["usage"]
>["windows"][number];

/** The limits an account's row has a meter for, by the label Claude Code's reader gives them. */
const LIMITS = [
  { label: "5-hour", name: "Session" },
  { label: "Weekly", name: "Week" },
];

/** One read before its reset says nothing of the window after it. */
function isCurrent({ resetsAt }: UsageWindow, now: Date) {
  return !resetsAt || new Date(resetsAt) > now;
}

function resetTime({ resetsAt }: UsageWindow, now: Date) {
  return resetsAt && describeWhen(new Date(resetsAt), now);
}

/** When an account at a limit has room again: the later reset of the limits it has reached. */
export function limitResets(
  windows: UsageWindow[] | undefined,
  now: Date,
): string | undefined {
  const [last] = (windows ?? [])
    .filter(
      (window) =>
        LIMITS.some(({ label }) => label === window.label) &&
        percentOf(window) >= 100 &&
        window.resetsAt &&
        isCurrent(window, now),
    )
    .toSorted((a, b) => (b.resetsAt ?? "").localeCompare(a.resetsAt ?? ""));
  return last && `Resets ${resetTime(last, now) ?? ""}`;
}

/**
 * How much of a Claude account's session and week is used, side by side, each
 * in a place of its own: Claude reports no session while none is under way,
 * and that place stays empty. Without `windows`, not read yet, both do.
 * A limit on one model's week is in Week's tooltip.
 */
export function ClaudeUsageMeters({
  now,
  windows = [],
}: {
  now: Date;
  windows?: UsageWindow[];
}) {
  const current = windows.filter((window) => isCurrent(window, now));
  const byModel = current.filter(
    (window) => !LIMITS.some(({ label }) => label === window.label),
  );
  return (
    <div className="flex shrink-0 gap-4">
      {LIMITS.map(({ label, name }) => {
        const window = current.find((each) => each.label === label);
        return (
          <div className="w-23" key={name}>
            {window && (
              <LimitMeter
                details={detailsOf(window, name === "Week" ? byModel : [], now)}
                name={name}
                percent={percentOf(window)}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A limit's tooltip: when it resets, then each limit on one model's part of it, with its own reset where that differs. */
function detailsOf(window: UsageWindow, byModel: UsageWindow[], now: Date) {
  const time = resetTime(window, now);
  return [
    ...(time ? [`Resets ${time}`] : []),
    ...byModel.map((each) => {
      const own = resetTime(each, now);
      const used = `${each.label}: ${String(percentOf(each))}% used`;
      return own && own !== time ? `${used}, resets ${own}` : used;
    }),
  ];
}

function percentOf({ used }: UsageWindow) {
  return Math.min(100, Math.max(0, Math.round(used)));
}

/** A limit's name and percentage over a short bar, with `details` in its tooltip, which focus opens too. */
function LimitMeter({
  details,
  name,
  percent,
}: {
  details: string[];
  name: string;
  percent: number;
}) {
  const isFull = percent >= 100;
  const isHigh = percent >= RUNNING_LOW_PERCENT;
  const meter = (
    <div
      aria-label={`${name} usage`}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      aria-valuetext={[`${String(percent)}% used`, ...details].join(". ")}
      className="flex flex-col gap-1.5 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-4 focus-visible:ring-offset-card"
      role="meter"
      tabIndex={details.length > 0 ? 0 : undefined}
    >
      <div className="flex items-baseline justify-between gap-2 text-xs leading-4">
        <span className="text-muted-foreground">{name}</span>
        <span
          className={cn(
            "tabular-nums",
            isFull
              ? "font-medium text-destructive"
              : isHigh && "font-medium text-warning-700 dark:text-warning-300",
          )}
        >
          {percent}%
        </span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-foreground/8">
        <div
          className={cn(
            "h-full rounded-full",
            isFull
              ? "bg-destructive"
              : isHigh
                ? "bg-warning-500"
                : "bg-foreground/50",
          )}
          style={{ width: `${String(percent)}%` }}
        />
      </div>
    </div>
  );
  return details.length === 0 ? (
    meter
  ) : (
    <Tooltip>
      <TooltipTrigger asChild>{meter}</TooltipTrigger>
      <TooltipContent>
        {details.map((line) => (
          <p key={line}>{line}</p>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
