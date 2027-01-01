import fs from "node:fs/promises";
import path from "node:path";

import { Temporal } from "temporal-polyfill";
import { expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { type SessionMessage } from "../../../schemas/session/message";
import { StoreId } from "../../../schemas/store-id";
import { ChatWrites } from "../../chat-writes";
import { chatFor } from "../../../test/helpers/chat-record";
import { thisDevice } from "../../chat/asks";
import { archiveChat, listChats } from "../../chat/chats";
import { setChatSchedule } from "../../chat-settings";
import { scheduledRunsWaiting } from "../../schedule/run-schedules";
import { runsUnderWay } from "../../schedule/runs-under-way";
import { DEVICE_B, DEVICE_C } from "../../records/test-records";
import { loadModelPicks } from "../../settings/model-picks";
import { DEVICE_FILE_NAME } from "../../workspace-layout";
import { localRecordsLayout } from "../../local-records/local-layout";
import { workspacePlaces } from "../../workspace-places";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { recordingWorkspace } from "../../../test/helpers/recording-workspace";
import { createMockServices } from "../../../test/helpers/mock-services";
import { NO_MODELS } from "../../../test/helpers/no-models";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

/** A run's wake, which a real one would start a turn with a model for. */
const enqueueWake = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("../../chat/wake-queue", async (actual) => ({
  ...(await actual<object>()),
  enqueueWake,
}));

/** With no agent at work, which is all a chat's row reads of it. */
const workspace = recordingWorkspace();

function host() {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({ models: NO_MODELS, workspace }),
  };
  return hostClientInProcess(context);
}

it("lists the chats for main's scheduler with what crosses a port", async () => {
  const chatId = await chatFor(StoreId.newSessionId());

  const listed = await host().internal.schedules.listChats();

  expect(listed.map(({ id }) => id)).toContain(chatId);
});

it("starts the scheduler, which the window's Run Now starts a run with", async () => {
  const places = workspacePlaces();
  const chatId = await chatFor(StoreId.newSessionId());
  (
    await setChatSchedule(chatId, {
      name: "Morning news",
      paused: false,
      rule: {
        recurrenceRules: [{ count: 1, frequency: "daily", interval: 1 }],
        start: "2099-01-01T08:00:00",
        timeZone: "America/New_York",
      },
      runsOn: places.deviceId,
    })
  )._unsafeUnwrap();
  expect(scheduledRunsWaiting()).toBe("not read");
  await host().internal.schedules.start({
    closedOn: [],
    cutOff: [],
    deviceId: places.deviceId,
  });
  expect(scheduledRunsWaiting()).toEqual([]);
  const started = host().workspace.chats.runScheduleNow({
    id: chatId,
  });

  await expect.poll(() => runsUnderWay()).toEqual([{ chatId }]);
  expect(await started).toEqual({ started: true });
  expect(enqueueWake).toHaveBeenCalledWith(
    expect.objectContaining({
      chatId,
      part: {
        data: expect.objectContaining({ by: "person", name: "Morning news" }),
        type: "data-scheduledRun",
      },
    }),
  );
});

