import {
  OPEN_NOTIFICATION_SETTINGS,
  useNotificationPermission,
} from "@/client/hooks/use-notification-permission";
import { chatBoxesAtom, otherRepliesOf } from "@/client/drafts/chat-box";
import { draftsAtom } from "@/client/drafts/store";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  type TranscriptMessage,
  type TurnsCache,
  turnsOf,
} from "@instrument-org/workspace/client";
import { BellSimpleIcon } from "@phosphor-icons/react/BellSimple";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";

import { ChatBox, ChatBoxHead } from "./chat-box";
import { ComposerDock } from "./composer-dock";
import { useAsks } from "./permission-asks";
import { Button } from "./ui/button";
import { useIsUnsentAsk } from "./unsent-ask-note";
import { useProjectOffer } from "./window/project-offer";

/** How long a turn runs before the chat offers to say when it is done. */
const OFFER_AFTER_MS = 60_000;

/**
 * The least time a turn is on before the offer: a send can start the agent a
 * moment before its message is here, while the turn before it, however long
 * ago, still reads as the one running.
 */
const SETTLE_MS = 1000;

/**
 * A row over a chat's box offering to turn on notifications, a minute into a
 * turn, while macOS is known to have them off. It goes as the turn ends, once
 * macOS allows them, or for good on Not now or a no to macOS's prompt, and
 * gives way to anything else over the box. Not made to a person who chose never to be notified in
 * Settings. Allowed with banners off is allowed: notifications still arrive
 * in Notification Center, as the person set them.
 */
export function NotificationsOffer({
  chatId,
  isAgentRunning,
  isQuestionUp,
  messages,
  replyId,
}: {
  chatId: ChatId;
  isAgentRunning: boolean;
  /** A question's card is over the box. */
  isQuestionUp: boolean;
  messages: readonly TranscriptMessage[];
  /** The reply the box is writing into. */
  replyId: string | undefined;
}) {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const mode = preferences?.agentCompletionNotifications;
  const { dismiss, dismissals } = useDismissals();
  const isOpenToOffer =
    isAgentRunning &&
    mode !== undefined &&
    mode !== "never" &&
    dismissals !== undefined &&
    dismissals[dismissalKey.notificationsOffer] === undefined;
  const turnDown = () => {
    dismiss(dismissalKey.notificationsOffer);
  };
  const { isRequesting, openSettings, request, status } =
    useNotificationPermission({
      enabled: isOpenToOffer,
      onRefused: turnDown,
    });
  const off =
    isOpenToOffer && (status === "not-asked" || status === "denied")
      ? status
      : undefined;

  const [turns] = useState<TurnsCache>(() => new Map());
  const startedAt =
    off === undefined
      ? undefined
      : turnsOf(messages, { isRunning: true }, turns)
          .find((turn) => turn.phase === "working")
          ?.startedAt.getTime();
  const isLong = useIsLong(startedAt);

  const hasAsk = (useAsks(chatId)?.length ?? 0) > 0;
  const hasProjectOffer = useProjectOffer(chatId).project !== undefined;
  const drafts = useAtomValue(draftsAtom);
  const boxes = useAtomValue(chatBoxesAtom);
  const hasRepliesWaiting = otherRepliesOf(drafts, boxes, chatId).length > 0;
  const isUnsentAsk = useIsUnsentAsk(replyId);
  const isOutranked =
    isQuestionUp ||
    hasAsk ||
    hasProjectOffer ||
    hasRepliesWaiting ||
    isUnsentAsk;

  return (
    <ComposerDock
      first={
        off !== undefined && isLong && !isOutranked ? { id: off } : undefined
      }
    >
      {({ id }) => (
        <div className="pb-2">
          <ChatBox isWide role="status">
            <ChatBoxHead
              className="items-center"
              end={
                <>
                  <Button
                    onClick={turnDown}
                    size="compact"
                    variant="ghost-muted"
                  >
                    Not now
                  </Button>
                  <Button
                    data-card-home
                    disabled={isRequesting}
                    onClick={id === "not-asked" ? request : openSettings}
                    size="compact"
                    variant="secondary"
                  >
                    {id === "not-asked" ? "Allow" : OPEN_NOTIFICATION_SETTINGS}
                  </Button>
                </>
              }
              icon={<BellSimpleIcon />}
              title="Get a notification when this is done?"
            />
          </ChatBox>
        </div>
      )}
    </ComposerDock>
  );
}

/** Whether a turn begun at `startedAt` (in ms) has run long enough for the offer. */
function useIsLong(startedAt: number | undefined): boolean {
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    if (startedAt === undefined) {
      return;
    }
    const timer = setTimeout(
      () => {
        setIsLong(true);
      },
      Math.max(startedAt + OFFER_AFTER_MS - Date.now(), SETTLE_MS),
    );
    return () => {
      clearTimeout(timer);
      setIsLong(false);
    };
  }, [startedAt]);
  return isLong;
}
