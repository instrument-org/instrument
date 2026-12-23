import { openReportDialog } from "@/client/atoms/report-dialog";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxHead,
  ChatBoxLine,
} from "@/client/components/chat-box";
import { Button } from "@/client/components/ui/button";
import { captureException } from "@/client/lib/capture-exception";
import { feedbackReport } from "@/client/lib/problem-reports";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  type ChatId,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { XIcon } from "@phosphor-icons/react/X";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode } from "react";

type OfferFeedbackPart = Extract<
  SessionMessagePart.ToolPart,
  { type: "tool-offer_feedback" }
>;

/**
 * The agent's offer to send the team a problem it found in the app: what
 * went wrong as its heading and why that points at the app under it, then
 * Review and send, which opens the feedback dialog with the write-up as a
 * part of its own and the window picture the agent attached, if any, Not
 * now, and a way to stop the offers. One the person asked for says what it
 * sends instead, and has nothing to stop. What the person picks is written
 * onto the call and never reaches the agent, and the card settles into a
 * quiet note of it. An offer to suggest an app has a card of its own
 * (`SuggestApp`).
 */
export function ToolOfferFeedback({
  chatId,
  part,
}: {
  chatId: ChatId;
  part: OfferFeedbackPart;
}) {
  const settle = useMutation(
    rpcClient.workspace.chats.settleFeedbackOffer.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t update the card", { cause: error });
      },
    }),
  );
  const turnOff = useMutation(
    rpcClient.problems.setOfferFeedback.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change that setting", { cause: error });
      },
    }),
  );

  if (
    part.state !== "output-available" ||
    !part.output.offered ||
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- a part read back from older records may have no input
    !part.input
  ) {
    return null;
  }
  const { reason, tag, title, writeup } = part.input;
  const { asked, outcome, picture, report, suggestion } = part.output;
  const ids = {
    id: chatId,
    messageId: part.metadata.messageId,
    partId: part.metadata.id,
    sessionId: part.metadata.sessionId,
  };
  // The conversation reads no stored bytes, so the picture is read when the
  // person opens the report; without it the report still opens.
  const readPicture = () =>
    rpcClient.workspace.chats.feedbackPicture
      .call(ids)
      .catch((error: unknown) => {
        captureException(error);
        return null;
      });
  const settleAs = (next: "dismissed" | "sent") => {
    settle.mutate({ ...ids, outcome: next });
  };

  if (suggestion) {
    return (
      <SuggestApp
        isSettling={settle.isPending}
        name={suggestion.name}
        onDismiss={() => {
          settleAs("dismissed");
        }}
        onSent={() => {
          settleAs("sent");
        }}
        outcome={outcome}
        writeup={writeup}
      />
    );
  }

  return (
    <ChatBox>
      <ChatBoxHead
        icon={<ChatTeardropTextIcon />}
        title={asked ? `Send this answer to the ${APP_NAME} team` : title}
      >
        {outcome === "sent" ? (
          <SentLine>Sent to the {APP_NAME} team</SentLine>
        ) : (
          <ChatBoxLine>
            {outcome === "dismissed"
              ? "Not sent"
              : asked
                ? "You can read everything before it’s sent."
                : `${reason} Want to send the ${APP_NAME} team what happened?`}
          </ChatBoxLine>
        )}
      </ChatBoxHead>
      {outcome === undefined && (
        <ChatBoxActions
          {...(!asked && {
            start: (
              <Button
                // Its words start at the edge the box's other words do.
                className="-ml-2.5"
                disabled={settle.isPending || turnOff.isPending}
                onClick={() => {
                  turnOff.mutate({ enabled: false });
                  settleAs("dismissed");
                }}
                size="compact"
                variant="ghost-muted"
              >
                Don’t offer again
              </Button>
            ),
          })}
        >
          <Button
            disabled={settle.isPending}
            onClick={() => {
              settleAs("dismissed");
            }}
            size="compact"
            variant="ghost-muted"
          >
            Not now
          </Button>
          <Button
            onClick={() => {
              void (picture ? readPicture() : Promise.resolve(null)).then(
                (read) => {
                  openReportDialog(
                    feedbackReport({
                      answerTo: report,
                      chatId,
                      onSent: () => {
                        settleAs("sent");
                      },
                      ...(read ? { pictures: [pictureFile(read)] } : {}),
                      surface: "agent-offer",
                      tag: tag ?? (asked ? undefined : "bug"),
                      writeup: {
                        text: report
                          ? `${writeup}\n\nFor report ${report}.`
                          : writeup,
                        title,
                      },
                    }),
                  );
                },
              );
            }}
            size="compact"
            variant="secondary"
          >
            Review and send
          </Button>
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}

/** The line of an offer the person took up. */
export function SentLine({ children }: { children: ReactNode }) {
  return (
    <ChatBoxLine className="flex items-center gap-1.5">
      <CheckIcon className="size-3.5 shrink-0 text-brand-600 dark:text-brand-400" />
      <span>{children}</span>
    </ChatBoxLine>
  );
}

/**
 * One line and one button to suggest an app the directory doesn't list, once
 * it has done what the person asked. The button opens the feedback dialog
 * with the write-up done and no chat attached; the cross takes the card away
 * for good.
 */
function SuggestApp({
  isSettling,
  name,
  onDismiss,
  onSent,
  outcome,
  writeup,
}: {
  isSettling: boolean;
  name: string;
  onDismiss: () => void;
  onSent: () => void;
  outcome: "dismissed" | "sent" | undefined;
  writeup: string;
}) {
  if (outcome === "dismissed") {
    return null;
  }
  const title =
    outcome === "sent" ? (
      <span className="font-normal text-muted-foreground">
        Thanks for suggesting {name}.
      </span>
    ) : (
      <>
        {/* copy: jeremy */}
        Should we add {name} to the {APP_NAME} app directory?
      </>
    );
  return (
    <ChatBox>
      <ChatBoxHead
        end={
          outcome === "sent" ? undefined : (
            <Button
              aria-label="Close"
              className="-my-0.5 -mr-1.5 size-6"
              disabled={isSettling}
              onClick={onDismiss}
              size="icon"
              variant="ghost-muted"
            >
              <XIcon className="size-3.5" />
            </Button>
          )
        }
        icon={
          outcome === "sent" ? (
            <CheckIcon className="text-brand-600 dark:text-brand-400" />
          ) : (
            <ChatTeardropTextIcon />
          )
        }
        title={title}
      />
      {outcome !== "sent" && (
        <ChatBoxActions>
          <Button
            onClick={() => {
              openReportDialog(
                feedbackReport({
                  onSent,
                  suggestedApp: name,
                  surface: "suggest-app",
                  tag: "idea",
                  writeup: {
                    text: writeup,
                    title: `Add ${name} to the app directory`,
                  },
                }),
              );
            }}
            size="compact"
            variant="secondary"
          >
            <span className="max-w-60 truncate">Suggest {name}</span>
          </Button>
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}

/** The window picture the agent offered, as a file the feedback form attaches. */
function pictureFile({
  base64Data,
  mimeType,
}: {
  base64Data: string;
  mimeType: string;
}): File {
  const bytes = Uint8Array.from(atob(base64Data), (char) => char.charCodeAt(0));
  const extension = mimeType.split("/")[1] ?? "png";
  return new File([bytes], `window.${extension}`, { type: mimeType });
}
