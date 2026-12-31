import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { DeviceIdSchema } from "../../schemas/device-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type Schedule } from "../../schemas/schedule";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { writeBaseline } from "../../test/helpers/told-history";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { workspacePlaces } from "../workspace-places";
import { changedSchedule, keepScheduleStop } from "./change-schedule";
import { nextRunTimes } from "./run-times";
import { usePlaces } from "../../test/helpers/use-places";

const schedule: Schedule = {
  name: "Every day at 8:00 AM",
  paused: false,
  rule: {
    recurrenceRules: [{ frequency: "daily" }],
    start: "2026-12-07T08:00:00",
    timeZone: "America/New_York",
  },
  runsOn: DeviceIdSchema.parse("dev_00000001"),
};

const runs = (rule: Schedule["rule"]) =>
  nextRunTimes(rule, Date.parse("2026-12-07T14:00:00Z"), 2).map((ms) =>
    new Date(ms).toISOString(),
  );

describe("changedSchedule", () => {
  it("skips one run time, leaving the ones after it", () => {
    const [first] = nextRunTimes(
      schedule.rule,
      Date.parse("2026-12-07T14:00:00Z"),
      1,
    );
    const skipped = changedSchedule(schedule, { at: first ?? 0, kind: "skip" });
    expect(skipped?.rule.recurrenceOverrides).toEqual({
      "2026-12-08T08:00:00": { excluded: true },
    });
    expect(runs(schedule.rule)).toEqual([
      "2026-12-08T13:00:00.000Z",
      "2026-12-09T13:00:00.000Z",
    ]);
    expect(skipped && runs(skipped.rule)).toEqual([
      "2026-12-09T13:00:00.000Z",
      "2026-12-10T13:00:00.000Z",
    ]);
  });

  it("rewrites what each run does, and blank leaves it with no instructions", () => {
    const instructed = changedSchedule(schedule, {
      instructions: "  Check the flour price.\n",
      kind: "instruct",
    });
    expect(instructed).toEqual({
      ...schedule,
      instructions: "Check the flour price.",
    });
    expect(
      changedSchedule(instructed, { instructions: " \n", kind: "instruct" }),
    ).toEqual(schedule);
    expect(
      changedSchedule(null, { instructions: "Check it.", kind: "instruct" }),
    ).toBeNull();
  });

  it("skips a run the start of daylight saving moves, and none after it", () => {
    const early: Schedule = {
      ...schedule,
      rule: { ...schedule.rule, start: "2027-03-12T02:30:00" },
    };
    const from = Date.parse("2027-03-13T12:00:00Z");
    const [moved = 0, after] = nextRunTimes(early.rule, from, 2);
    expect(new Date(moved).toISOString()).toBe("2027-03-14T07:30:00.000Z");
    const skipped = changedSchedule(early, { at: moved, kind: "skip" });
    expect(skipped && nextRunTimes(skipped.rule, from, 1)).toEqual([after]);
  });

  it("moves a schedule here and back, with nothing else about it changed", () => {
    const paused = { ...schedule, paused: true };
    const here = changedSchedule(paused, { kind: "move" });
    expect(here).toEqual({ ...paused, runsOn: workspacePlaces().deviceId });
    expect(
      changedSchedule(here, { kind: "move", to: schedule.runsOn }),
    ).toEqual(paused);
    expect(changedSchedule(null, { kind: "move" })).toBeNull();
  });

  it("says the person paused it, until it is resumed", () => {
    const paused = changedSchedule(schedule, { kind: "pause" });
    expect(paused).toEqual({ ...schedule, paused: true, pausedBy: "person" });
    expect(changedSchedule(paused, { kind: "resume" })).toEqual(schedule);
  });

  it("puts back a stopped schedule only while the chat has none", () => {
    const restore = { kind: "restore", schedule } as const;
    const setSince = { ...schedule, name: "Every Monday" };
    expect(changedSchedule(null, restore)).toBe(schedule);
    expect(changedSchedule(setSince, restore)).toBe(setSince);
  });
});

describe("keepScheduleStop", () => {
  beforeAll(() => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-stop-"));
    usePlaces({
      chatsDir: AbsolutePathSchema.parse(path.join(root, "chats")),
      rootDir: WorkspaceDirSchema.parse(root),
      workspaceMachineDir: AbsolutePathSchema.parse(root),
    });
  });

  it("keeps the Stop on the newest message the chat shows, as the person's", async () => {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    const said = async (text: string) => {
      const id = StoreId.newMessageId();
      const createdAt = new Date();
      const saved = await ChatWrites.saveMessageWithParts(
        {
          id,
          metadata: { createdAt, sessionId },
          parts: [
            {
              metadata: {
                createdAt,
                id: StoreId.newPartId(),
                messageId: id,
                sessionId,
              },
              state: "done",
              text,
              type: "text",
            },
          ],
          role: "user",
        },
        chatId,
      );
      expect(saved.isOk()).toBe(true);
      return id;
    };
    await said("Check the prices every morning");
    const id = await said("Thanks");
    // As the first turn leaves it: newest of all, and never shown.
    await writeBaseline(chatId, sessionId);
    await keepScheduleStop(chatId, schedule);
    const messages = (
      await ChatReads.transcript({ chatId, sessionId })
    )._unsafeUnwrap();
    const newest = messages.find((message) => message.id === id);
    expect(newest?.parts.at(-1)).toMatchObject({
      data: {
        by: "person",
        changes: [
          { after: null, before: schedule, chat: chatId, field: "schedule" },
        ],
      },
      metadata: { messageId: id },
      type: "data-chatChanges",
    });
  });
});
