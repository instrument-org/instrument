import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useEffect } from "react";

import { READ_DWELL_MS } from "./read-on-view";
import { tabCarryViewAtom } from "./tab-carry-view";

/**
 * Tells main which chats this window has on screen, once one has been up
 * for the read dwell, and again when it goes down or the window hides. Main
 * takes a chat's notifications away once its window has the keyboard.
 */
export function useChatOnScreen({
  chatId,
  isUp: isTabUp,
}: {
  chatId: ChatId;
  isUp: boolean;
}) {
  const { mutate: report } = useMutation(
    rpcClient.window.chatOnScreen.mutationOptions(),
  );
  const isBeneath = useAtomValue(tabCarryViewAtom).kind === "beneath";
  const isUp = isTabUp && !isBeneath;
  useEffect(() => {
    if (!isUp) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isReported = false;
    const goDown = () => {
      clearTimeout(timer);
      timer = undefined;
      if (isReported) {
        isReported = false;
        report({ chat: chatId, up: false });
      }
    };
    const look = () => {
      goDown();
      if (document.visibilityState !== "visible") {
        return;
      }
      timer = setTimeout(() => {
        isReported = true;
        report({ chat: chatId, up: true });
      }, READ_DWELL_MS);
    };
    look();
    document.addEventListener("visibilitychange", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      goDown();
    };
  }, [chatId, isUp, report]);
}
