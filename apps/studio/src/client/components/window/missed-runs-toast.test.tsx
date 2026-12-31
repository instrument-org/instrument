import { pageRequestAtom } from "@/client/atoms/page-requests";
import { getDefaultStore } from "jotai";
import { toastList } from "@/client/lib/toast-list";
import {
  QueryClient,
  QueryClientProvider,
  queryOptions,
} from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { MissedRunsToast } from "./missed-runs-toast";

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date(2026, 11, 7, 10).getTime();
const FLOUR = "2026-12-01-flour-prices";
const ORDERS = "2026-12-01-weekend-orders";

const state = vi.hoisted(() => ({
  called: [] as [string, unknown][],
  chats: [] as unknown[],
  missed: [] as unknown[],
  offer: { after: 0 } as null | { after: number },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        state.called.push([route, input]);
        return null;
      },
      query: (route) =>
        route === "missedRuns.live.offer"
          ? state.offer
          : route === "workspace.chats.live.unfinishedRuns"
            ? state.missed
            : undefined,
    },
  ),
}));
vi.mock("@/client/components/setup/use-setup-state", () => ({
  useIsSetupUp: () => false,
}));
vi.mock("./chat-list-query", () => ({
  chatListOptions: () =>
    queryOptions({ queryFn: () => state.chats, queryKey: ["chats"] }),
}));

const missed = (
  chatId: string,
  last = NOW - 2 * HOUR_MS,
  reason = "appClosed",
) => ({ chatId, first: last, last, reason });

/** Presses the message's button. */
async function press(
  toast: Awaited<ReturnType<typeof show>>[number] | undefined,
) {
  const { action } = toast ?? {};
  await act(async () => {
    if (action && typeof action === "object" && "onClick" in action) {
      // `as`: the press's event, which this action does not read.
      action.onClick({} as never);
    }
    await vi.advanceTimersByTimeAsync(10);
  });
}

async function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MissedRunsToast />
    </QueryClientProvider>,
  );
  await act(() => vi.advanceTimersByTimeAsync(10));
  return toastList.getToasts().filter((toast) => toast.leaving === undefined);
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  state.called = [];
  state.chats = [
    { archived: false, id: FLOUR, title: "Flour prices" },
    { archived: false, id: ORDERS, title: "Weekend orders" },
  ];
  state.offer = { after: 0 };
});

afterEach(async () => {
  cleanup();
  toastList.remove("missed-runs");
  await vi.runAllTimersAsync();
  vi.useRealTimers();
});

it("names the one chat that missed its run, stays up, and runs it", async () => {
  state.missed = [missed(FLOUR)];
  const [toast] = await show();
  expect(toast).toMatchObject({
    action: { label: "Run Now" },
    description: "Instrument was closed at 8:00 AM.",
    duration: Number.POSITIVE_INFINITY,
    title: "Flour prices didn’t run",
  });
  await press(toast);
  expect(state.called).toEqual([
    ["missedRuns.answer", { answer: "run" }],
    ["workspace.chats.runMissed", { ids: [FLOUR] }],
  ]);
});

it("counts several in one message, whatever stopped each, and opens the page to choose", async () => {
  state.missed = [missed(FLOUR), missed(ORDERS, NOW - 2 * HOUR_MS, "refused")];
  const [toast] = await show();
  expect(toast?.title).toBe("2 scheduled chats didn’t finish");
  await press(toast);
  expect(state.called).toEqual([["missedRuns.answer", { answer: "close" }]]);
  expect(getDefaultStore().get(pageRequestAtom)).toEqual({
    href: "/scheduled",
  });
});

it.each([
  ["cutOff", 0],
  ["refused", 0],
  ["otherComputer", 0],
  ["appClosed", NOW],
])(
  "says nothing of one chat alone: %s, offered after %d",
  async (reason, after) => {
    state.offer = { after };
    state.missed = [missed(FLOUR, undefined, reason)];
    expect(await show()).toEqual([]);
  },
);

it("says so when it is closed", async () => {
  state.missed = [missed(FLOUR), missed(ORDERS, undefined, "cutOff")];
  const toasts = await show();
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toMatchObject({
    action: { label: "Review" },
    description: "Choose which ones to run now.",
    title: "2 scheduled chats didn’t finish",
  });
  await act(async () => {
    toastList.dismiss("missed-runs");
    await vi.advanceTimersByTimeAsync(10);
  });
  expect(state.called).toEqual([["missedRuns.answer", { answer: "close" }]]);
});

it("says nothing once every one was offered at an earlier launch", async () => {
  state.offer = { after: NOW - 3 * HOUR_MS };
  state.missed = [
    missed(FLOUR, NOW - 4 * HOUR_MS),
    missed(ORDERS, NOW - 5 * HOUR_MS),
  ];
  expect(await show()).toEqual([]);
});

it("leaves out chats no longer listed and ones under way", async () => {
  state.missed = [
    missed(FLOUR),
    { ...missed(ORDERS), progress: "running" },
    missed("2026-12-01-deleted"),
  ];
  const [toast] = await show();
  expect(toast?.title).toBe("Flour prices didn’t run");
});

it("shows nothing in a window that doesn't have the message", async () => {
  state.offer = null;
  state.missed = [missed(FLOUR)];
  expect(await show()).toEqual([]);
});
