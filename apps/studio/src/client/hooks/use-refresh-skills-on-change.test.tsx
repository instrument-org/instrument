import { rpcClient } from "@/client/rpc/client";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

import { useRefreshSkillsOnChange } from "./use-refresh-skills-on-change";

const host = vi.hoisted(() => ({ listReads: 0 }));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      query: (route) => {
        if (route === "workspace.skill.list") {
          host.listReads += 1;
          return [];
        }
        return route === "workspace.skill.events.changed"
          ? { revision: 0 }
          : undefined;
      },
    },
  ),
}));

it("reads the skills again when the change stream opens again at the revision it was at", async () => {
  const client = new QueryClient();
  renderHook(
    () => {
      useRefreshSkillsOnChange();
      useQuery(rpcClient.workspace.skill.list.queryOptions());
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  const changes =
    rpcClient.workspace.skill.events.changed.experimental_liveKey();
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
