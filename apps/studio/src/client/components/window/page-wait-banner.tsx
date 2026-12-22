import { ChatAskIcon } from "@/client/components/icons/chat-ask-icon";
import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type WindowTab } from "@/shared/window/window-tab";
import { type ChatId, WAIT_CARD_WORDS } from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode } from "react";

import { usePageWait } from "./page-wait";
import { PageStrip } from "./page-strip";

/**
 * The banner over a page a chat waits on the person in (`instrument window
 * wait`): what the agent asks them to do there, with Done and Skip, which
 * answer the ask as the chat's card does. It stays for as long as the ask is
 * open, with nothing to close it by, since it is how the page says it is the
 * one to finish on. Only the computer the ask belongs to answers it; another
 * shows none, as the page itself is that computer's.
 */
export function PageWaitBanner({
  askingChat,
  children,
  tab,
}: {
  /** The chat that may be waiting on the person in the page: the one that opened it, else the chat up in its group. */
  askingChat: ChatId | undefined;
  /** The bars that offer something, which show only while no ask is open. */
  children?: ReactNode;
  tab: WindowTab;
}) {
  const ask = usePageWait(askingChat, tab.id);
  const answer = useMutation(
    rpcClient.workspace.permissions.answer.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t send your answer", { cause: error });
      },
    }),
  );
  if (askingChat === undefined || ask === undefined || !ask.answerable) {
    return children;
  }
  const title = ask.askers[0]?.title || "Instrument is waiting for you";
  const reply = (decision: "allowed" | "declined") => {
    answer.mutate({ askId: ask.id, decision, id: askingChat });
  };
  return (
    <PageStrip
      actions={
        <>
          <Button
            className="min-w-14"
            disabled={answer.isPending}
            onClick={() => {
              reply("allowed");
            }}
            size="xs"
            variant="brand"
          >
            {WAIT_CARD_WORDS.done}
          </Button>
          <Button
            disabled={answer.isPending}
            onClick={() => {
              reply("declined");
            }}
            size="xs"
            variant="ghost-muted"
          >
            {WAIT_CARD_WORDS.skip}
          </Button>
        </>
      }
      data-page-wait-banner={ask.target}
      icon={<ChatAskIcon className="size-4 shrink-0 text-warning-500" />}
    >
      {title}
    </PageStrip>
  );
}
