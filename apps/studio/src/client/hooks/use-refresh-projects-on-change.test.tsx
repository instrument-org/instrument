import { rpcClient } from "@/client/rpc/client";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { refreshProjects } from "./use-refresh-projects-on-change";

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
