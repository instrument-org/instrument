import { openReportDialog } from "@/client/atoms/report-dialog";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxHead,
  ChatBoxLine,
} from "@/client/components/chat-box";
import { ChatLine } from "@/client/components/chat-line";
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
import { ShapesIcon } from "@phosphor-icons/react/Shapes";
import { XIcon } from "@phosphor-icons/react/X";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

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
 * quiet note of it. An offer to suggest apps is one line instead
 * (`SuggestApps`).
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
      <SuggestApps
        isSettling={settle.isPending}
        onDismiss={() => {
          settleAs("dismissed");
        }}
        onSent={() => {
          settleAs("sent");
        }}
        outcome={outcome}
        suggestion={suggestion}
      />
    );
  }

  if (outcome === "dismissed") {
    return null;
  }
  if (outcome === "sent") {
    return <SentLine>Sent to the {APP_NAME} team</SentLine>;
  }
  return (
    <ChatBox>
      <ChatBoxHead
        icon={<ChatTeardropTextIcon />}
        title={asked ? `Send this answer to the ${APP_NAME} team` : title}
      >
        <ChatBoxLine>
          {asked
            ? "You can read everything before it’s sent."
            : `${reason} Want to send the ${APP_NAME} team what happened?`}
        </ChatBoxLine>
      </ChatBoxHead>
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
    </ChatBox>
  );
}

/** What is left of a card once the person has sent what it asked for. */
export function SentLine({ children }: { children: ReactNode }) {
  return <ChatLine icon={<CheckIcon />}>{children}</ChatLine>;
}

type Suggestion = NonNullable<
  Extract<
    Extract<OfferFeedbackPart, { state: "output-available" }>["output"],
    { offered: true }
  >["suggestion"]
>;

/**
 * One line to suggest the apps the directory doesn't list, once they have
 * done what the person asked. Suggest sends each app's name and site there
 * and then, with nothing the agent wrote and nothing of the chat; the cross
 * takes the line away for good.
 */
function SuggestApps({
  isSettling,
  onDismiss,
  onSent,
  outcome,
  suggestion,
}: {
  isSettling: boolean;
  onDismiss: () => void;
  onSent: () => void;
  outcome: "dismissed" | "sent" | undefined;
  suggestion: Suggestion;
}) {
  const { name } = suggestion;
  const apps: { name: string; site?: string }[] = suggestion.apps ?? [{ name }];
  // Each app is a report of its own, so trying again skips the ones that went.
  const [wentThrough] = useState(() => new Set<string>());
  const send = useMutation({
    mutationFn: async () => {
      for (const app of apps) {
        if (!wentThrough.has(app.name)) {
          await rpcClient.problems.sendFeedback.call(suggestionReport(app));
          wentThrough.add(app.name);
        }
      }
    },
    onSuccess: onSent,
  });

  if (outcome === "dismissed") {
    return null;
  }
  if (outcome === "sent" || send.isSuccess) {
    return <SentLine>Thanks for suggesting {name}.</SentLine>;
  }
  return (
    <ChatLine icon={<ShapesIcon />}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span>
          {send.isError ? (
            "Couldn’t send your suggestion"
          ) : (
            <>
              <span className="font-medium text-foreground">{name}</span>{" "}
              {apps.length === 1 ? "isn’t" : "aren’t"} in the app directory yet
            </>
          )}
        </span>
        <span className="-my-1 flex items-center gap-0.5">
          <Button
            disabled={send.isPending}
            onClick={() => {
              send.mutate();
            }}
            size="compact"
            variant="secondary"
          >
            {send.isError ? "Try again" : "Suggest"}
          </Button>
          <Button
            aria-label="Close"
            className="size-6"
            disabled={isSettling || send.isPending}
            onClick={onDismiss}
            size="icon"
            variant="ghost-muted"
          >
            <XIcon className="size-3.5" />
          </Button>
        </span>
      </div>
    </ChatLine>
  );
}

/** What suggesting one app sends, under the title and surface the reports worker reads. */
function suggestionReport({ name, site }: { name: string; site?: string }) {
  const content = `# Add ${name} to the app directory\n\n${name}${site === undefined ? "" : ` (${site})`}\n`;
  return {
    items: [
      {
        bytes: new TextEncoder().encode(content).byteLength,
        files: [{ content, path: "writeup.md" }],
        id: "writeup",
        kind: "writeup" as const,
        label: "writeup.md",
      },
    ],
    surface: "suggest-app",
    tag: "idea" as const,
    title: `App to add: ${name}`.slice(0, 300),
  };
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
