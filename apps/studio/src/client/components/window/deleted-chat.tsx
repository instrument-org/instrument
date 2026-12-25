import { Button } from "@/client/components/ui/button";
import { type ChatId, type StoreId } from "@instrument-org/workspace/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { useEffect } from "react";

import { ChildTranscript } from "./child-tasks";
import { putChatBack } from "./delete-chat";
import { deletedChatTitlesAtom } from "./use-chat-chrome";

/**
 * A deleted chat in its tab: the transcript, to read, with Put Back where the
 * composer was. A reply left in the chat's composer is kept, and stands in it
 * again once the chat is back.
 */
export function DeletedChat({
  chatId,
  sessionId,
  title,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
  title: string;
}) {
  return (
    <ChildTranscript
      chat={chatId}
      foot={<DeletedFoot chatId={chatId} title={title} />}
      isWorking={false}
      sessionId={sessionId}
    />
  );
}

/**
 * Stands under a deleted chat's transcript and under each of its tasks',
 * as `ArchivedFoot` does under an archived chat's, and names the chat for
 * the tabs on it.
 */
export function DeletedFoot({
  chatId,
  title,
}: {
  chatId: ChatId;
  /** The chat's title. */
  title: string;
}) {
  const queryClient = useQueryClient();
  // The chat list, which names every other tab's chat, does not have it.
  const setTitles = useSetAtom(deletedChatTitlesAtom);
  useEffect(() => {
    setTitles((titles) => new Map(titles).set(chatId, title));
  }, [chatId, setTitles, title]);
  const putBack = useMutation({
    mutationFn: () => putChatBack(queryClient, { id: chatId, title }),
  });
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-card py-2.5 pr-2.5 pl-4 text-sm text-muted-foreground">
      This chat is deleted.
      <Button
        disabled={putBack.isPending}
        onClick={() => {
          putBack.mutate();
        }}
        size="sm"
      >
        Put Back
      </Button>
    </div>
  );
}