it.each([
  {
    // The scheduler nudges it on, or tells of it once no nudge is left.
    news: { stoppedShort: true },
    reply: { error: { kind: "unknown", message: "Overloaded" } as const },
    what: "a run whose reply broke off",
  },
  {
    news: {},
    reply: {
      error: { kind: "unknown", message: "No model", noModel: true } as const,
      synthetic: true,
    },
    what: "a run whose turn could not start",
  },
])("tells main of $what", async ({ news, reply }) => {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const run = StoreId.newMessageId();
  const metadata = { createdAt: new Date(), sessionId };
  const messages: SessionMessage.WithParts[] = [
    {
      id: run,
      metadata,
      parts: [
        {
          data: {
            by: "schedule",
            due: Date.now(),
            name: "Morning news",
            timeZone: "America/New_York",
          },
          metadata: { ...metadata, id: StoreId.newPartId(), messageId: run },
          type: "data-scheduledRun",
        },
      ],
      role: "user",
    },
    {
      id: StoreId.newMessageId(),
      metadata: {
        ...metadata,
        ...reply,
        finishedAt: new Date(),
        finishReason: "error",
        modelId: "test-model",
        providerId: "test-provider",
      },
      parts: [],
      role: "assistant",
    },
  ];
  for (const message of messages) {
    (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  }

  expect(await host().internal.schedules.runNews({ chatId })).toEqual(news);
});

it("tells main whether anything is scheduled, here and on any computer, paused included, as schedules come and go", async () => {
  await loadModelPicks(workspacePlaces());
  const { deviceId } = workspacePlaces();
  for (const chat of await listChats(workspace)) {
    if (chat.schedule) {
      (await setChatSchedule(chat.id, null))._unsafeUnwrap();
    }
  }
  const daily = {
    name: "Morning news",
    paused: false,
    rule: {
      recurrenceRules: [{ frequency: "daily" as const }],
      start: "2099-01-01T08:00:00",
      timeZone: "America/New_York",
    },
    runsOn: deviceId,
  };
  // A one-off whose run has passed, which has nothing left to run.
  const ended = {
    ...daily,
    rule: {
      recurrenceRules: [{ count: 1, frequency: "daily" as const, interval: 1 }],
      start: "2020-01-01T08:00:00",
      timeZone: "America/New_York",
    },
  };
  const follow = async (signal: AbortSignal) =>
    await host().internal.events.agent(undefined, { signal });
  /** Whether anything is scheduled on any computer, or `on` this one, once main is told a word it was not. */
  const nextAny = async (
    words: Awaited<ReturnType<typeof follow>>,
    was: boolean | "not read" = "not read",
    on: "any" | "here" = "any",
  ) => {
    for (;;) {
      const { value: word } = await words.next();
      const any = word?.type === "facts" ? word.facts.schedules[on] : was;
      if (any !== was) {
        return any;
      }
    }
  };
  (
    await setChatSchedule(await chatFor(StoreId.newSessionId()), ended)
  )._unsafeUnwrap();
  const stop = new AbortController();
  try {
    const live = await follow(stop.signal);
    expect(await nextAny(live)).toBe(false);

    const chatId = await chatFor(StoreId.newSessionId());
    (await setChatSchedule(chatId, daily))._unsafeUnwrap();
    expect(await nextAny(live, false)).toBe(true);

    // One another computer runs is scheduled, though not here.
    (
      await setChatSchedule(chatId, { ...daily, runsOn: DEVICE_B })
    )._unsafeUnwrap();
    expect(await nextAny(live, true, "here")).toBe(false);
    const elsewhere = new AbortController();
    try {
      expect(await nextAny(await follow(elsewhere.signal))).toBe(true);
    } finally {
      elsewhere.abort();
    }

    // Paused with runs left, it is still scheduled.
    (await setChatSchedule(chatId, { ...daily, paused: true }))._unsafeUnwrap();
    const again = new AbortController();
    try {
      const pausedOnly = await follow(again.signal);
      expect(await nextAny(pausedOnly, "not read", "here")).toBe(true);
    } finally {
      again.abort();
    }

    await archiveChat(chatId);
    expect(await nextAny(live, true)).toBe(false);
  } finally {
    stop.abort();
  }
});

/** What waits on the person of a chat, as a window reads it. */
async function unfinishedOf(id: string) {
  const stop = new AbortController();
  try {
    const live = await host().workspace.chats.live.unfinishedRuns(undefined, {
      signal: stop.signal,
    });
    const read = await live.next();
    return read.done === true
      ? undefined
      : read.value.find(({ chatId }) => chatId === id);
  } finally {
    stop.abort();
  }
}

it("offers the runs another computer missed since the chat was scheduled, until they are skipped", async () => {
  const { deviceId } = workspacePlaces();
  await host().internal.schedules.start({
    closedOn: [],
    cutOff: [],
    deviceId,
  });
  const hourly = {
    name: "Flour prices",
    paused: false,
    rule: {
      recurrenceRules: [{ frequency: "hourly" as const }],
      start: "2026-01-01T00:00:00",
      timeZone: "America/New_York",
    },
    runsOn: DEVICE_B,
  };
  const scheduled = async (schedule: typeof hourly) => {
    const id = await chatFor(StoreId.newSessionId());
    (await setChatSchedule(id, schedule))._unsafeUnwrap();
    return id;
  };
  const elsewhere = await scheduled(hourly);
  const paused = await scheduled({ ...hourly, paused: true });
  // Four hours on, and past the minute after the scheduler started.
  const now = Date.now() + 4 * 60 * 60_000;
  const mono = performance.now() + 120_000;
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(performance, "now").mockReturnValue(mono);
  try {
    // The clock's own jump reads as a sleep, which holds the count a minute.
    await unfinishedOf(elsewhere);
    vi.mocked(performance.now).mockReturnValue(mono + 120_000);
    await expect
      .poll(async () => (await unfinishedOf(elsewhere))?.missed)
      .toBeGreaterThanOrEqual(3);
    expect(await unfinishedOf(paused)).toBeUndefined();
    await host().workspace.chats.skipUnfinished({ ids: [elsewhere] });
    expect(await unfinishedOf(elsewhere)).toBeUndefined();
  } finally {
    vi.restoreAllMocks();
  }
});

it("names another computer that has this one's own name as another computer", async () => {
  const { devicesDir } = localRecordsLayout(
    workspacePlaces().workspaceMachineDir,
  );
  const names = [
    [thisDevice(), "Nora’s MacBook"],
    [DEVICE_B, "Nora’s MacBook"],
    [DEVICE_C, "Studio Mac"],
  ] as const;
  for (const [device, name] of names) {
    await fs.mkdir(path.join(devicesDir, device), { recursive: true });
    await fs.writeFile(
      path.join(devicesDir, device, DEVICE_FILE_NAME),
      JSON.stringify({
        device,
        format: 1,
        name,
        platform: "darwin",
        seenAt: new Date().toISOString(),
      }),
    );
  }
  const named = await Promise.all(
    names.map(([device]) => host().workspace.chats.computer({ device })),
  );
  expect(named).toEqual([
    { here: true, name: "Nora’s MacBook" },
    { here: false, name: "another computer" },
    { here: false, name: "Studio Mac" },
  ]);
});
