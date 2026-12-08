import { type SessionMessageDataPart } from "@instrument-org/workspace/client";

/** How late a run may start before its line says when it was due. */
const LATE_MS = 5 * 60 * 1000;

function timeOf(ms: number, now: number): string {
  const date = new Date(ms);
  const time = date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  if (date.toDateString() === new Date(now).toDateString()) {
    return `Today ${time}`;
  }
  return `${date.toLocaleDateString("en-US", { day: "numeric", month: "short", weekday: "short" })} ${time}`;
}

/**
 * The line a scheduled run's turn opens on, in place of a person's message:
 * "Scheduled · Tue, Dec 8 8:00 AM", with when it was due when it ran late
 * (after a sleep, or with the app closed), or "Started by you" for Run Now.
 * A nudge to a stalled run says nothing: it is the same run going on.
 */
export function ScheduledRunNote({
  data,
  ranAt,
}: {
  data: SessionMessageDataPart.ScheduledRunDataPart;
  ranAt: number;
}) {
  if (data.nudge !== undefined) {
    return null;
  }
  const now = Date.now();
  const late = data.due !== undefined && ranAt - data.due > LATE_MS;
  return (
    <div className="flex justify-center py-1 text-xs text-muted-foreground">
      <span>
        <span className="font-medium">
          {data.by === "person" ? "Started by you" : "Scheduled"}
        </span>
        {" · "}
        {late && data.due !== undefined
          ? `due ${timeOf(data.due, now)}, ran ${timeOf(ranAt, now)}`
          : timeOf(ranAt, now)}
      </span>
    </div>
  );
}
