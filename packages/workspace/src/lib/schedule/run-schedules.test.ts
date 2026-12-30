import { Temporal } from "temporal-polyfill";
import { expect, it, onTestFinished, vi } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { setChatSchedule } from "../chat-settings";
import { type AgentNews, onAgentNews } from "../agent-news";
import { chatById } from "../chat/chats";
import { ChatWrites } from "../chat-writes";
import { workspacePlaces } from "../workspace-places";
import { runScheduledChatNow, startScheduler } from "./run-schedules";
import { HUNG_MS } from "./scheduler";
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

/** A chat with a schedule whose latest run, for DUE, nothing answered yet. */
async function chatWithRun() {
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
  return chatId;
}

it("fails where the chats can't be read, and asked again settles once the runs it was given are taken up, so main can let go of them, and tells the person of the ones the app closed on", async () => {
  const { deviceId } = workspacePlaces();
  const chatId = await chatWithRun();
  const closedOn = await chatWithRun();
  const services = createMockServices({
    models: NO_MODELS,
    workspace: recordingWorkspace(),
  });
  const news: AgentNews[] = [];
  onAgentNews((each) => {
    news.push(each);
  });
  const noted: ReturnType<typeof runsUnderWay>[] = [];
  const stop = onRunsUnderWayChange(() => {
    noted.push(runsUnderWay());
  });
  const start = () =>
    startScheduler({
      closedOn: [{ chatId: closedOn, due: DUE }],
      cutOff: [{ chatId, due: DUE }],
      deviceId,
      services,
    });

  chats.fail = new Error("too many open files");
  await expect(start()).rejects.toThrow("too many open files");
  expect(noted).toEqual([]);

  // The second while the first takes them up.
  void start();
  await start();

  stop();
  expect(noted[0]).toEqual([{ chatId, cutOffBefore: true, due: DUE }]);

  await vi.waitFor(async () => {
    expect((await chatById(services.workspace, closedOn))?.unread).toBe(true);
  });
  expect(news).toEqual([
    { chatId: closedOn, ended: "stalled", type: "scheduledRunEnded" },
  ]);
});

it("leaves the chat of a run that hung unread, and tells the person", async () => {
  const chatId = await chatWithRun();
  const services = createMockServices({
    models: NO_MODELS,
    workspace: recordingWorkspace(),
  });
  const news: AgentNews[] = [];
  onAgentNews((each) => {
    if ("chatId" in each && each.chatId === chatId) {
      news.push(each);
    }
  });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  await startScheduler({
    closedOn: [],
    cutOff: [],
    deviceId: workspacePlaces().deviceId,
    services,
  });
  expect(await runScheduledChatNow(chatId)).toBe(true);
  await vi.advanceTimersByTimeAsync(HUNG_MS + 2 * 60_000);

  await vi.waitFor(async () => {
    expect((await chatById(services.workspace, chatId))?.unread).toBe(true);
  });
  expect(news).toEqual([
    { chatId, ended: "stalled", type: "scheduledRunEnded" },
  ]);
});
