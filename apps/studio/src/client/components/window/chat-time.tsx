import { dayOfYear, timeOfDay } from "@/client/lib/date-words";
import { displayLocale } from "@/client/lib/display-locale";
import { clockSubscriber, getSharedNow } from "@/client/lib/relative-time";
import { cn } from "@/client/lib/utils";
import { useSyncExternalStore } from "react";

import { type Chat } from "./chats";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

type TimedState = "asking" | "done" | "stopped" | "working";

const STATE_INK: Record<TimedState, string> = {
  asking: "text-warning-700 dark:text-warning-300",
  done: "text-brand-700 dark:text-brand-300",
  stopped: "text-error-700 dark:text-error-300",
  working: "text-foreground/60",
};

const STATE_WORDS: Record<TimedState, (length: string) => string> = {
  asking: (length) => `Waiting on you for ${length}`,
  done: (length) => `Done ${length} ago`,
  stopped: (length) => `Stopped ${length} ago`,
  working: (length) => `Working for ${length}`,
};

/** Each unit a time is told in, longest first, from the length it begins at. */
const UNITS = [
  { from: 365 * DAY_MS, ms: 365 * DAY_MS, short: "y", unit: "year" },
  // Days run to 99, so a time is never over three characters.
  { from: 100 * DAY_MS, ms: 7 * DAY_MS, short: "w", unit: "week" },
  { from: DAY_MS, ms: DAY_MS, short: "d", unit: "day" },
  { from: HOUR_MS, ms: HOUR_MS, short: "h", unit: "hour" },
  { from: MINUTE_MS, ms: MINUTE_MS, short: "m", unit: "minute" },
] as const;

/**
 * How long a chat has been at work, asking, stopped short or done and unread,
 * in the 16px under its icon on a row's second line, in the ink of that
 * state. A chat with nothing to catch up on has none, and nor does any state
 * in its first minute. Its tooltip says it whole. The line it stands on is
 * `relative` and leaves the 16px empty.
 */
export function ChatTime({
  chat,
  className,
  isUnread,
}: {
  chat: Pick<Chat, "status" | "statusSince">;
  className?: string;
  /** Whether the chat's icon wears the unread dot. */
  isUnread: boolean;
}) {
  const now = useSyncExternalStore(clockSubscriber(MINUTE_MS), getSharedNow);
  const state = timedStateOf(chat, isUnread);
  const since = chat.statusSince;
  const length = since === undefined ? undefined : lengthOf(now - since);
  if (!state || since === undefined || !length) {
    return null;
  }
  const words = STATE_WORDS[state](length.long);
  return (
    <span
      className={cn(
        "absolute inset-y-0 left-0 flex w-4 items-center justify-center",
        className,
      )}
    >
      <span
        aria-label={words}
        // Left of center, so three characters stay clear of the words beside.
        className={cn(
          "-translate-x-px text-[10px] leading-5 font-medium tracking-[-0.02em] whitespace-nowrap tabular-nums",
          STATE_INK[state],
        )}
        data-chat-time={state}
        role="img"
        title={`${words}\n${state === "asking" || state === "working" ? "Since " : ""}${momentWords(since, now)}`}
      >
        {length.short}
      </span>
    </span>
  );
}

function lengthOf(ms: number): undefined | { long: string; short: string } {
  const told = UNITS.find(({ from }) => ms >= from);
  if (!told) {
    return undefined;
  }
  const count = Math.floor(ms / told.ms);
  return {
    long: new Intl.NumberFormat(displayLocale, {
      style: "unit",
      unit: told.unit,
      unitDisplay: "long",
    }).format(count),
    short: `${count.toString()}${told.short}`,
  };
}

/** The time of day, after the day where that is not today. */
function momentWords(since: number, now: number): string {
  const at = new Date(since);
  return at.toDateString() === new Date(now).toDateString()
    ? timeOfDay(at)
    : `${dayOfYear(at, now)}, ${timeOfDay(at)}`;
}

function timedStateOf(
  { status }: Pick<Chat, "status">,
  isUnread: boolean,
): TimedState | undefined {
  switch (status) {
    case "failed":
    case "limited": {
      return "stopped";
    }
    case "idle": {
      return isUnread ? "done" : undefined;
    }
    case "stopped": {
      return undefined;
    }
    case "waiting": {
      return "asking";
    }
    case "working": {
      return "working";
    }
  }
}
