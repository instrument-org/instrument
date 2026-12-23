import { openReportDialog } from "@/client/atoms/report-dialog";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxHead,
  ChatBoxLine,
} from "@/client/components/chat-box";
import { Button } from "@/client/components/ui/button";
import { ButtonGroup } from "@/client/components/ui/button-group";
import { feedbackReport } from "@/client/lib/problem-reports";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type FeedbackTag } from "@/shared/problem-reports";
import { APP_NAME } from "@instrument-org/shared";
import {
  type ChatId,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { SmileyIcon } from "@phosphor-icons/react/Smiley";
import { SmileyMehIcon } from "@phosphor-icons/react/SmileyMeh";
import { SmileySadIcon } from "@phosphor-icons/react/SmileySad";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation } from "@tanstack/react-query";

import { SentLine } from "./tool-offer-feedback";

const ANSWERS: readonly {
  Icon: typeof SmileyIcon;
  label: string;
  tag: FeedbackTag;
}[] = [
  { Icon: SmileyIcon, label: "Good", tag: "good" },
  { Icon: SmileyMehIcon, label: "Fine", tag: "okay" },
  { Icon: SmileySadIcon, label: "Bad", tag: "bad" },
];

/**
 * The card asking how the chat went, in the transcript under the footer of the
 * turn it came after. It stays there until the person closes it or sends. An
 * answer opens the feedback dialog with its tag picked, and canceling the
 * dialog leaves the card waiting.
 */
export function RatingCard({
  chatId,
  part,
}: {
  chatId: ChatId;
  part: Extract<SessionMessagePart.DataPart, { type: "data-ratingCard" }>;
}) {
  const settle = useMutation(
    rpcClient.workspace.chats.settleRatingCard.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t update the card", { cause: error });
      },
    }),
  );
  const settleAs = (outcome: "dismissed" | "sent") => {
    settle.mutate({
      id: chatId,
      messageId: part.metadata.messageId,
      outcome,
      partId: part.metadata.id,
      sessionId: part.metadata.sessionId,
    });
  };
  const sent = part.data.outcome === "sent";

  return (
    <ChatBox>
      <ChatBoxHead
        {...(!sent && {
          end: (
            <Button
              aria-label="Close"
              className="-my-0.5 -mr-1.5 size-6"
              disabled={settle.isPending}
              onClick={() => {
                settleAs("dismissed");
              }}
              size="icon"
              variant="ghost-muted"
            >
              <XIcon className="size-3.5" />
            </Button>
          ),
        })}
        icon={<ChatTeardropTextIcon />}
        title={`How did ${APP_NAME} do here?`}
      >
        {sent ? (
          <SentLine>Sent to the {APP_NAME} team</SentLine>
        ) : (
          <ChatBoxLine>
            The {APP_NAME} team reads every note you send.
          </ChatBoxLine>
        )}
      </ChatBoxHead>
      {!sent && (
        <ChatBoxActions>
          <ButtonGroup aria-label="Your answer" className="rounded-[7px]">
            {ANSWERS.map(({ Icon, label, tag }) => (
              <Button
                key={tag}
                onClick={() => {
                  openReportDialog(
                    feedbackReport({
                      chatId,
                      onSent: () => {
                        settleAs("sent");
                      },
                      surface: "rating-card",
                      tag,
                    }),
                  );
                }}
                size="compact"
                variant="secondary"
              >
                <Icon />
                {label}
              </Button>
            ))}
          </ButtonGroup>
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}
