import { expect, it } from "vitest";

import { DeviceIdSchema } from "../../schemas/device-id";
import { type Chat } from "../chat/chats";
import { hasScheduledChat } from "./has-scheduled-chats";

const HERE = DeviceIdSchema.parse("dev_00000001");

/** A chat scheduled here, paused so no rule needs reading. */
function scheduledChat(id: string): Chat {
  // A test double: only the id, the archive and the schedule are read.
  return {
    archived: false,
    id,
    schedule: { paused: true, runsOn: HERE },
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
