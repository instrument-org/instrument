import { startMessageInPromptAtom } from "@/client/atoms/prompt-value";
import { useSetAtom } from "jotai";

import { type Chat } from "./chats";

/**
 * Schedule… for a chat's menus: what the item is called, and its press,
 * which starts the sentence to the agent in the chat's box ("Schedule this
 * chat:", or "Change the schedule:" for a chat that has one), since there is
 * no form.
 */
export function useScheduleInBox(): (chat: Chat) => {
  label: string;
  run: () => void;
} {
  const putInBox = useSetAtom(startMessageInPromptAtom);
  return (chat) => ({
    label: chat.schedule ? "Change Schedule…" : "Schedule…",
    run: () => {
      putInBox({
        key: { chatId: chat.id, scope: "chat" },
        start: chat.schedule ? "Change the schedule:" : "Schedule this chat:",
      });
    },
  });
}
