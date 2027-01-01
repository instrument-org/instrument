import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

/** Fewer typed letters than this are said in nearly every chat. */
const FEWEST_LETTERS = 3;

/**
 * The chats among `chatIds` whose messages have the words, newest first:
 * every one, or `limit` of them. While other words are looked for it is what
 * the last ones found; undefined where nothing is looked for.
 */
export function useChatsSaidIn({
  chatIds,
  enabled,
  limit,
  words,
}: {
  chatIds: ChatId[];
  enabled: boolean;
  limit?: number;
  words: string;
}) {
  const isAsked =
    enabled &&
    chatIds.length > 0 &&
    words.replaceAll(/\s+/g, "").length >= FEWEST_LETTERS;
  const { data } = useQuery(
    rpcClient.workspace.chats.findMessages.queryOptions({
      input: isAsked
        ? { chatIds, limit, words: words.slice(0, 200) }
        : skipToken,
      placeholderData: keepPreviousData,
    }),
  );
  return isAsked ? data : undefined;
}
