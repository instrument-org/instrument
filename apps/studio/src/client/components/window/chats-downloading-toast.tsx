import { openSettings } from "@/client/atoms/settings-modal";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";
import ms from "ms";
import { useEffect, useEffectEvent, useRef } from "react";

/** How long chats are on their way before the toast says so: one arriving in a moment says nothing. */
const SHOWN_AFTER_MS = ms("5 seconds");
const TOAST_ID = "chats-downloading";

/**
 * A toast in the corner while chats in the workspace folder are still on
 * their way to this computer, on a first launch above all, with how many
 * and a way to Settings › Storage, then that they are here.
 */
export function ChatsDownloadingToast() {
  const { data: sync } = useQuery(
    rpcClient.workspace.storage.live.recordsSync.experimental_liveOptions(),
  );
  const arriving = sync?.arriving.length ?? 0;
  const shown = useRef(false);
  const anyArriving = arriving > 0;

  const show = useEffectEvent(() => {
    shown.current = true;
    toast.loading(`Downloading ${arriving} chat${arriving === 1 ? "" : "s"}…`, {
      action: {
        label: "Details",
        onClick: () => {
          openSettings({ tab: "Storage" });
        },
      },
      duration: Number.POSITIVE_INFINITY,
      id: TOAST_ID,
    });
  });

  // Counted from when chats began arriving, however the count moves since.
  useEffect(() => {
    if (!anyArriving) {
      if (shown.current) {
        shown.current = false;
        toast.success("Chats downloaded", { action: undefined, id: TOAST_ID });
      }
      return undefined;
    }
    if (shown.current) {
      return undefined;
    }
    const timer = setTimeout(show, SHOWN_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [anyArriving]);

  useEffect(() => {
    if (shown.current && arriving > 0) {
      show();
    }
  }, [arriving]);

  return null;
}
