import { APP_NAME } from "@instrument-org/shared";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { HourglassIcon } from "@phosphor-icons/react/Hourglass";
import { LaptopIcon } from "@phosphor-icons/react/Laptop";
import { StopCircleIcon } from "@phosphor-icons/react/StopCircle";

import { ChatLine } from "./chat-line";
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
  const isOne = data.events.length === 1;
  // Its words, inside its own padding, start where the notes' do.
  const goOn = onContinue && (
    <Button
      className="-my-0.5 -ml-2.5 text-foreground"
      onClick={onContinue}
      size="xs"
      variant="ghost"
    >
      Continue
    </Button>
  );
  return (
    <div>
      {data.events.map((event) => {
        // Read as the model-facing note reads it: a turn that ended on
        // something only the person can give is waiting, not finished.
        const elsewhere = elsewhereLabel(event.elsewhere);
        const waiting =
          !event.stoppedBy &&
          event.status === "done" &&
          (event.needs?.length ?? 0) > 0;
        // On an error, or cut off at a limit it can be sent on from.
        const cutShort = event.status === "error" || event.resumable === true;
        return (
          <ChatLine
            icon={
              event.stoppedBy || event.elsewhere?.outcome === "stopped" ? (
                <StopCircleIcon />
              ) : event.elsewhere?.outcome === "running" ? (
                <LaptopIcon />
              ) : waiting || event.status === "unstarted" ? (
                <HourglassIcon />
              ) : cutShort ? (
                <StopCircleIcon />
              ) : (
                <CheckCircleIcon />
              )
            }
            key={event.sessionId}
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span>
                {event.stoppedBy === "app"
                  ? event.restarted
                    ? `Interrupted when ${APP_NAME} ran into a problem: `
                    : "Interrupted when the app closed: "
                  : event.stoppedBy === "person"
                    ? "You stopped: "
                    : elsewhere !== undefined
                      ? elsewhere
                      : event.status === "overdue"
                        ? "Still working: "
                        : event.status === "unstarted"
                          ? "Not started: "
                          : waiting
                            ? "Waiting on you: "
                            : cutShort
                              ? "Stopped: "
                              : "Finished: "}
                {event.title}
                {/* Past tense on purpose: the note is written once, and what was
                left running then may have been stopped since. */}
                {event.running && event.running.length > 0
                  ? event.stoppedBy === "app"
                    ? ` · ${commands(event.running.length)} stopped`
                    : ` · ${commands(event.running.length)} left running`
                  : null}
              </span>
              {/* Beside the one task it is about, or under them all. */}
              {isOne && goOn}
            </div>
          </ChatLine>
        );
      })}
      {!isOne && goOn && <div className="py-1 pl-6">{goOn}</div>}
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
    case undefined:
    default: {
      return undefined;
    }
  }
}

function commands(count: number) {
  return count === 1 ? "1 command" : `${count} commands`;
}
