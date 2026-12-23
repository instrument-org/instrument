import { PageFavicon } from "@/client/components/favicon";
import { Button } from "@/client/components/ui/button";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  type SessionMessageDataPart,
  TAKEOVER_WORDS,
} from "@instrument-org/workspace/client";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { useMutation } from "@tanstack/react-query";
import { use } from "react";

import { TranscriptActionsContext } from "./transcript-actions";
import { ChatLine } from "../chat-line";
import { withoutWww } from "@instrument-org/shared";

/** A page's site as the line names it. */
function siteOf(url: string): string {
  try {
    return withoutWww(new URL(url).hostname) || url;
  } catch {
    return url;
  }
}

/**
 * Take over, or a close that stopped the chat, where it happened: while it is the last thing in the chat, the
 * chat is paused on the person, with Continue to give the page back; once
 * anything follows (Continue, a message), a quiet line that they used the
 * page. Giving it back draws nothing, since the reply that follows says what
 * came of it.
 */
export function PageTakeoverNote({
  chatId,
  data,
  isNewest,
}: {
  chatId: ChatId;
  data: SessionMessageDataPart.PageTakeoverDataPart;
  /** Nothing has come after it in the chat. */
  isNewest: boolean;
}) {
  const { isRunning } = use(TranscriptActionsContext);
  const continueAfterClose = useMutation(
    rpcClient.workspace.session.continueAfterClose.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t continue the chat", { cause: error });
      },
    }),
  );
  const giveBack = useMutation(
    rpcClient.workspace.session.giveBack.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t give the page back", { cause: error });
      },
    }),
  );
  if (data.stage === "returned" || data.stage === "continued") {
    return null;
  }
  const isClosed = data.stage === "closed";
  const resuming = isClosed ? continueAfterClose : giveBack;
  const site = siteOf(data.page.url);
  if (!isNewest || isRunning) {
    return (
      <ChatLine
        icon={
          <PageFavicon
            className="size-4"
            hasTooltip={false}
            url={data.page.url}
          />
        }
      >
        {`You ${isClosed ? "closed" : "took over"} ${site}.`}
      </ChatLine>
    );
  }
  return (
    <ChatLine icon={<PauseIcon />}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span>
          {isClosed
            ? `Stopped when you closed ${site}`
            : `Paused while you use ${site}`}
        </span>
        <Button
          className="-my-0.5"
          disabled={resuming.isPending || resuming.isSuccess}
          onClick={() => {
            if (isClosed) {
              continueAfterClose.mutate({
                id: chatId,
                page: data.page,
                tab: data.tab,
              });
            } else {
              giveBack.mutate({ id: chatId, tab: data.tab });
            }
          }}
          size="xs"
          variant="secondary"
        >
          {TAKEOVER_WORDS.giveBack}
        </Button>
      </div>
    </ChatLine>
  );
}
