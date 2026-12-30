import { rpcClient } from "@/client/rpc/client";
import {
  hashKey,
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

/**
 * Keeps every surface that lists projects current when a project's folder or
 * record changes on disk: one renamed in the person's files, its instructions
 * edited there or by the agent, one retired on another device. Mount once per window: the
 * cached reads are shared, so one invalidation refreshes the inbox, the
 * chat heads and a project's details together. Like the skills' hook, the
 * subscription's opening revision is acted on too, which re-reads after a
 * reconnect.
 */
export function useRefreshProjectsOnChange() {
  const queryClient = useQueryClient();
  // Each event read as its own object, not by its revision, which opens at 0
  // on every subscription, the one before's included.
  const { data } = useQuery(
    rpcClient.workspace.projects.events.changed.experimental_liveOptions({
      structuralSharing: false,
    }),
  );

  useEffect(() => {
    if (data === undefined) {
      return;
    }
    void refreshProjects(queryClient);
  }, [data, queryClient]);
}

/**
 * Reads every project read again, but for `events.changed` itself, as
 * `refreshSkills` does: reading that again restarts its stream, and the main
 * process closes and reopens a watcher on every project's folder each time,
 * which on macOS holds its thread for up to seconds.
 */
export function refreshProjects(queryClient: QueryClient) {
  const changes = hashKey(
    rpcClient.workspace.projects.events.changed.experimental_liveKey(),
  );
  return queryClient.invalidateQueries({
    predicate: (query) => query.queryHash !== changes,
    queryKey: rpcClient.workspace.projects.key(),
  });
}
