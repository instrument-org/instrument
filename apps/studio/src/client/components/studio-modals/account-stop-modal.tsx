import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import {
  accountStopModalAtom,
  openAccountStop,
} from "@/client/atoms/account-stop-modal";
import { openLogin } from "@/client/atoms/login-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { BrandMark } from "@/client/components/brand-mark";
import { useHasOwnAI } from "@/client/components/studio-modals/instrument-log-in";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import {
  type AccountStop,
  accountStop,
  formatPlanPrice,
  noticeWriteup,
} from "@/client/lib/billing";
import { openAccount, openPlans } from "@/client/lib/billing-website";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { feedbackReport } from "@/client/lib/problem-reports";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useQuery } from "@tanstack/react-query";
import { useAtom, useSetAtom } from "jotai";
import { useEffect } from "react";

const WORDS = {
  "access-revoked": {
    line: `Get in touch with the ${APP_NAME} team.`,
    title: `${APP_NAME} isn’t available on this account`,
  },
  "payment-failed": {
    line: `Update your card to keep using ${APP_NAME}.`,
    title: "Your payment didn’t go through",
  },
  "trial-ended": {
    line: `Choose a plan to keep using ${APP_NAME}.`,
    title: "Your free trial has ended",
  },
} satisfies Record<AccountStop["outcome"], { line: string; title: string }>;

/**
 * Announces, once, that Instrument's models stopped for the account (a
 * trial that ended, a payment that failed, access taken away) to someone
 * with no other AI connected, who would otherwise learn it only from a
 * message that fails. A trial's end leads with the plans; adding another
 * provider is a quieter way on, with Back to here. Not now leaves the stop
 * to the note over each reply box.
 */
export function AccountStopModal() {
  const [state, setState] = useAtom(accountStopModalAtom);
  useAnnounceAccountStop();
  const close = () => {
    setState(null);
  };
  const outcome = state?.outcome;
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          close();
        }
      }}
      open={outcome !== undefined}
    >
      {outcome && (
        <DialogContent
          className="flex flex-col gap-0 overflow-hidden p-0"
          maxWidth={outcome === "trial-ended" ? "560px" : "460px"}
          showCloseButton={false}
        >
          <div className="flex flex-col items-center px-8 pt-8 pb-6 text-center">
            <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted">
              <BrandMark className="size-8" />
            </div>
            <DialogTitle className="font-serif text-[22px] font-medium">
              {WORDS[outcome].title}
            </DialogTitle>
            <DialogDescription className="mt-2 text-sm text-muted-foreground">
              {WORDS[outcome].line}
            </DialogDescription>
            {outcome === "trial-ended" && <Plans onChosen={close} />}
          </div>
          <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-t border-border px-6 [&>:only-child]:ml-auto">
            {outcome !== "payment-failed" && (
              <Button
                onClick={() => {
                  openLogin({
                    onBack: () => {
                      openAccountStop({ outcome });
                    },
                  });
                }}
                variant="ghost-muted"
              >
                Add a provider
              </Button>
            )}
            <div className="flex gap-2">
              <CancelButton onClick={close}>Not now</CancelButton>
              {outcome === "payment-failed" && (
                <DefaultButton
                  onClick={() => {
                    close();
                    openAccount();
                  }}
                >
                  Update card
                </DefaultButton>
              )}
              {outcome === "access-revoked" && (
                <DefaultButton
                  onClick={() => {
                    openReportDialog(
                      feedbackReport({
                        surface: "access-revoked",
                        tag: "other",
                        writeup: noticeWriteup(WORDS[outcome], outcome),
                      }),
                    );
                  }}
                >
                  Contact support
                </DefaultButton>
              )}
            </div>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}

/** The offered plans side by side, each opening the website on itself. */
function Plans({ onChosen }: { onChosen: () => void }) {
  const { data: offer } = useQuery(rpcClient.billing.offer.queryOptions());
  const plans = offer?.plans ?? [];
  if (plans.length === 0) {
    return (
      <Button
        className="mt-6"
        onClick={() => {
          onChosen();
          openPlans();
        }}
        variant="brand"
      >
        Choose a plan
      </Button>
    );
  }
  return (
    <div className="mt-6 grid w-full grid-cols-2 gap-3 text-left">
      {plans.map((plan, index) => (
        <div
          className={cn(
            "flex flex-col rounded-xl border p-4",
            index === 0
              ? "border-brand-600/40 bg-brand-600/5"
              : "border-border bg-card",
          )}
          key={plan.key}
        >
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm font-medium">{plan.name}</p>
            <p className="text-sm text-muted-foreground">
              {formatPlanPrice(plan.price)}
            </p>
          </div>
          {plan.description && (
            <p className="mt-1 flex-1 text-xs text-muted-foreground">
              {plan.description}
            </p>
          )}
          <Button
            className="mt-4 self-start"
            onClick={() => {
              onChosen();
              openPlans(plan.key);
            }}
            size="sm"
            variant={index === 0 ? "brand" : "outline"}
          >
            {`Choose ${plan.name}`}
          </Button>
        </div>
      ))}
    </div>
  );
}

/**
 * Opens the dialog the first time the account's status shows a stop it has
 * not announced, while Instrument is the only AI connected.
 */
function useAnnounceAccountStop() {
  const { data: status, isSignedIn } = useBillingStatus();
  const hasOwnAI = useHasOwnAI();
  const { dismiss, dismissals } = useDismissals();
  const open = useSetAtom(accountStopModalAtom);
  const stop = isSignedIn ? accountStop(status) : undefined;
  const key = stop?.key;
  const outcome = stop?.outcome;
  // Until the dismissals are read, nothing is announced.
  const isAnnounced =
    dismissals === undefined ||
    (key !== undefined &&
      dismissals[dismissalKey.accountStop(key)] !== undefined);
  useEffect(() => {
    if (
      key === undefined ||
      outcome === undefined ||
      hasOwnAI !== false ||
      isAnnounced
    ) {
      return;
    }
    dismiss(dismissalKey.accountStop(key));
    open({ outcome });
  }, [dismiss, hasOwnAI, isAnnounced, key, outcome, open]);
}
