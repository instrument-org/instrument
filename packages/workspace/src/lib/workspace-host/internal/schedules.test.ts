import { Temporal } from "temporal-polyfill";
import { beforeEach, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { setWorkspaceRef } from "../../workspace-ref";
import { archiveChat, listChats } from "../../chat/chats";
import { setChatSchedule } from "../../chat-settings";
import { runsUnderWay } from "../../schedule/runs-under-way";
import { loadModelPicks } from "../../settings/model-picks";
import { getWorkspaceConfig } from "../../workspace-config";
import { workspacePlaces } from "../../workspace-places";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { recordingWorkspace } from "../../../test/helpers/recording-workspace";
import { createMockServices } from "../../../test/helpers/mock-services";

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });

/** A run's wake, which a real one would start a turn with a model for. */
const enqueueWake = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("../../chat/wake-queue", async (actual) => ({
  ...(await actual<object>()),
  enqueueWake,
}));

beforeEach(() => {
  // A workspace with no agent at work, which is all a chat's row reads of it.
  // The cast stands in for the actor the rows never read more of.
  setWorkspaceRef(recordingWorkspace());
});

function host(workspaceRef?: unknown) {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services: createMockServices({
      workspace: workspaceRef as WorkspaceRPCContext["workspaceRef"],
    }),
    workspaceConfig: getWorkspaceConfig(),
    // A stand-in for the workspace with only what the procedure
    // reads, where the test reads one at all.
    workspaceRef: workspaceRef as WorkspaceRPCContext["workspaceRef"],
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
  // A stand-in for the workspace with only what the scheduler reads.
  const workspaceRef = recordingWorkspace();
  await host(workspaceRef).internal.schedules.start({
    cutOff: [],
    deviceId: places.deviceId,
  });
  const started = host(workspaceRef).workspace.chats.runScheduleNow({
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

it("tells main whether anything is scheduled, paused included, as schedules come and go", async () => {
  await loadModelPicks(getWorkspaceConfig());
  const { deviceId } = workspacePlaces();
  for (const chat of await listChats()) {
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
  /** Whether anything is scheduled, once main is told a word it was not. */
  const nextAny = async (
    words: Awaited<ReturnType<typeof follow>>,
    was: boolean | "not read" = "not read",
  ) => {
    for (;;) {
      const { value: word } = await words.next();
      const any = word?.type === "facts" ? word.facts.schedules.any : was;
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

    // Paused, even with no run left, it is still scheduled.
    (await setChatSchedule(chatId, { ...ended, paused: true }))._unsafeUnwrap();
    const again = new AbortController();
    try {
      const pausedOnly = await follow(again.signal);
      expect(await nextAny(pausedOnly)).toBe(true);
    } finally {
      again.abort();
    }

    await archiveChat(chatId);
    expect(await nextAny(live, true)).toBe(false);
  } finally {
    stop.abort();
  }
});
