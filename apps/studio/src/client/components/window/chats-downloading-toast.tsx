import { GlyphLead } from "@/client/components/toast-leads";
import { ChatsCircleIcon } from "@phosphor-icons/react/ChatsCircle";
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
 * their way to this computer, on a first launch above all, counting them
 * as they come with a way to Settings › Storage, then how many came.
 */
export function ChatsDownloadingToast() {
  const { data: sync } = useQuery(
    rpcClient.workspace.storage.live.recordsSync.experimental_liveOptions(),
  );
  const arriving = sync?.arriving.length ?? 0;
  const total = Math.max(sync?.arrivingTotal ?? 0, arriving);
  // The total is 0 once none are arriving, so the toast that says they came reads the last one seen.
  const lastTotal = useRef(0);
  const shown = useRef(false);
  const anyArriving = arriving > 0;

  const show = useEffectEvent(() => {
    shown.current = true;
    toast.loading("Syncing chats", {
      action: {
        label: "Details",
        onClick: () => {
          openSettings({ tab: "Storage" });
        },
      },
      duration: Number.POSITIVE_INFINITY,
      id: TOAST_ID,
      lead: <GlyphLead icon={ChatsCircleIcon} />,
      line: `${total - arriving} of ${total}`,
      progress: ((total - arriving) / total) * 100,
    });
  });

  useEffect(() => {
    if (total > 0) {
      lastTotal.current = total;
    }
  }, [total]);

  // Counted from when chats began arriving, however the count moves since.
  useEffect(() => {
    if (!anyArriving) {
      if (shown.current) {
        shown.current = false;
        toast.success(
          `${lastTotal.current} chat${lastTotal.current === 1 ? "" : "s"} synced`,
          {
            action: undefined,
            id: TOAST_ID,
            line: undefined,
            progress: undefined,
          },
        );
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
  }, [arriving, total]);

  return null;
}
