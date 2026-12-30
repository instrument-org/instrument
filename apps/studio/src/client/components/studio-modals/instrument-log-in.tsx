import { openReportDialog } from "@/client/atoms/report-dialog";
import { contactReport } from "@/client/lib/problem-reports";
import { BrandMark } from "@/client/components/brand-mark";
import { BrowserHandoffButton } from "@/client/components/browser-handoff-button";
import { ConnectButton } from "@/client/components/connect-button";
import {
  SetupFooter,
  SetupPage,
} from "@/client/components/setup/kit/setup-page";
import { TermsFooter } from "@/client/components/terms-footer";
import { Button } from "@/client/components/ui/button";
import { useIsDefaultElsewhere } from "@/client/hooks/use-is-default-elsewhere";
import { useInstrumentConnect } from "@/client/hooks/use-connect";
import { type ConnectResult } from "@/client/hooks/use-connect-flow";
import { useConnectedPlans } from "@/client/hooks/use-connected-plans";
import {
  accountNotice,
  type BillingNotice,
  includedFeatureList,
  nextStepFor,
  offersTrial,
} from "@/client/lib/billing";
import { inviteWelcome } from "@/client/lib/invite-welcome";
import { openAddProvider } from "@/client/atoms/website-wait";
import { openAccount, openPlans } from "@/client/lib/billing-website";
import { showConnectToast } from "@/client/lib/connect-toast";
import { toast } from "@/client/lib/toast";
import { type ClaimedInvite } from "@instrument-org/shared";
import { isForModels, type SignInPurpose } from "@/shared/website-wait";
import {
  type AfterSignInPage,
  type InstrumentSignInNext,
} from "@/client/lib/connect-answers";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";

type Status = RPCOutput["billing"]["status"];

/**
 * What follows a Google sign-in. With no plan and no other AI to run on, one
 * for Instrument's own AI goes on to the plans, and one for the account itself
 * to a choice of what to chat with. The rest came for something a free account
 * has, and go back to it.
 */
export function nextAfterInstrumentSignIn({
  hasOwnAI,
  invite,
  purpose = "models",
  status,
}: {
  hasOwnAI: boolean;
  invite?: ClaimedInvite;
  purpose?: SignInPurpose;
  status: Status | undefined;
}): InstrumentSignInNext {
  const notice = accountNotice(status);
  if (
    notice?.kind === "blocked" &&
    (notice.outcome === "access-revoked" || notice.outcome === "payment-failed")
  ) {
    return { kind: "notice", notice };
  }
  if (invite) {
    return { invite, kind: "invite" };
  }
  if (hasPlan(status) || hasOwnAI) {
    return { kind: "finish" };
  }
  if (isForModels(purpose)) {
    return { kind: "plans" };
  }
  return purpose === "account" && status
    ? { kind: "signed-in" }
    : { kind: "finish" };
}

/** Whether a sign-in that found a plan has the default model still to ask for. */
const asksForModel = ({ purpose }: ConnectResult) =>
  // The rest came for what a free account has, not for its models.
  purpose === undefined || purpose === "account" || isForModels(purpose);

const hasPlan = (status: Status | undefined) =>
  status?.account.tier === "paid" || status?.account.tier === "trial";

/**
 * Whether AI of the person's own already works: a saved key, or a ChatGPT,
 * Claude or Grok plan signed in. Undefined until both are read.
 */
export function useHasOwnAI(): boolean | undefined {
  const { data: keys } = useQuery(
    rpcClient.workspace.providerConfig.live.list.experimental_liveOptions(),
  );
  const plans = useConnectedPlans();
  if (keys === undefined || plans === undefined) {
    return undefined;
  }
  return keys.length > 0 || Object.values(plans).some(Boolean);
}

/**
 * The plain log-in page every Instrument log-in outside setup starts on:
 * Continue with Google, which logs in or makes the account.
 */
export function InstrumentLogInPage({
  onDismiss,
  onSignedIn,
  purpose,
}: {
  /** Signed in, with nothing chosen on the website: no page here is next. */
  onDismiss: () => void;
  onSignedIn: (result: ConnectResult) => void;
  purpose?: SignInPurpose;
}) {
  return (
    <SetupPage
      align="center"
      fit="dialog"
      footer={<TermsFooter className="shrink-0 px-8 pt-3 pb-6" />}
      hero={<BrandMark className="size-16" />}
      subtitle="Continue with Google to sign in, or to make an account if you don’t have one yet."
      title={`Sign in to ${APP_NAME}`}
    >
      <div className="mt-8">
        <ConnectButton
          className="h-10 px-5 text-base"
          onResult={(result) => {
            if (result.outcome.kind === "ready") {
              onSignedIn(result);
            } else if (
              result.outcome.kind === "canceled" &&
              result.outcome.signedIn
            ) {
              onDismiss();
            }
          }}
          provider="instrument"
          purpose={purpose}
          variant="default"
        />
      </div>
    </SetupPage>
  );
}

