import { Button } from "@/client/components/ui/button";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { useInstrumentConnect } from "@/client/hooks/use-connect";
import { useLiveUser } from "@/client/hooks/use-live-user";
import {
  type BillingNotice,
  nextStepFor,
  type NoticeAction,
  noticeName,
  refusalNotice,
} from "@/client/lib/billing";
import { showConnectToast } from "@/client/lib/connect-toast";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { takePlanStep } from "@/client/lib/take-plan-step";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type ImageCard,
  type UnmadeImagePart,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { type ReactNode, use, useEffect, useRef } from "react";
import { FcGoogle } from "react-icons/fc";

import { TranscriptActionsContext } from "../transcript/transcript-actions";
import { usePassed } from "../transcript/time";
import { ToolCard } from "./tool-card";

/**
 * The card under a reply whose image nothing connected could make, or that
 * Instrument refused for the account's plan (`imageCardOf`): the free
 * account, or what the account can do about its plan, read live off the
 * failed call, so it stands through later messages and a relaunch. Not now
 * settles this card alone, on every computer, and leaves its button, since
 * the agent goes on pointing to it.
 */
export function UnmadeImageCard({
  chatId,
  isLast,
  isMadeSince,
  part,
}: Pick<ImageCard, "isMadeSince" | "part"> & {
  chatId: ChatId;
  /** Its turn is the last, so Continue would go on with the image. */
  isLast: boolean;
}) {
  const { isSignedIn, isSignedOut } = useBillingStatus();
  if (isSignedOut) {
    return isMadeSince ? null : (
      <NoticeCard
        chatId={chatId}
        isLast={isLast}
        notice={{ kind: "sign-in" }}
        part={part}
      />
    );
  }
  if (!isSignedIn) {
    return null;
  }
  return part.output.errorType === "refused" ? (
    <RefusedCard chatId={chatId} isLast={isLast} part={part} />
  ) : (
    <SignedInCard />
  );
}

function SignedInCard() {
  const { data: user } = useLiveUser();
  return (
    <CardFrame
      icon={<CheckIcon className="size-3.75 text-brand-600" weight="bold" />}
      isSettled
      name="signed-in"
      title={user?.email ? `Signed in as ${user.email}` : "Signed in"}
    />
  );
}

function RefusedCard({
  chatId,
  isLast,
  part,
}: {
  chatId: ChatId;
  isLast: boolean;
  part: UnmadeImagePart;
}) {
  // Reads the clock while rendering, which a memoized render would answer
  // from an earlier time.
  "use no memo";
  const { data: status, dataUpdatedAt } = useBillingStatus();
  const { refusal } = part.output;
  const notice =
    refusal &&
    refusalNotice({
      blocked: "images",
      now: new Date(),
      refusal,
      refusedAt: part.metadata.endedAt,
      status,
      statusReadAt: dataUpdatedAt,
    });
  // Drawn again at the reset it names, which is when Continue stands there.
  usePassed(
    notice?.kind === "blocked" ? notice.resetsAt?.getTime() : undefined,
  );
  return (
    notice && (
      <NoticeCard chatId={chatId} isLast={isLast} notice={notice} part={part} />
    )
  );
}

