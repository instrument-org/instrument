import { rpcClient } from "@/client/rpc/client";
import {
  hashKey,
  type QueryClient,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

/**
 * Keeps what lists the person's permissions current while it is on screen:
 * a folder allowed for every chat on a chat's card, or a rule set in another
 * window. The subscription's opening revision is acted on too, as in
 * `useRefreshSkillsOnChange`, which re-reads after a reconnect.
 */
export function useRefreshPermissionsOnChange() {
  const queryClient = useQueryClient();
  // Each event read as its own object, not by its revision, which opens at 0
  // on every subscription, the one before's included.
  const { data } = useQuery(
    rpcClient.workspace.permissions.events.changed.experimental_liveOptions({
      structuralSharing: false,
    }),
  );

  useEffect(() => {
    if (data === undefined) {
      return;
    }
    void refreshPermissions(queryClient);
  }, [data, queryClient]);
}

/**
 * Reads every permissions read again, and returns once they are read, but
 * for `events.changed` itself, as `refreshSkills` does: its refetch lasts as
 * long as its stream.
 */
export function refreshPermissions(queryClient: QueryClient) {
  const changes = hashKey(
    rpcClient.workspace.permissions.events.changed.experimental_liveKey(),
  );
  return queryClient.invalidateQueries({
    predicate: (query) => query.queryHash !== changes,
    queryKey: rpcClient.workspace.permissions.key(),
  });
}
