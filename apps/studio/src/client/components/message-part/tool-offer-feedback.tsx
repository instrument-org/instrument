import { openReportDialog } from "@/client/atoms/report-dialog";
import { Button } from "@/client/components/ui/button";
import { captureException } from "@/client/lib/capture-exception";
import { feedbackReport } from "@/client/lib/problem-reports";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  type ChatId,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { useMutation } from "@tanstack/react-query";

import { ToolCard } from "./tool-card";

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
 * quiet note of it.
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
  const { asked, outcome, picture, report } = part.output;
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

  return (
    <ToolCard
      className={cn(
        "p-3.5",
        outcome ? "border-transparent bg-foreground/4" : "shadow-xs",
      )}
    >
      <div className="flex gap-2.5">
        <span className="grid size-6.5 shrink-0 place-items-center rounded-lg bg-foreground/5 text-foreground/60">
          <ChatTeardropTextIcon className="size-3.75" weight="bold" />
        </span>
        <div className="min-w-0 flex-1 pt-0.75">
          <p className="text-sm font-medium text-pretty">
            {asked ? `Send this answer to the ${APP_NAME} team` : title}
          </p>
          {outcome === "sent" ? (
            <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <CheckIcon className="size-3.5 text-brand-600" />
              Sent to the {APP_NAME} team
            </p>
          ) : outcome === "dismissed" ? (
            <p className="mt-1 text-[13px] text-muted-foreground">Not sent</p>
          ) : (
            <>
              <p className="mt-1 text-[13px] text-pretty text-muted-foreground">
                {asked
                  ? "You can read everything before it’s sent."
                  : `${reason} Want to send the ${APP_NAME} team what happened?`}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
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
                  size="sm"
                  variant="brand"
                >
                  Review and send
                </Button>
                <Button
                  disabled={settle.isPending}
                  onClick={() => {
                    settleAs("dismissed");
                  }}
                  size="sm"
                  variant="outline"
                >
                  Not now
                </Button>
                {!asked && (
                  <Button
                    disabled={settle.isPending || turnOff.isPending}
                    onClick={() => {
                      turnOff.mutate({ enabled: false });
                      settleAs("dismissed");
                    }}
                    size="sm"
                    variant="ghost-muted"
                  >
                    Don’t offer again
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </ToolCard>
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