/** What stands in the image's way, with the way past it and Not now. */
function NoticeCard({
  chatId,
  isLast,
  notice,
  part,
}: {
  chatId: ChatId;
  isLast: boolean;
  notice: BillingNotice;
  part: UnmadeImagePart;
}) {
  const { data: status } = useBillingStatus();
  const { dismiss, dismissals } = useDismissals();
  const signIn = useInstrumentConnect();
  const { isAccountNoted, isRunning, onRunAgain } = use(
    TranscriptActionsContext,
  );
  const canContinue = isLast && !isRunning && onRunAgain !== undefined;
  // What the website's dialog goes on with once a plan lands: the turn that
  // stopped for want of it, while this chat is open and still ends on it.
  const goOn = useRef<() => void>(undefined);
  useEffect(() => {
    goOn.current = canContinue
      ? () => {
          onRunAgain({ ifIdle: true });
        }
      : undefined;
    return () => {
      goOn.current = undefined;
    };
  });

  const key = dismissalKey.imageOffer(part.metadata.id);
  const isReady = notice.kind === "resumed";
  // Until the dismissals are read, a card they could settle waits.
  if (dismissals === undefined) {
    return null;
  }
  const isSettled = dismissals[key] !== undefined;
  if (isReady && (isSettled || isAccountNoted || !canContinue)) {
    return null;
  }
  const step = nextStepFor(
    { blocked: "images", notice, otherModelCan: false, status },
    new Date(),
  );
  const { line, title } = step;
  // The note over the reply box has the same button for the chat itself.
  const action =
    isAccountNoted && notice.kind === "blocked" ? undefined : step.action;
  const act = (taken: NoticeAction) => {
    switch (taken.kind) {
      case "continue": {
        goOn.current?.();
        break;
      }
      case "sign-in": {
        void signIn
          .start({
            // One the plan refused has the plan to settle first, which the
            // card says once they are signed in.
            ...(part.output.errorType === "no-image-model" && {
              forImage: { chatId, sessionId: part.metadata.sessionId },
            }),
            purpose: "images",
          })
          .then((result) => {
            // One that went through is the window's to say.
            if (result && result.outcome.kind !== "ready") {
              showConnectToast(result, "instrument");
            }
          });
        break;
      }
      default: {
        takePlanStep(taken, {
          chatId,
          onContinue: () => {
            goOn.current?.();
          },
        });
      }
    }
  };
  return (
    <CardFrame
      buttons={
        action && (
          <>
            <Button
              disabled={action.kind === "sign-in" && signIn.waiting}
              onClick={() => {
                act(action);
              }}
              size="sm"
              variant={isSettled ? "outline" : "brand"}
            >
              {action.kind === "sign-in" && (
                <FcGoogle className="size-3.5 rounded-full bg-white p-px" />
              )}
              {action.label}
            </Button>
            {!isSettled && (
              <Button
                onClick={() => {
                  dismiss(key);
                }}
                size="sm"
                variant="outline"
              >
                Not now
              </Button>
            )}
          </>
        )
      }
      icon={
        isReady ? (
          <CheckIcon className="size-3.75" weight="bold" />
        ) : (
          <ImageIcon className="size-3.75" weight="bold" />
        )
      }
      isSettled={isSettled}
      line={isSettled ? undefined : line}
      name={noticeName(notice)}
      title={title}
    />
  );
}

function CardFrame({
  buttons,
  icon,
  isSettled,
  line,
  name,
  title,
}: {
  buttons?: ReactNode;
  icon: ReactNode;
  /** Nothing is asked of the person, so it stands back on one line. */
  isSettled: boolean;
  line?: string;
  /** What the card says, for tests and the debug pages to find it by. */
  name: string;
  title: string;
}) {
  return (
    <ToolCard
      className={cn(
        "p-3.5",
        isSettled ? "border-transparent bg-foreground/4" : "shadow-xs",
      )}
    >
      <div
        className={cn("flex gap-2.5", isSettled && "items-center")}
        data-image-card={name}
      >
        <span className="grid size-6.5 shrink-0 place-items-center rounded-lg bg-foreground/5 text-foreground/60">
          {icon}
        </span>
        <div
          className={cn(
            "min-w-0 flex-1",
            isSettled
              ? "flex flex-wrap items-center gap-x-3 gap-y-2"
              : "pt-0.75",
          )}
        >
          <p
            className={cn(
              "text-sm text-pretty",
              isSettled
                ? "min-w-0 flex-1 text-muted-foreground"
                : "font-medium",
            )}
          >
            {title}
          </p>
          {line && (
            <p className="mt-1 text-[13px] text-pretty text-muted-foreground">
              {line}
            </p>
          )}
          {buttons && (
            <div
              className={cn(
                "flex flex-wrap items-center gap-2",
                !isSettled && "mt-2.5",
              )}
            >
              {buttons}
            </div>
          )}
        </div>
      </div>
    </ToolCard>
  );
}
