import { rpcClient } from "@/client/rpc/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  refreshProjects,
  useRefreshProjectsOnChange,
} from "./use-refresh-projects-on-change";

const host = vi.hoisted(() => ({ listReads: 0 }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) => {
        if (route === "workspace.projects.list") {
          host.listReads += 1;
          return [];
        }
        return route === "workspace.projects.events.changed"
          ? { revision: 0 }
          : undefined;
      },
    },
  ),
}));

describe("refreshProjects", () => {
  it("reads the projects again but leaves the change stream running", async () => {
    const queryClient = new QueryClient();
    const list = rpcClient.workspace.projects.list.queryKey({ input: {} });
    const changes =
      rpcClient.workspace.projects.events.changed.experimental_liveKey();
    queryClient.setQueryData(list, []);
    queryClient.setQueryData(changes, { revision: 1 });

    await refreshProjects(queryClient);

    expect(queryClient.getQueryState(list)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(changes)?.isInvalidated).toBe(false);
  });
});

it("reads the projects again when the change stream opens again at the revision it was at", async () => {
  const client = new QueryClient();
  renderHook(
    () => {
      useRefreshProjectsOnChange();
      useQuery(rpcClient.workspace.projects.list.queryOptions({ input: {} }));
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const changes =
    rpcClient.workspace.projects.events.changed.experimental_liveKey();
  // Read on mount and again for the stream's opening revision.
  await waitFor(() => {
    expect(host.listReads).toBe(2);
    expect(client.isFetching()).toBe(0);
  });
  const reads = host.listReads;

  // The stream called again on the host's next run opens at revision 0.
  await act(() => client.refetchQueries({ queryKey: changes }));

  await waitFor(() => {
    expect(host.listReads).toBeGreaterThan(reads);
  });
});
