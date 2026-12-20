import { type RPCOutput, rpcClient } from "@/client/rpc/client";
import {
  type BrowserTargetId,
  type ChatId,
  type StoreId,
} from "@instrument-org/workspace/client";
import { OPERATION_CONTEXT_SYMBOL } from "@orpc/tanstack-query";
import {
  experimental_streamedQuery as streamedQuery,
  queryOptions,
  useQuery,
} from "@tanstack/react-query";

type AgentActivityMessage =
  RPCOutput["workspace"]["browser"]["live"]["agentActivity"] extends AsyncIterable<
    infer Message
  >
    ? Message
    : never;

/** Every guest's agent activity, by the guest, as `browser.live.agentActivity` sends it. */
type AgentActivity = Readonly<
  Partial<Record<BrowserTargetId, { chat?: ChatId; lastAt?: number }>>
>;

const NONE: AgentActivity = {};

/** Folds one message into what came before: a `whole` one replaces it, any other changes only the guests it names. */
function applyAgentActivity(
  before: AgentActivity,
  { targets, whole }: AgentActivityMessage,
): AgentActivity {
  const next: Partial<
    Record<BrowserTargetId, { chat?: ChatId; lastAt?: number }>
  > = whole ? {} : { ...before };
  for (const { targetId, ...reading } of targets) {
    if (reading.chat === undefined && reading.lastAt === undefined) {
      delete next[targetId];
    } else {
      next[targetId] = reading;
    }
  }
  return next;
}

/**
 * Every guest's agent activity in one stream, which every reader of it in a
 * window shares: by the commands of every agent, or of one session when
 * `sessionId` is given. A stream that starts again (a mount over stale data)
 * keeps what it had until its first message replaces it.
 */
export function agentActivityOptions(sessionId?: StoreId.Session) {
  const input = sessionId === undefined ? {} : { sessionId };
  const queryKey = rpcClient.workspace.browser.live.agentActivity.key({
    input,
  });
  return queryOptions({
    queryFn: streamedQuery({
      initialValue: NONE,
      reducer: applyAgentActivity,
      refetchMode: "append",
      streamFn: ({ signal }) =>
        rpcClient.workspace.browser.live.agentActivity.call(input, {
          // Marked as oRPC's own streamed queries mark their calls.
          context: {
            [OPERATION_CONTEXT_SYMBOL]: { key: queryKey, type: "streamed" },
          },
          signal,
        }),
    }),
    queryKey,
  });
}

/**
 * Which of some guests an agent is at work with, by the chat whose agent it
 * is: one a session with a turn running sent a command in that turn. Every
 * page the turn used keeps the mark until the turn ends, since the agent
 * may go back to any of them, and a page it used only in an earlier turn
 * has none. A tab of the window's handed to a task is the task's, which its
 * chat's work includes.
 */
export function useTargetsAgentActivity(
  targetIds: readonly BrowserTargetId[],
): ReadonlyMap<BrowserTargetId, ChatId> {
  const { data } = useQuery(agentActivityOptions());
  return new Map(
    targetIds.flatMap((targetId) => {
      const chat = data?.[targetId]?.chat;
      return chat === undefined ? [] : [[targetId, chat] as const];
    }),
  );
}

/**
 * When an agent last sent one guest a command, in ms, moving with each new
 * one; nothing while none has since launch.
 */
export function useTargetAgentLastAt(
  targetId: BrowserTargetId,
): number | undefined {
  const { data } = useQuery({
    ...agentActivityOptions(),
    select: (activity) => activity[targetId]?.lastAt,
  });
  return data;
}
