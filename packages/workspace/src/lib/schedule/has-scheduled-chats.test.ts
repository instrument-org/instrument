import { expect, it } from "vitest";

import { DeviceIdSchema } from "../../schemas/device-id";
import { type Chat } from "../chat/chats";
import { hasScheduledChat } from "./has-scheduled-chats";

const HERE = DeviceIdSchema.parse("dev_00000001");

/** A chat scheduled here and paused, to run once at `start`. */
function scheduledChat(id: string, start = "2099-01-05T08:00:00"): Chat {
  // A test double: only the id, the archive and the schedule are read.
  return {
    archived: false,
    id,
    schedule: { paused: true, rule: { start, timeZone: "UTC" }, runsOn: HERE },
  } as Chat;
}

it("leaves out Update memories, one made after a delete included", () => {
  const updateMemories = [
    scheduledChat("update-memories-weekly"),
    scheduledChat("update-memories-weekly-2"),
  ];
  expect(hasScheduledChat(updateMemories, HERE)).toEqual({
    any: false,
    here: false,
  });
  expect(
    hasScheduledChat([...updateMemories, scheduledChat("morning-news")], HERE),
  ).toEqual({ any: true, here: true });
});

it("leaves out a paused chat whose only run time has passed", () => {
  expect(
    hasScheduledChat([scheduledChat("reminder", "2026-01-05T15:00:00")], HERE),
  ).toEqual({ any: false, here: false });
});
