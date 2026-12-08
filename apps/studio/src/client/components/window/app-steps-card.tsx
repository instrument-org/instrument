import { Button } from "@/client/components/ui/button";
import { AskCard } from "@/client/components/window/app-page-parts";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

type Step = NonNullable<RPCOutput["apps"]["steps"]>[number];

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

/**
 * What connecting an app on this computer still takes: the steps of its
 * way, each ticked once its check passes, with the next one's button. The
 * steps are asked for again when the window comes back to the front, since
 * the person takes them in another app, and on Check again; the app
 * connects by itself once the last one is done.
 */
export function AppStepsCard({
  name,
  onAskInstrument,
  slug,
}: {
  name: string;
  /** Hands the setup to a chat. */
  onAskInstrument: () => void;
  slug: string;
}) {
  // Steps with nothing to check, once their button was pressed here.
  const [taken, setTaken] = useState<number[]>([]);
  const steps = useQuery(
    rpcClient.apps.steps.queryOptions({
      input: { slug, taken },
      // The card stays up while a pressed step is asked about.
      placeholderData: keepPreviousData,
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
  // None are left to show once the last one connected the app.
  if (steps.data === undefined || steps.data.length === 0) {
    return null;
  }
  return (
    <AskCard
      end={
        <Button
          disabled={steps.isFetching}
          onClick={() => {
            void steps.refetch();
          }}
          size="sm"
          variant="brand"
        >
          {steps.isFetching ? "Checking…" : "Check again"}
        </Button>
      }
      title={`Connect ${name}`}
    >
      <ol className="flex flex-col gap-4">
        {steps.data.map((step, place) => (
          <li className="flex gap-3" key={step.index}>
            <StepMark number={place + 1} state={step.state} />
            <div className="min-w-0 flex-1">
              <p
                className={cn(
                  "text-[15px] leading-6",
                  step.state !== "next" && "text-muted-foreground",
                )}
              >
                {step.text}
              </p>
              {step.state === "next" && step.action ? (
                <div className="mt-2 flex items-center gap-2.5">
                  <Button
                    className="text-foreground"
                    onClick={() => {
                      setTaken((current) => [...current, step.index]);
                      if (step.action?.kind !== "confirm") {
                        takeStep.mutate({ index: step.index, slug });
                      }
                    }}
                    size="sm"
                    variant="outline"
                  >
                    {step.label ?? actionLabel(step.action, name)}
                  </Button>
                  {step.action.kind === "open" ? (
                    <span className="text-[13px] text-muted-foreground">
                      {step.action.host}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <div className="mt-5">
        <button
          className="text-[13px] leading-6 text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground"
          onClick={onAskInstrument}
          type="button"
        >
          Set up with Instrument
        </button>
      </div>
    </AskCard>
  );
}

/**
 * What a connected app's entry says the person may still do, each a line
 * and its button: choosing what the account shares, on the service's page.
 * Nothing for an app with no such steps.
 */
export function AppThenSteps({ name, slug }: { name: string; slug: string }) {
  const steps = useQuery(
    rpcClient.apps.steps.queryOptions({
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

function StepMark({ number, state }: { number: number; state: Step["state"] }) {
  if (state === "done") {
    return (
      <span
        aria-label="Done"
        className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-600 text-brand-foreground"
        role="img"
      >
        <CheckIcon className="size-3.5" weight="bold" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-full text-[13px] tabular-nums",
        state === "next"
          ? "border-[1.5px] border-foreground font-medium"
          : "border border-border text-muted-foreground",
      )}
    >
      {number}
    </span>
  );
}
