import { ChatAskIcon } from "@/client/components/icons/chat-ask-icon";
import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type WindowTab } from "@/client/atoms/window";
import { type ChatId, WAIT_CARD_WORDS } from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";

import { usePageWait } from "./page-wait";
import { agentIdOf } from "./tab-history";

/**
 * The banner over a page a chat waits on the person in (`instrument window
 * wait`): what the agent asks them to do there, with Skip and Done, which
 * answer the ask as the chat's card does. It stays for as long as the ask is
 * open, with nothing to close it by, since it is how the page says it is the
 * one to finish on. Only the computer the ask belongs to answers it; another
 * shows none, as the page itself is that computer's.
 */
export function PageWaitBanner({
  askingChat,
  tab,
}: {
  /** The chat that may be waiting on the person in the page: the one that opened it, else the chat up in its group. */
  askingChat: ChatId | undefined;
  tab: WindowTab;
}) {
  const ask = usePageWait(askingChat, agentIdOf(tab));
  const answer = useMutation(
    rpcClient.workspace.permissions.answer.mutationOptions({
      onError: (error) => {
        toast.error("Couldn't send your answer", { cause: error });
      },
    }),
  );
  if (askingChat === undefined || ask === undefined || !ask.answerable) {
    return null;
  }
  const title = ask.askers[0]?.title || "Instrument is waiting for you";
  const reply = (decision: "allowed" | "declined") => {
    answer.mutate({ askId: ask.id, decision, id: askingChat });
  };
  return (
    <div
      className="flex h-12 shrink-0 items-center gap-2.5 border-b border-border bg-card px-3 text-sm"
      data-page-wait-banner={ask.target}
    >
      <ChatAskIcon className="size-4 shrink-0 text-warning-500" />
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <Button
        disabled={answer.isPending}
        onClick={() => {
          reply("declined");
        }}
        size="sm"
        variant="ghost"
      >
        {WAIT_CARD_WORDS.skip}
      </Button>
      <Button
        className="min-w-18"
        disabled={answer.isPending}
        onClick={() => {
          reply("allowed");
        }}
        size="sm"
        variant="brand"
      >
        {WAIT_CARD_WORDS.done}
      </Button>
    </div>
  );
}
