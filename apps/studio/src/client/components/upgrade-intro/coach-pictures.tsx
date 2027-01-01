import { cn } from "@/client/lib/utils";
import { NEW_SCHEDULED_CHAT_WORDS } from "@/shared/new-scheduled-chat";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { FingerprintIcon } from "@phosphor-icons/react/Fingerprint";

/**
 * Pictures for a coach mark's well (`CoachMark`'s `picture`). Each is a few
 * small cards or marks drawn with the app's own tokens, at most 72px tall so
 * the well keeps one height, with one spot of teal and the rest gray.
 */

/** A line of text in a picture, as a rounded bar. */
function Bar({ width }: { width: number }) {
  return (
    <span
      className="block h-1.5 shrink-0 rounded-full bg-foreground/20"
      style={{ width }}
    />
  );
}

const SLIP =
  "absolute flex h-8 w-44 items-center gap-2 rounded-lg px-2.5 shadow-float-sm";

/**
 * The Update memories mark's picture: saved memories in a close stack, the
 * newest in front under Memory's fingerprint. The two behind are blank and
 * solid, each a step nearer the well's color, so neither shows through.
 */
export function UpdateMemoriesPicture() {
  return (
    <div className="relative flex h-18 w-44 items-center justify-center">
      <div
        className={cn(
          SLIP,
          "-translate-y-2.25 scale-[0.86] bg-[color-mix(in_oklab,var(--color-popover)_30%,var(--color-gray-100))] dark:bg-[color-mix(in_oklab,var(--color-popover)_40%,var(--color-background))]",
        )}
      />
      <div
        className={cn(
          SLIP,
          "-translate-y-0.5 scale-[0.93] bg-[color-mix(in_oklab,var(--color-popover)_60%,var(--color-gray-100))] dark:bg-[color-mix(in_oklab,var(--color-popover)_70%,var(--color-background))]",
        )}
      />
      <div className={cn(SLIP, "translate-y-1.5 bg-popover")}>
        <FingerprintIcon className="size-[15px] shrink-0 text-brand-600 dark:text-brand-300" />
        <Bar width={84} />
      </div>
    </div>
  );
}

/** The week's days by their letters, the weekdays first. */
const WEEK = [
  ["mon", "M"],
  ["tue", "T"],
  ["wed", "W"],
  ["thu", "T"],
  ["fri", "F"],
  ["sat", "S"],
  ["sun", "S"],
] as const;

const WEEKDAYS = 5;

/**
 * The scheduled chats mark's picture: the schedule a new scheduled chat
 * starts with, outlined, over the week with its weekdays lit.
 */
export function ScheduledChatsPicture() {
  return (
    <div className="flex flex-col items-center gap-2.5">
      <div className="flex h-8 items-center gap-2 rounded-lg bg-foreground/6 px-2.5 text-[13px] text-muted-foreground">
        <ClockIcon className="size-[15px] shrink-0" />
        {NEW_SCHEDULED_CHAT_WORDS.replace(/,\s*$/, "")}
      </div>
      <div className="flex gap-1.5">
        {WEEK.map(([day, letter], index) => (
          <span
            className={cn(
              "grid size-6 place-items-center rounded-full text-[11px] font-medium",
              index < WEEKDAYS
                ? "bg-brand-50 text-brand-600 dark:bg-brand-400/30 dark:text-brand-200"
                : "bg-foreground/7 text-muted-foreground",
            )}
            key={day}
          >
            {letter}
          </span>
        ))}
      </div>
    </div>
  );
}
