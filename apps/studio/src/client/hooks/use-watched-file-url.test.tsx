import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const watch = vi.hoisted(() => ({ modifiedAt: 1_798_754_274_851.5 }));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) =>
        route === "files.live.info"
          ? { modifiedAt: watch.modifiedAt }
          : undefined,
    },
  ),
}));
vi.mock("@/client/lib/computer-file-url", () => ({
  getComputerFileAddress: (hostPath: string) => hostPath,
  getComputerFileUrl: ({ version }: { version: number }) => String(version),
}));

import { useWatchedFileUrl } from "./use-watched-file-url";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("keeps a file's version as iCloud sets its time again on download, and takes a write's", async () => {
  const client = new QueryClient();
  const { result } = renderHook(() => useWatchedFileUrl("/plan.pdf"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const tick = () => act(() => vi.advanceTimersByTimeAsync(0));
  const look = async (movedBy: number) => {
    watch.modifiedAt += movedBy;
    client.setQueriesData({}, { modifiedAt: watch.modifiedAt });
    await tick();
  };
  await tick();
  const written = String(watch.modifiedAt);
  expect(result.current).toBe(written);

  await look(0.000_25);
  expect(String(watch.modifiedAt)).not.toBe(written);
  expect(result.current).toBe(written);
  await look(20);
  expect(result.current).toBe(String(watch.modifiedAt));
});
