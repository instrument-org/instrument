import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { skipToken, useQueries, useQuery } from "@tanstack/react-query";

/** A chat's asks, kept current: the one subscription the chat's cards read too. */
function asksOptions(chat: ChatId | typeof skipToken) {
  return rpcClient.workspace.chats.live.asks.experimental_liveOptions({
    input: chat === skipToken ? skipToken : { id: chat },
  });
}

function useChatAsks(chat: ChatId | undefined) {
  return useQuery(asksOptions(chat ?? skipToken)).data;
}

type ChatAsk = NonNullable<ReturnType<typeof useChatAsks>>[number];

/**
 * A chat's permission ask, which a page waiting on the person in it
 * (`instrument window wait`) is one of, with `kind` "page".
 */
type PageWait = Exclude<
  ChatAsk,
  { kind: "pick" | "print" | "question" | "run" | "sign-in" }
>;

/** The page ask open on a tab, by the id agents name the tab by. */
function openPageWait(
  asks: readonly ChatAsk[] | undefined,
  tabAgentId: string,
): PageWait | undefined {
  return asks?.find(
    (ask): ask is PageWait =>
      ask.kind === "page" && ask.target === tabAgentId && ask.status === "open",
  );
}

/**
 * The ask a chat has open on a page, while it waits on the person there: what
 * the page's banner, its glow and its tab's mark all read, so they come and
 * go together. Nothing without a chat.
 */
export function usePageWait(
  chat: ChatId | undefined,
  tabAgentId: string,
): PageWait | undefined {
  return openPageWait(useChatAsks(chat), tabAgentId);
}

/**
 * Which of the pages named have a page ask open in the chat that may wait on
 * the person there, by the tab's own id: the strip's marks, read from the
 * same asks `usePageWait` reads.
 */
export function usePageWaits(
  pages: readonly { chat: ChatId; id: string; tabAgentId: string }[],
): ReadonlySet<string> {
  const chats = [...new Set(pages.map((page) => page.chat))].toSorted();
  return useQueries({
    queries: chats.map((chat) => asksOptions(chat)),
    combine: (results) => {
      const byChat = new Map(
        chats.map((chat, index) => [chat, results[index]?.data] as const),
      );
      return new Set(
        pages
          .filter(
            (page) =>
              openPageWait(byChat.get(page.chat), page.tabAgentId) !==
              undefined,
          )
          .map((page) => page.id),
      );
    },
  });
}
