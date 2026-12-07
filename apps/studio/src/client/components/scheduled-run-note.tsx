import { runCaption } from "@/client/lib/schedule-times";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";

import { ScheduleBubble } from "./schedule-bubble";

/**
 * What a scheduled run's turn opens on, in place of a person's message: a
 * gray bubble named for the run, with "Started by you" under it for Run Now,
 * or when it was due and what it skipped for a run that came late. A nudge
 * to a stalled run says nothing: it is the same run going on.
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
  const caption = runCaption(data, ranAt, Date.now());
  return (
    <div className="flex flex-col items-end gap-1">
      <ScheduleBubble look="sent" name={data.name} />
      {caption !== undefined && (
        <div className="pr-1 text-xs text-muted-foreground">{caption}</div>
      )}
    </div>
  );
}
