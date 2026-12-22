import { Temporal } from "temporal-polyfill";
import { beforeEach, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { StoreId } from "../../../schemas/store-id";
import { chatFor } from "../../../test/helpers/chat-record";
import { setWorkspaceActorRef } from "../../workspace-actor-ref";
import { setChatSchedule } from "../../chat-settings";
import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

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
  setWorkspaceActorRef({
    getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
  } as never);
});

function schedules(workspaceRef?: unknown) {
  const context: WorkspaceRPCContext = {
    workspaceConfig: getWorkspaceConfig(),
    // A stand-in for the workspace's actor with only what the procedure
    // reads, where the test reads one at all.
    workspaceRef: workspaceRef as WorkspaceRPCContext["workspaceRef"],
  };
  return hostClientInProcess(context).internal.schedules;
}

it("lists the chats for main's scheduler with what crosses a port", async () => {
  const chatId = await chatFor(StoreId.newSessionId());

  const listed = await schedules().listChats();

  expect(listed.map(({ id }) => id)).toContain(chatId);
});

it("starts the scheduler, whose runs main hears of from before the start", async () => {
  const was = getWorkspaceConfig();
  setWorkspaceConfig({ ...was, mayScheduleChats: () => true });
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
      runsOn: was.deviceId,
    })
  )._unsafeUnwrap();
  // A stand-in for the workspace's actor with only what the scheduler reads.
  const actor = {
    getSnapshot: () => ({
      context: { chatsBeingTrashed: [], sessionRefsByChatId: new Map() },
    }),
    send: vi.fn(),
  };
  const stop = new AbortController();
  try {
    const runs = await schedules(actor).runs(undefined, {
      signal: stop.signal,
    });
    expect((await runs.next()).value).toEqual({
      chatIds: [],
      type: "underWay",
    });

    await schedules(actor).start({ cutOff: [], deviceId: was.deviceId });
    const started = schedules(actor).runNow({ chatId });

    expect((await runs.next()).value).toEqual({
      chatIds: [chatId],
      type: "underWay",
    });
    expect(await started).toBe(true);
    expect(enqueueWake).toHaveBeenCalledWith(
      expect.objectContaining({
        chatId,
        part: {
          data: expect.objectContaining({ by: "person", name: "Morning news" }),
          type: "data-scheduledRun",
        },
      }),
    );
  } finally {
    stop.abort();
    setWorkspaceConfig(was);
  }
});
