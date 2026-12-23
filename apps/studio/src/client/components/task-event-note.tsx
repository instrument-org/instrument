import { APP_NAME } from "@instrument-org/shared";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { HourglassIcon } from "@phosphor-icons/react/Hourglass";
import { LaptopIcon } from "@phosphor-icons/react/Laptop";
import { StopCircleIcon } from "@phosphor-icons/react/StopCircle";

import { cn } from "@/client/lib/utils";

import { Button } from "./ui/button";

/**
 * The line that marks why the chat woke, a task it created finishing a
 * turn or ending it waiting on the person, or that one ended without waking
 * it, stopped by the user or cut off by the app's quit. One line per task, in
 * the muted voice of a note rather than a message, since the chat's own reply
 * is what the reader is waiting for. With `onContinue`, nothing is coming
 * until the person asks for it.
 */
export function TaskEventNote({
  data,
  onContinue,
}: {
  data: SessionMessageDataPart.TaskEventDataPart;
  onContinue?: () => void;
}) {
  return (
    <div
      className={cn(
        "mt-2 flex gap-1",
        // Continue stands beside the one task it is about, or under them all.
        data.events.length === 1
          ? "flex-wrap items-center"
          : "flex-col items-start",
      )}
    >
      {data.events.map((event) => {
        // Read as the model-facing note reads it: a turn that ended on
        // something only the person can give is waiting, not finished.
        const elsewhere = elsewhereLabel(event.elsewhere);
        const waiting =
          !event.stoppedBy &&
          event.status === "done" &&
          (event.needs?.length ?? 0) > 0;
        return (
          <p
            className="flex items-center gap-1.5 text-xs text-muted-foreground"
            key={event.sessionId}
          >
            {event.stoppedBy || event.elsewhere?.outcome === "stopped" ? (
              <StopCircleIcon className="size-3.5 shrink-0" />
            ) : event.elsewhere?.outcome === "running" ? (
              <LaptopIcon className="size-3.5 shrink-0" />
            ) : waiting || event.status === "unstarted" ? (
              <HourglassIcon className="size-3.5 shrink-0" />
            ) : (
              <CheckCircleIcon className="size-3.5 shrink-0" />
            )}
            <span>
              {event.stoppedBy === "app"
                ? event.restarted
                  ? `Interrupted when ${APP_NAME} ran into a problem: `
                  : "Interrupted when the app closed: "
                : event.stoppedBy === "person"
                  ? "You stopped: "
                  : elsewhere !== undefined
                    ? elsewhere
                    : event.status === "error"
                      ? "Stopped: "
                      : event.status === "overdue"
                        ? "Still working: "
                        : event.status === "unstarted"
                          ? "Not started: "
                          : waiting
                            ? "Waiting on you: "
                            : "Finished: "}
              {event.title}
              {/* Past tense on purpose: the note is written once, and what was
                left running then may have been stopped since. */}
              {event.running && event.running.length > 0
                ? event.stoppedBy === "app"
                  ? ` · ended ${event.running.length} running`
                  : ` · left ${event.running.length} running`
                : null}
            </span>
          </p>
        );
      })}
      {onContinue && (
        <Button
          className="font-medium text-foreground"
          onClick={onContinue}
          size="xs"
          variant="ghost"
        >
          Continue
        </Button>
      )}
    </div>
  );
}

/**
 * The label of a task another computer was asked to run, from what came of
 * it there, in the past tense the note is written in: it started there after
 * the ask was taken back here, a stop asked of it stopped it before it
 * started, found it already finished, or was not carried out. None for an
 * outcome this build does not know, which takes the usual label.
 */
function elsewhereLabel(
  elsewhere:
    | SessionMessageDataPart.TaskEventDataPart["events"][number]["elsewhere"]
    | undefined,
): string | undefined {
  switch (elsewhere?.outcome) {
    case "running": {
      return `Started on ${elsewhere.computer}: `;
    }
    case "stopped": {
      return `Stopped before it started on ${elsewhere.computer}: `;
    }
    case "finished": {
      return `Finished on ${elsewhere.computer}: `;
    }
    case "notStopped": {
      return `Not stopped on ${elsewhere.computer}: `;
    }
    default: {
      return undefined;
    }
  }
}
