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

vi.mock(import("@/client/rpc/client"), () => ({
  rpcClient: {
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
  } as never,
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

it("says chats are downloading 5 seconds after they begin, while their count goes down, then that they are here", () => {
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
    "Downloading 52 chats…",
    expect.anything(),
  );

  arriving(0);
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "Chats downloaded",
    expect.anything(),
  );
});
