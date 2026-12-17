import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  useBillingStatus,
  useBillingStatusUpdates,
} from "./use-billing-status";

const main = vi.hoisted(() => ({ read: vi.fn<() => Promise<unknown>>() }));

vi.mock("@/client/rpc/client", async () => {
  const live = (name: string, first: unknown) => ({
    experimental_liveOptions: () => ({
      queryFn: () => Promise.resolve(first),
      queryKey: [name],
      staleTime: Number.POSITIVE_INFINITY,
    }),
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      auth: { live: { hasToken: live("hasToken", true) } },
      billing: {
        live: { statusChanged: live("statusChanged", null) },
        status: {
          queryKey: () => ["status"],
          queryOptions: (options: object) => ({
            ...options,
            queryFn: main.read,
            queryKey: ["status"],
            retry: false,
          }),
        },
      },
      utils: {
        events: { windowFocusChanged: live("windowFocusChanged", null) },
      },
    }),
  };
});

const NONE = { account: { tier: "free" } };
const PAID = { account: { tier: "paid" } };

beforeEach(() => {
  main.read.mockReset();
});

it("shows a plan another read found, without asking the API again", async () => {
  main.read.mockResolvedValueOnce(NONE);
  // The API's limit on status reads.
  main.read.mockRejectedValue(new Error("Too many requests"));
  const client = new QueryClient();
  const { result } = renderHook(
    () => {
      useBillingStatusUpdates();
      return useBillingStatus();
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  await waitFor(() => {
    expect(result.current.data).toEqual(NONE);
    expect(client.getQueryData(["statusChanged"])).toBeNull();
  });

  act(() => {
    client.setQueryData(["statusChanged"], PAID);
  });

  await waitFor(() => {
    expect(result.current.data).toEqual(PAID);
  });
  expect(main.read).toHaveBeenCalledTimes(1);
});
