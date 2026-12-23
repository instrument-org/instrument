import {
  notifyManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ChatsDownloadingToast } from "./chats-downloading-toast";

const mocks = vi.hoisted(() => ({
  toast: { loading: vi.fn(), success: vi.fn() },
}));

vi.mock(import("@/client/rpc/client"), async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      storage: {
        live: {
          recordsSync: {
            experimental_liveOptions: () => ({
              queryFn: () => new Promise(() => undefined),
              queryKey: ["recordsSync"],
            }),
          },
        },
      },
    },
  }),
}));
vi.mock(import("@/client/lib/toast"), () => ({
  // `as`: only the calls the toast makes.
  toast: mocks.toast as never,
}));

beforeEach(() => {
  vi.useFakeTimers();
  // Each change heard at once, rather than on a timer the fake clock holds.
  notifyManager.setScheduler((callback) => {
    callback();
  });
});

afterEach(() => {
  vi.useRealTimers();
});

it("counts chats syncing 5 seconds after they begin, as they come, then says how many came", () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <ChatsDownloadingToast />
    </QueryClientProvider>,
  );
  const arriving = (count: number) => {
    act(() => {
      client.setQueryData(["recordsSync"], {
        arriving: Array.from({ length: count }, (_, n) => `chat-${n}`),
        arrivingTotal: count === 0 ? 0 : 84,
      });
    });
  };

  for (const count of [84, 64, 52]) {
    arriving(count);
    act(() => {
      vi.advanceTimersByTime(2000);
    });
  }
  expect(mocks.toast.loading).toHaveBeenLastCalledWith(
    "Syncing chats",
    expect.objectContaining({ line: "32 of 84", progress: (32 / 84) * 100 }),
  );

  arriving(0);
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "84 chats synced",
    // The toast keeps what it isn't told to drop.
    expect.objectContaining({
      action: undefined,
      line: undefined,
      progress: undefined,
    }),
  );
});
