import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { useTaskBackgroundProcesses } from "./use-task-background-processes";

const host = vi.hoisted(() => ({
  running: [] as { id: string }[],
  listReads: 0,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) => {
        if (route === "workspace.chats.backgroundProcesses.list") {
          host.listReads += 1;
          return host.running.map(({ id }) => ({
            command: "pnpm dev",
            id,
            sessionId: "s1",
            startedAt: new Date(0),
          }));
        }
        if (route === "workspace.chats.backgroundProcesses.events.changed") {
          return { revision: 0 };
        }
        return undefined;
      },
    },
  ),
}));

it("reads the list again when the change stream opens again at the revision it was at", async () => {
  host.running = [{ id: "p1" }];
  const chatId = "c1" as ChatId;
  const client = new QueryClient();
  const { result } = renderHook(() => useTaskBackgroundProcesses(chatId), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  await waitFor(() => {
    expect(result.current.map(({ id }) => id)).toEqual(["p1"]);
  });

  // The host's run ends, taking the process with it, and the stream, called
  // again on the next run's port, opens at revision 0 as it did before.
  host.running = [];
  const reads = host.listReads;
  await act(() =>
    client.refetchQueries({
      queryKey:
        rpcClient.workspace.chats.backgroundProcesses.events.changed.experimental_liveKey(
          { input: { id: chatId } },
        ),
    }),
  );

  await waitFor(() => {
    expect(result.current).toEqual([]);
  });
  expect(host.listReads).toBeGreaterThan(reads);
});