/**
 * Reads the account after a Google sign-in and says once where it goes:
 * done for an account with a plan, a running trial, or AI of its own, which
 * shows the signed-in toast and calls `onFinish`; otherwise `onNext` with
 * billing's next step or the way to the website's plans. It draws nothing,
 * so the page the person signed in from stays up, at its size, while the
 * account is read. The window mounts one per sign-in
 * (`ConnectAnswers`).
 */
export function InstrumentSignInCheck({
  onFinish,
  onNext,
  result,
}: {
  /**
   * With `asksDefaultModel`, the sign-in brought models that new chats don't
   * start on, so the default is still to be asked for.
   */
  onFinish: (asksDefaultModel: boolean) => void;
  onNext: (next: AfterSignInPage) => void;
  result: ConnectResult;
}) {
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  // Read fresh: one cached from before this sign-in may be another account's.
  const status = useQuery(
    rpcClient.billing.status.queryOptions({
      enabled: hasToken === true,
      refetchOnWindowFocus: false,
      staleTime: 0,
    }),
  );
  const hasOwnAI = useHasOwnAI();
  const isDefaultElsewhere = useIsDefaultElsewhere();

  // Decided once: starting a trial or subscribing on the website changes
  // the status, and the pages that follow are theirs to finish.
  const [next, setNext] = useState<InstrumentSignInNext>();
  if (
    next === undefined &&
    status.isFetchedAfterMount &&
    !status.isFetching &&
    hasOwnAI !== undefined &&
    isDefaultElsewhere !== undefined
  ) {
    setNext(
      nextAfterInstrumentSignIn({
        hasOwnAI,
        invite:
          result.outcome.kind === "ready" ? result.outcome.invite : undefined,
        purpose: result.purpose,
        status: status.data,
      }),
    );
  }

  const told = useRef(false);
  useEffect(() => {
    if (next === undefined || told.current) {
      return;
    }
    told.current = true;
    if (next.kind === "finish") {
      showConnectToast(
        {
          ...result,
          hasPlan: hasPlan(status.data),
          included:
            result.purpose === "account" && status.data
              ? includedFeatureList(status.data)
              : undefined,
        },
        "instrument",
      );
      onFinish(
        isDefaultElsewhere === true &&
          hasPlan(status.data) &&
          asksForModel(result),
      );
    } else {
      onNext({ ...next, status: status.data });
    }
  }, [isDefaultElsewhere, next, onFinish, onNext, result, status.data]);
  return null;
}

/**
 * The page a sign-in goes on to when it isn't done: billing's next step for
 * a payment that didn't go through or access that was revoked, the welcome of
 * an invite, a choice of what to chat with, or the way to the website's
 * plans. `onBack` puts Back on the plans page, for
 * a dialog with a page to go back to; without it, it offers Not now.
 */
export function AfterInstrumentSignIn({
  next,
  onBack,
  onFinish,
  result,
}: {
  next: AfterSignInPage;
  onBack?: () => void;
  /** With `asksDefaultModel`, as `InstrumentSignInCheck`'s. */
  onFinish: (asksDefaultModel: boolean) => void;
  result: ConnectResult;
}) {
  const isDefaultElsewhere = useIsDefaultElsewhere();
  const finish = () => {
    onFinish(false);
  };
  const finishSignedIn = () => {
    showConnectToast({ ...result, hasPlan: false }, "instrument");
    finish();
  };
  switch (next.kind) {
    case "invite": {
      const { line, title } = inviteWelcome(next.invite);
      return (
        <CenteredPage line={line} title={title}>
          <Button
            className="h-9 px-5"
            onClick={() => {
              onFinish(isDefaultElsewhere === true && asksForModel(result));
            }}
            variant="brand"
          >
            Continue
          </Button>
        </CenteredPage>
      );
    }
    case "notice": {
      return (
        <AccountNoticePage
          notice={next.notice}
          onFinish={finishSignedIn}
          status={next.status}
        />
      );
    }
    case "plans": {
      return (
        <SeePlansPage
          onBack={onBack}
          onFinish={finish}
          onSkip={finishSignedIn}
        />
      );
    }
    case "signed-in": {
      return <SignedInPage onFinish={finish} status={next.status} />;
    }
  }
}

/**
 * Signed in with no plan and no AI of their own: what the free account
 * includes, and the ways to something to chat with. The wait on the website
 * stands in for this page, and closes it once a plan or a trial lands.
 */
