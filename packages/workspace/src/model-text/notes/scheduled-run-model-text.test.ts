import { expect, it } from "vitest";

import { SessionMessage } from "../../schemas/session/message";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { lateRunNote } from "./scheduled-run-model-text";

const DUE = Date.parse("2026-12-05T21:00:00Z");
const HOUR = 60 * 60 * 1000;

/** What the agent reads of a run that started at `startedAt`. */
function read(
  startedAt: number,
  data: Partial<SessionMessageDataPart.ScheduledRunDataPart> = {},
) {
  const sessionId = StoreId.newSessionId();
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(startedAt), sessionId };
  return SessionMessage.toUIMessages([
    {
      id,
      metadata,
      parts: [
        {
          data: {
            by: "schedule",
            due: DUE,
            name: "Turn on the heater",
            timeZone: "America/Chicago",
            ...data,
          },
          metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
          type: "data-scheduledRun",
        },
      ],
      role: "user",
    },
  ])
    .flatMap(({ parts }) => parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

// The whole note, so a change to the words the agent reads shows in review.
it("tells a late run the time, how late it is, and to leave out a job whose time has passed", () => {
  expect(read(DUE + 17 * HOUR, { skipped: [DUE - 48 * HOUR, DUE - 24 * HOUR] }))
    .toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      This is the run of this chat's schedule ("Turn on the heater") due Sat, Dec 5, 3:00 PM CST. It is now Sun, Dec 6, 8:00 AM CST, so this run is 17 hours late, most likely because the computer was asleep or this chat was still at work. The runs due Thu, Dec 3, 3:00 PM CST, Fri, Dec 4, 3:00 PM CST passed without running. If the job only made sense at its own time, don't do it: say in one line that you left it undone and why. Otherwise do what the schedule is for, as if asked again now, and end with what you found. When that leaves later runs nothing to do (what it waited for has come, or is off), stop the schedule in this run and say so; otherwise say nothing of the schedule. The user may not be at the screen: ask with a question card only for what you can't go on without.
      </instrument-system-note>"
    `);
});

it("says nothing of the time to a run within five minutes of it", () => {
  expect(read(DUE + 5 * 60 * 1000)).not.toContain("so this run is");
  expect(read(DUE + 5 * 60 * 1000 + 1)).toContain("5 minutes late");
});

it("tells a run the person started nothing of being late for the time it took", () => {
  const note = read(DUE + HOUR, { by: "person" });
  expect(note).toContain("The user started a run");
  expect(note).not.toContain("so this run is");
});

it("tells a run whose first request went out late the same, after its note", () => {
  expect(
    lateRunNote({
      due: DUE,
      now: new Date(DUE + 17 * HOUR),
      timeZone: "America/Chicago",
    }),
  ).toMatchInlineSnapshot(`
    "
    <instrument-system-note>
    This scheduled run waited before it could begin. It is now Sun, Dec 6, 8:00 AM CST, so this run is 17 hours late, most likely because the computer was offline or asleep. If the job only made sense at its own time, don't do it: say in one line that you left it undone and why. Otherwise go on with it.
    </instrument-system-note>"
  `);
});

it("says only when a run started above the replies a rollover carried of it", () => {
  expect(
    read(DUE + 17 * HOUR, {
      dateOnly: true,
      instructions: "Turn it on.",
      skipped: [DUE - 24 * HOUR],
    }),
  ).toMatchInlineSnapshot(`
    "
    <instrument-system-note>
    A run of this chat's schedule ("Turn on the heater") started Sun, Dec 6, 8:00 AM CST. What you told the user in it:
    </instrument-system-note>"
  `);
});
