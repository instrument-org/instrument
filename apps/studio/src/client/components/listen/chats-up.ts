import { type ChatId } from "@instrument-org/workspace/client";
import { atom, useSetAtom } from "jotai";
import { useEffect } from "react";

/** The chats this window has on screen, one for each place that shows one. */
export const chatsUpAtom = atom<readonly ChatId[]>([]);

/** Counts a chat as on screen for as long as it is. */
export function useCountChatUp({
  chatId,
  isUp,
}: {
  chatId: ChatId;
  isUp: boolean;
}) {
  const setChatsUp = useSetAtom(chatsUpAtom);
  useEffect(() => {
    if (!isUp) {
      return;
    }
    setChatsUp((up) => [...up, chatId]);
    return () => {
      setChatsUp((up) => up.toSpliced(up.indexOf(chatId), 1));
    };
  }, [chatId, isUp, setChatsUp]);
}
