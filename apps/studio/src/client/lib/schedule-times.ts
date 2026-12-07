import { type SessionMessageDataPart } from "@instrument-org/workspace/client";

const DAY_MS = 24 * 60 * 60 * 1000;

/** How late a run may start before its bubble says when it was due. */
export const LATE_MS = 5 * 60 * 1000;

/** How many skipped run times a run names before it counts them instead. */
const SKIPPED_NAMED = 3;

/** "8:00 AM", in this computer's own time. */
export function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

function midnight(at: number): number {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/**
 * A day as people say it from `now`: "Today", "Tomorrow", "Yesterday", the
 * weekday within a week either way ("Thursday"), else the date ("Sun, Jan 3",
 * with the year when it isn't this one). In a sentence the first three are
 * lowercase.
 */
export function dayWords(
  at: number,
  now: number,
  { inSentence = false }: { inSentence?: boolean } = {},
): string {
  const days = Math.round((midnight(at) - midnight(now)) / DAY_MS);
  const near = { [-1]: "Yesterday", 0: "Today", 1: "Tomorrow" }[days];
  if (near !== undefined) {
    return inSentence ? near.toLowerCase() : near;
  }
  if (Math.abs(days) < 7) {
    return new Date(at).toLocaleDateString("en-US", { weekday: "long" });
  }
  return new Date(at).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    weekday: "short",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "numeric" }),
  });
}

/** "Tomorrow at 8:00 AM", "Thursday at 9:00 AM", "Sun, Jan 3 at 9:00 AM". */
export function runTimeWords(
  at: number,
  now: number,
  { inSentence = false }: { inSentence?: boolean } = {},
): string {
  return `${dayWords(at, now, { inSentence })} at ${clockTime(at)}`;
}

/**
 * The line over the chat's waiting bubble: when the next run sends, "Last
 * one" when no run comes after it, the computer it runs on when that is
 * another one, or "Paused".
 */
export function waitingCaption({
  computer,
  isLast,
  next,
  now,
  paused,
}: {
  /** The other computer's name; nothing when it runs on this one. */
  computer?: string;
  isLast: boolean;
  next: number | undefined;
  now: number;
  paused: boolean;
}): string {
  if (paused) {
    return "Paused";
  }
  if (next === undefined) {
    return "No runs left";
  }
  const when = isLast
    ? `Last one ${runTimeWords(next, now, { inSentence: true })}`
    : runTimeWords(next, now);
  return computer === undefined ? when : `${when} on ${computer}`;
}

/** "a", "a and b", "a, b and c". */
function listed(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/**
 * The line under a run's bubble: "Started by you" for Run Now; for a run
 * that started late, when it was due ("Due at 8:00 AM."); and the run times
 * it skipped ("Skipped Friday."). Nothing for a run on time that skipped
 * none.
 */
export function runCaption(
  data: SessionMessageDataPart.ScheduledRunDataPart,
  ranAt: number,
  now: number,
): string | undefined {
  if (data.by === "person") {
    return "Started by you";
  }
  const said: string[] = [];
  if (data.due !== undefined && ranAt - data.due > LATE_MS) {
    said.push(
      midnight(data.due) === midnight(ranAt)
        ? `Due at ${clockTime(data.due)}.`
        : `Due ${runTimeWords(data.due, now, { inSentence: true })}.`,
    );
  }
  const skipped = data.skipped ?? [];
  if (skipped.length > SKIPPED_NAMED) {
    said.push(`Skipped ${skipped.length.toString()} runs.`);
  } else if (skipped.length > 0) {
    const named = skipped.map((at) =>
      midnight(at) === midnight(ranAt)
        ? clockTime(at)
        : dayWords(at, now, { inSentence: true }),
    );
    const words = listed([...new Set(named)]);
    said.push(`Skipped ${words}.`);
  }
  return said.length > 0 ? said.join(" ") : undefined;
}
