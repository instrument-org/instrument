import { Button } from "@/client/components/ui/button";
import { AskCard } from "@/client/components/window/app-page-parts";
import { WaitingLine } from "@/client/components/window/sign-in-button";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

type Step = NonNullable<RPCOutput["workspace"]["apps"]["steps"]>[number];

/**
 * Asks again as the window comes back to the front, since the person takes
 * the steps in another app. A query's own focus check goes by the page
 * coming back into view, which a window behind another app's never left.
 */
function useAskAgainOnWindowFocus(ask: () => Promise<unknown>) {
  useEffect(() => {
    const onFocus = () => {
      void ask();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, [ask]);
}

/** How long a pressed step is waited on before its button comes back. */
const STEP_WAIT_MS = 10 * 60_000;
/** How often a step taken in another app is asked about while it is waited on. */
const STEP_ASK_MS = 2000;

/**
 * What connecting an app on this computer takes next: the one step that is
 * up as the card's line, with its button at the card's end. A step that
 * opens another app or a page is then waited on where the button was, off,
 * with Cancel before it, as a sign-in waits. A step taken in another app is
 * waited on while its card of steps is up beside that app, whoever opened
 * it, and Cancel closes that card. The steps are asked for again while one
 * is waited on, when the window comes back to the front, and the app
 * connects by itself once the last one is done.
 */
export function AppStepsCard({
  name,
  onAskInstrument,
  reconnect = false,
  slug,
}: {
  name: string;
  /** Hands the setup to a chat. */
  onAskInstrument: () => void;
  /** An app that was connected and has a step undone again. */
  reconnect?: boolean;
  slug: string;
}) {
  // Steps with nothing to check, once their button was pressed here.
  const [taken, setTaken] = useState<number[]>([]);
  // The step whose button was pressed and is finished somewhere else.
  const [waitingOn, setWaitingOn] = useState<number>();
  const card = useQuery(
    rpcClient.apps.live.stepsCard.experimental_liveOptions(),
  );
  // The step of this app whose card of steps is up beside the other app.
  const cardStep = card.data?.slug === slug ? card.data.index : undefined;
  // The card has been up for the pressed step. One never goes up where the
  // other app's window can't be found, so a press waits without it too.
  const [isCardSeen, setCardSeen] = useState(false);
  if (waitingOn !== undefined && cardStep === waitingOn && !isCardSeen) {
    setCardSeen(true);
  }
  if (isCardSeen && cardStep !== waitingOn) {
    setCardSeen(false);
    setWaitingOn(undefined);
  }
  const { mutate: closeCard } = useMutation(
    rpcClient.apps.closeStepsCard.mutationOptions(),
  );
  const steps = useQuery(
    rpcClient.workspace.apps.steps.queryOptions({
      input: { slug, taken },
      // The card stays up while a pressed step is asked about.
      placeholderData: keepPreviousData,
      refetchInterval:
        waitingOn === undefined && cardStep === undefined ? false : STEP_ASK_MS,
      refetchOnWindowFocus: "always",
    }),
  );
  useAskAgainOnWindowFocus(steps.refetch);
  const takeStep = useMutation(
    rpcClient.apps.takeStep.mutationOptions({
      onError: (error) => {
        setWaitingOn(undefined);
        toast.error("Couldn’t open that", { cause: error });
      },
    }),
  );
  useEffect(() => {
    if (waitingOn === undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setWaitingOn(undefined);
    }, STEP_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [waitingOn]);
  // None is up once the last one connected the app.
  const step = steps.data?.find((each) => each.state === "next");
  if (step === undefined) {
    return null;
  }
  const { action } = step;
  const isWaiting =
    action !== undefined &&
    (waitingOn === step.index || cardStep === step.index);
  return (
    <AskCard
      end={
        action ? (
          <div className="flex shrink-0 items-center gap-1.5">
            {isWaiting ? (
              <Button
                className="text-foreground"
                onClick={() => {
                  setWaitingOn(undefined);
                  setCardSeen(false);
                  if (cardStep === step.index) {
                    closeCard();
                  }
                }}
                size="sm"
                variant="outline"
              >
                Cancel
              </Button>
            ) : action.kind === "open" ? (
              <span className="mr-1 text-[13px] text-muted-foreground">
                {action.host}
              </span>
            ) : null}
            <Button
              disabled={isWaiting}
              onClick={() => {
                setTaken((current) => [...current, step.index]);
                if (action.kind !== "confirm") {
                  setWaitingOn(step.index);
                  takeStep.mutate({ index: step.index, slug });
                }
              }}
              size="sm"
              variant="brand"
            >
              {step.label ?? actionLabel(action, name)}
            </Button>
          </div>
        ) : undefined
      }
      line={
        isWaiting ? (
          <WaitingLine>
            {action.kind === "open"
              ? `Finish on ${action.host}`
              : `Finish in ${name}`}
          </WaitingLine>
        ) : (
          <>
            {step.text}
            <div>
              <button
                className="text-[13px] leading-6 text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground"
                onClick={onAskInstrument}
                type="button"
              >
                Set up with Instrument
              </button>
            </div>
          </>
        )
      }
      title={`${reconnect ? "Reconnect" : "Connect"} ${name}`}
    />
  );
}

/**
 * What a connected app's entry says the person may still do, each a line
 * and its button: choosing what the account shares, on the service's page.
 * Nothing for an app with no such steps.
 */
export function AppThenSteps({ name, slug }: { name: string; slug: string }) {
  const steps = useQuery(
    rpcClient.workspace.apps.steps.queryOptions({
      input: { slug },
      // Asking is also what finds an app connected by its steps waiting on
      // one again, such as a server its app no longer serves.
      refetchOnMount: "always",
      refetchOnWindowFocus: "always",
    }),
  );
  useAskAgainOnWindowFocus(steps.refetch);
  const takeStep = useMutation(
    rpcClient.apps.takeStep.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t open that", { cause: error });
      },
    }),
  );
  return steps.data?.map((step) =>
    step.action === undefined || step.action.kind === "confirm" ? null : (
      <AskCard
        end={
          <Button
            className="text-foreground"
            onClick={() => {
              takeStep.mutate({ index: step.index, slug });
            }}
            size="sm"
            variant="outline"
          >
            {step.label ?? actionLabel(step.action, name)}
          </Button>
        }
        key={step.index}
        title={step.text}
      />
    ),
  );
}

/** A step button's words where the directory gives none: the page or the app it opens, or Done. */
function actionLabel(action: NonNullable<Step["action"]>, name: string) {
  switch (action.kind) {
    case "confirm": {
      return "Done";
    }
    case "open": {
      return `Open ${action.host}`;
    }
    case "open-app": {
      return `Open ${name}`;
    }
  }
}
