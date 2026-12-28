import { Temporal } from "temporal-polyfill";
import { expect, it, vi } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { setChatSchedule } from "../chat-settings";
import { ChatWrites } from "../chat-writes";
import { workspacePlaces } from "../workspace-places";
import { startScheduler } from "./run-schedules";
import { onRunsUnderWayChange, runsUnderWay } from "./runs-under-way";
import { createMockServices } from "../../test/helpers/mock-services";
import { NO_MODELS } from "../../test/helpers/no-models";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

vi.mock("../chat/wake-queue", async (actual) => ({
  ...(await actual<object>()),
  enqueueWake: () => Promise.resolve(),
}));

/** Whether the next read of the chats fails. */
const chats = vi.hoisted(() => ({ fail: undefined as Error | undefined }));
vi.mock(import("../chat/chats"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    listChats: (workspace) => {
      const { fail } = chats;
      chats.fail = undefined;
      return fail ? Promise.reject(fail) : actual.listChats(workspace);
    },
  };
});

const DUE = Date.parse("2026-12-07T13:00:00Z");

it("fails where the chats can't be read, and asked again settles once the runs it was given are taken up, so main can let go of them", async () => {
  const { deviceId } = workspacePlaces();
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const timeZone = "America/New_York";
  (
    await setChatSchedule(chatId, {
      name: "Morning news",
      paused: false,
      rule: {
        recurrenceRules: [{ frequency: "daily" }],
        start: "2099-01-01T08:00:00",
        timeZone,
      },
      runsOn: deviceId,
    })
  )._unsafeUnwrap();
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  (
    await ChatWrites.saveMessageWithParts(
      {
        id,
        metadata,
        parts: [
          {
            data: { by: "schedule", due: DUE, name: "Morning news", timeZone },
            metadata: { ...metadata, id: StoreId.newPartId(), messageId: id },
            type: "data-scheduledRun",
          },
        ],
        role: "user",
      },
      chatId,
    )
  )._unsafeUnwrap();
  const noted: ReturnType<typeof runsUnderWay>[] = [];
  const stop = onRunsUnderWayChange(() => {
    noted.push(runsUnderWay());
  });
  const start = () =>
    startScheduler({
      cutOff: [{ chatId, due: DUE }],
      deviceId,
      services: createMockServices({
        models: NO_MODELS,
        workspace: recordingWorkspace(),
      }),
    });

  chats.fail = new Error("too many open files");
  await expect(start()).rejects.toThrow("too many open files");
  expect(noted).toEqual([]);

  // The second while the first takes them up.
  void start();
  await start();

  stop();
  expect(noted[0]).toEqual([{ chatId, cutOffBefore: true, due: DUE }]);
});