function SignedInPage({
  onFinish,
  status,
}: {
  onFinish: () => void;
  status: Status | undefined;
}) {
  const { data: offer } = useQuery(rpcClient.billing.offer.queryOptions());
  const isTrial = offersTrial(status);
  const included = status && includedFeatureList(status);
  const days = offer?.trial?.days;
  const next = isTrial
    ? `try ${APP_NAME}’s AI free${days ? ` for ${String(days)} days` : ""} or use your own`
    : "choose a plan or use your own AI";
  return (
    <CenteredPage
      line={`${included ? `Your free account includes ${included}. ` : ""}To start chatting, ${next}.`}
      title="You’re signed in"
    >
      <div className="flex w-80 max-w-full flex-col gap-2">
        <Button
          className="h-9"
          onClick={() => {
            openPlans(undefined, { isTrial });
          }}
          variant="brand"
        >
          {isTrial ? "Start free trial" : "Choose a plan"}
        </Button>
        <Button className="h-9" onClick={openAddProvider}>
          Use my own AI
        </Button>
        <Button className="h-9" onClick={onFinish} variant="ghost-muted">
          Not now
        </Button>
      </div>
    </CenteredPage>
  );
}

/** A short page after a sign-in, laid out as the wait on the browser is. */
function CenteredPage({
  children,
  line,
  title,
}: {
  children: ReactNode;
  line: string;
  title: string;
}) {
  return (
    <div className="flex flex-col items-center scroll-fade-y overflow-y-auto px-8 pt-10 pb-8 text-center">
      <BrandMark className="size-15" />
      <h1 className="mt-5 font-serif text-[26px]/[34px] font-medium">
        {title}
      </h1>
      <p className="mt-2 mb-6 max-w-90 text-[15px]/[22px] text-pretty text-muted-foreground">
        {line}
      </p>
      {children}
    </div>
  );
}

/**
 * Signed in with no plan: See plans opens the website's plans in the
 * browser, and the wait's dialog stands in for this one until a plan or a
 * trial lands or the person is back without one.
 */
function SeePlansPage({
  onBack,
  onFinish,
  onSkip,
}: {
  onBack?: () => void;
  onFinish: () => void;
  onSkip: () => void;
}) {
  const plans = useInstrumentConnect();
  return (
    <SetupPage
      align="center"
      fit="dialog"
      footer={
        <SetupFooter
          next="none"
          onBack={onBack}
          skip={onBack ? undefined : { label: "Not now", onClick: onSkip }}
        />
      }
      hero={<BrandMark className="size-16" />}
      subtitle={`You’re signed in. Choose a plan on the website to use ${APP_NAME}’s AI models.`}
      title="Choose a plan"
    >
      <div className="mt-8">
        <BrowserHandoffButton
          className="h-10 px-5 text-base"
          onCancel={plans.cancel}
          onStart={() => {
            void plans.start({ plans: true }).then((result) => {
              if (result?.outcome.kind === "ready") {
                onFinish();
              } else if (result?.outcome.kind === "failed") {
                toast.error("Couldn’t open the website", {
                  cause: result.outcome.message,
                });
              }
            });
          }}
          variant="default"
          waiting={plans.waiting}
        >
          See plans
        </BrowserHandoffButton>
      </div>
    </SetupPage>
  );
}

/**
 * Billing's next step for an account no plan can help, in the words a chat's
 * note uses: Update card for a failed payment, Contact support for revoked
 * access.
 */
function AccountNoticePage({
  notice,
  onFinish,
  status,
}: {
  notice: BillingNotice;
  onFinish: () => void;
  status: Status | undefined;
}) {
  const [now] = useState(() => new Date());
  const step = nextStepFor(
    { blocked: "models", notice, otherModelCan: false, status },
    now,
  );
  return (
    <SetupPage
      align="center"
      fit="dialog"
      footer={
        <SetupFooter
          next="none"
          skip={{ label: "Not now", onClick: onFinish }}
        />
      }
      hero={
        <span className="flex size-14 items-center justify-center rounded-2xl bg-muted">
          <WarningIcon className="size-7 text-warning-700 dark:text-warning-300" />
        </span>
      }
      subtitle={step.line}
      title={step.title.replace(/\.$/, "")}
    >
      {step.action && (
        <Button
          className="mt-8 h-10 px-5 text-base"
          onClick={() => {
            if (step.action?.kind === "contact") {
              openReportDialog(contactReport(step.action));
            } else {
              openAccount();
            }
            onFinish();
          }}
        >
          {step.action.label}
        </Button>
      )}
    </SetupPage>
  );
}
