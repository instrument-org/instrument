import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef } from "react";

import { readDelay } from "./read-on-view";
import { tabCarryViewAtom } from "./tab-carry-view";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";
import { chatOfTab, groupLayoutOf } from "@/shared/window/tab-model";

/**
 * The chats whose screen went away while the chat stayed up in the window:
 * its tab moved to the other side of a split, which draws it again there. The
 * user has not left one, so its next screen is not an arrival.
 */
const redrawing = new Set<ChatId>();

/** Whether a chat is the tab up on either side of the tab group on screen. */
function isChatUp(store: ReturnType<typeof useStore>, chatId: ChatId) {
  const group = store.get(groupOnScreenAtom);
  return (
    group !== undefined &&
    groupLayoutOf(store.get(windowTabsAtom), group).sides.some((side) =>
      side.tabs.some((tab) => tab.id === side.up && chatOfTab(tab) === chatId),
    )
  );
}

/**
 * Marks the chat on screen read once it has really been looked at: up in its
 * tab, in a window on screen, for as long as `readDelay` asks. Hiding the
 * window pauses the wait and showing it starts it again. A window waiting beneath
 * a tab's drag is on screen under another, and has not been looked at.
 */
export function useReadOnView({
  chat,
  chatId,
  isUp: isTabUp,
}: {
  /** The chat's unread mark as the list has it; absent until the list has the chat. */
  chat: undefined | { unread: boolean; unreadByUser: boolean };
  chatId: ChatId;
  isUp: boolean;
}) {
  const { mutate: markRead } = useMutation(
    rpcClient.workspace.chats.read.mutationOptions(),
  );
  const isUnread = chat?.unread === true;
  const isUnreadByUser = chat?.unreadByUser === true;
  const isBeneath = useAtomValue(tabCarryViewAtom).kind === "beneath";
  const isUp = isTabUp && !isBeneath;
  // How it was on the previous look, which tells arriving at the chat from
  // sitting on it. Null until the first look, which counts as an arrival.
  const wasUp = useRef<boolean | null>(null);
  const previousChatId = useRef<null | string>(null);
  const store = useStore();
  useEffect(() => {
    if (redrawing.delete(chatId)) {
      wasUp.current = true;
      previousChatId.current = chatId;
    }
    return () => {
      if (wasUp.current === true && isChatUp(store, chatId)) {
        redrawing.add(chatId);
      }
    };
  }, [chatId, store]);
  useEffect(() => {
    const delay = readDelay({
      chatId,
      isUnread,
      isUnreadByUser,
      isUp,
      previousChatId: previousChatId.current,
      wasUp: wasUp.current,
    });
    wasUp.current = isUp;
    previousChatId.current = chatId;
    if (delay === null) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      clearTimeout(timer);
      timer = undefined;
      if (document.visibilityState !== "visible") {
        return;
      }
      timer = setTimeout(() => {
        markRead({ id: chatId });
      }, delay);
    };
    wait();
    document.addEventListener("visibilitychange", wait);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wait);
    };
  }, [chatId, isUnread, isUnreadByUser, isUp, markRead]);
}
