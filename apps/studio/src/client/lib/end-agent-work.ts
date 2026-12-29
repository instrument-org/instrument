import { rpcClient } from "@/client/rpc/client";
import type { ChildTask } from "@instrument-org/workspace/client";
import type { QueryClient } from "@tanstack/react-query";

/**
 * Takes out of `queryClient` what the workspace last said its agents were
 * doing, once no run of its host process follows: nothing it had is at work,
 * and no later word says so. The pages an agent was using and those a chat
 * waited on the person in are neither (their glows, chips and tab marks go),
 * closing a tab stops nothing, and each task that was running or waiting is
 * cut off, as the next launch reads it. The chat list does the same for its
 * own rows (`noRunFollows`).
 */
export function endAgentWork(queryClient: QueryClient): void {
  const { browser, chats } = rpcClient.workspace;
  queryClient.setQueriesData(
    { queryKey: browser.live.agentActivity.key() },
    {},
  );
  queryClient.setQueriesData({ queryKey: browser.live.inUse.key() }, []);
  queryClient.setQueriesData({ queryKey: chats.live.asks.key() }, []);
  queryClient.setQueriesData<ChildTask[]>(
    { queryKey: chats.live.tasks.key() },
    (tasks) =>
      tasks?.map((task) =>
        task.working || task.stoppable
          ? {
              ...task,
              status: { ...task.status, kind: "failed" },
              stoppable: false,
              stoppedBy: "app",
              working: false,
            }
          : task,
      ),
  );
}
