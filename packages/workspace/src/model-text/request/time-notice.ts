import { formatDistanceStrict } from "date-fns/formatDistanceStrict";

import { type Sleep } from "../../lib/awake-clock";
import { sleptLine } from "../notes/slept-line";
import { NOTE_TAG } from "../notes/system-note";

/**
 * What a session at work for a while is told: the time, and how long the
 * person has been waiting. Those are the two things it cannot see, since its
 * calls carry no clock. What it was asked for and what it has done are in
 * front of it, so the note says neither, nor what to do about the time.
 */
export function timeNotice({
  now,
  since,
  slept,
  waitedMs,
}: {
  now: Date;
  since: "person" | "scheduled-run";
  /** The stretches this computer slept in the span, which `waitedMs` leaves out. */
  slept: readonly Sleep[];
  waitedMs: number;
}): string {
  const time = now.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const day = now.toLocaleDateString("en-US", {
    day: "numeric",
    month: "long",
    weekday: "long",
  });
  // Two fixed instants, rounded down so the note never says longer than it was.
  const waited = formatDistanceStrict(new Date(waitedMs), new Date(0), {
    roundingMethod: "floor",
  });
  const fact =
    since === "person"
      ? `The user last wrote or answered a question in this chat ${waited} ago.`
      : `This scheduled run started ${waited} ago.`;
  return [
    `<${NOTE_TAG}>`,
    `It is ${time} on ${day}. ${fact}${sleptLine(slept)}`,
    `</${NOTE_TAG}>`,
  ].join("\n");
}
