import { featuresAtom } from "@/client/atoms/features";
import { appendToPromptAtom } from "@/client/atoms/prompt-value";
import { useAtomValue, useSetAtom } from "jotai";

import { type Chat } from "./chats";

/**
 * Schedule… for a chat's menus, where scheduled chats are on: what the
 * item is called, and its press, which starts the sentence to the agent in
 * the chat's box ("Schedule this chat:", or "Change the schedule:" for a
 * chat that has one), since there is no form. None where they are off.
 */
export function useScheduleInBox():
  | undefined
  | ((chat: Chat) => { label: string; run: () => void }) {
  const isOn = useAtomValue(featuresAtom).scheduled_chats;
  const putInBox = useSetAtom(appendToPromptAtom);
  if (!isOn) {
    return undefined;
  }
  return (chat) => ({
    label: chat.schedule ? "Change Schedule…" : "Schedule…",
    run: () => {
      putInBox({
        key: { chatId: chat.id, scope: "chat" },
        update: chat.schedule ? "Change the schedule:" : "Schedule this chat:",
      });
    },
  });
}
