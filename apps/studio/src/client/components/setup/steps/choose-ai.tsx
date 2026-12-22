import { AddProviderFields } from "@/client/components/add-provider/fields";
import {
  ProviderList,
  ProviderSearch,
} from "@/client/components/add-provider/provider-list";
import { ADD_PROVIDER_TITLES } from "@/client/components/add-provider/provider-words";
import {
  type AddedProvider,
  useAddProvider,
} from "@/client/components/add-provider/use-add-provider";
import { useProviderSwitch } from "@/client/components/settings/provider-switch";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { BrandMark } from "@/client/components/brand-mark";
import { BrowserHandoffButton } from "@/client/components/browser-handoff-button";
import { ClaudeSignInCode } from "@/client/components/claude-sign-in-code";
import { StateArrival } from "@/client/components/state-arrival";
import {
  claudeWaitingLine,
  grokWaitingLine,
} from "@/client/components/connect-button";
import { TermsFooter } from "@/client/components/terms-footer";
import { Button } from "@/client/components/ui/button";
import { Spinner } from "@/client/components/ui/spinner";
import {
  useChatGPTConnect,
  useClaudeConnect,
  useGrokConnect,
  useInstrumentConnect,
} from "@/client/hooks/use-connect";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { type ConnectFlow } from "@/client/hooks/use-connect-flow";
import { type OfferCopy, useOfferCopy } from "@/client/hooks/use-offer-copy";
import {
  CONNECT_NAMES,
  CONNECT_PLANS,
  connectPageCopy,
  noCreditsPageCopy,
  type WaitingStage,
  waitingPageCopy,
} from "@/client/lib/connect-copy";
import { websiteWaitCopy } from "@/client/lib/website-wait-copy";
import { rpcClient } from "@/client/rpc/client";
import {
  type ClaimedInvite,
  type ConnectOutcome,
  type ConnectProvider,
} from "@/shared/connect-outcome";
import { type ClientAIProviderConfig } from "@/shared/schemas/provider";
import {
  type AIProviderConfigId,
  type AIProviderType,
  APP_NAME,
} from "@instrument-org/shared";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type ReactNode, useState } from "react";
import { FcGoogle } from "react-icons/fc";

import { noteConnection } from "../last-connection";
import { BrandTile } from "../kit/brand-tile";
import { SetupPageSwitch } from "../kit/setup-page-switch";
import { SetupFooter, SetupPage } from "../kit/setup-page";
import { SetupWebsiteWait } from "../kit/setup-website-wait";
import { SetupRow, SetupRowList } from "../kit/setup-row";
import { previewPage } from "../preview-page";
import { type SetupStepProps } from "../step-props";

type PlanProvider = Exclude<ConnectProvider, "instrument">;

const PLAN_PROVIDERS: PlanProvider[] = ["chatgpt", "claude", "grok"];

/** A page of choosing AI. Kept in the step's own state, never saved. */
export type ChooseAIPage =
  /** Signed in to Instrument with an invite the sign-in claimed. */
  | { invite: ClaimedInvite; kind: "invite" }
  | { kind: "key" }
  /** One provider's own page, where its key goes. */
  | { connectsNow?: boolean; kind: "provider"; type: AIProviderType }
  /** An OpenRouter key just added, on an account with nothing to spend. */
  | { kind: "no-credits"; providerId: AIProviderConfigId }
  | { kind: "outcome"; outcome: ConnectOutcome; provider: ConnectProvider }
  | { kind: "subscriptions" }
  | {
      kind: "waiting";
      /** A Grok code to show before xAI hands one out (a preview). */
      previewCode?: string;
      provider: PlanProvider;
    }
  /** The choices: Google, a subscription or a key. */
  | { kind: "choices" };

/**
 * Every way to bring AI to setup: Google's Instrument account (with its
 * trial), a ChatGPT, Claude or Grok subscription, or an API key, with the
 * wait while a sign-in is in the browser and the page for each answer that
 * isn't ready. Sign-in runs through the shared connect flows and its words
 * come from `connect-copy`; this only draws them. Any sign-in keeps the step
 * on screen (`hold`), so an account that connects and then turns out to have
 * no plan still lands on its answer here. Signed in to Instrument with no
 * plan, Google's place among the choices is See plans, which waits on the
 * website's plans as the sign-in did.
 */
export function ChooseAI({
  hold,
  initial,
  onDone,
}: {
  hold: () => void;
  initial: ChooseAIPage;
  /** A sign-in is ready (or out of usage and kept), or a key was added. */
  onDone: () => void;
}) {
  const flows = {
    chatgpt: useChatGPTConnect({ takesSignedIn: true }),
    claude: useClaudeConnect({ takesSignedIn: true }),
    grok: useGrokConnect({ takesSignedIn: true }),
    instrument: useInstrumentConnect({ takesSignedIn: true }),
  };
  const [page, setPage] = useState<ChooseAIPage>(initial);
  // Signed in to Instrument already: Google and its trial are no longer
  // offered beside the rest, and Google's place goes to the website's plans.
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const signedIn = hasToken === true;
  // Where Back and Cancel return to from a sign-in's wait.
  const [waitedFrom, setWaitedFrom] = useState<ChooseAIPage>(initial);
  const offerCopy = useOfferCopy();
  // Signed in and back from the website with no plan chosen.
  const [passedOnPlan, setPassedOnPlan] = useState(false);

  /** Starts `provider`'s sign-in, or with `plans`, the website's plans. */
  const connect = (provider: ConnectProvider, plans = false) => {
    // One sign-in at a time: the browser has room for one.
    for (const other of Object.keys(flows) as ConnectProvider[]) {
      if (other !== provider) {
        flows[other].cancel();
      }
    }
    hold();
    const from = page.kind === "waiting" ? waitedFrom : page;
    setWaitedFrom(from);
    // Google's wait is drawn on the choices page in place of the choices.
    setPage(
      provider === "instrument"
        ? { kind: "choices" }
        : { kind: "waiting", provider },
    );
    const started =
      provider === "instrument"
        ? flows.instrument.start({ place: "setup", ...(plans && { plans }) })
        : flows[provider].start();
    void started.then((result) => {
      if (!result) {
        return;
      }
      const { outcome } = result;
      if (outcome.kind === "canceled") {
        if (provider === "instrument") {
          // Cancel on the choices page is what cancels it, so the page is
          // already the right one.
          setPassedOnPlan(outcome.signedIn === true);
        } else {
          setPage(from);
        }
      } else if (outcome.kind === "ready" && outcome.invite) {
        noteConnection({ kind: "sign-in", provider });
        setPage({ invite: outcome.invite, kind: "invite" });
      } else if (outcome.kind === "ready") {
        noteConnection({ kind: "sign-in", provider });
        onDone();
      } else {
        setPage({ kind: "outcome", outcome, provider });
      }
    });
  };

  // Where Back returns to from the key page.
  const [keyFrom, setKeyFrom] = useState<ChooseAIPage>(initial);
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const { data: providerConfigs } = useQuery(
    rpcClient.providerConfig.live.list.experimental_liveOptions(),
  );
  const { isOff, isRead: isSwitchRead } = useProviderSwitch();
  // Kept here, so Back from a provider's page finds the list as it was.
  const [providerQuery, setProviderQuery] = useState("");
  const openKey = () => {
    flows.instrument.cancel();
    hold();
    setKeyFrom(page);
    setPage({ kind: "key" });
  };

  const keyWorks = async ({ id, type }: AddedProvider) => {
    if (type === "openrouter" && (await hasNoCredits(id))) {
      setPage({ kind: "no-credits", providerId: id });
      return;
    }
    noteConnection({ kind: "key", providerConfigId: id });
    onDone();
  };

  const leaveWait = (provider: PlanProvider) => {
    flows[provider].cancel();
    setPage(waitedFrom);
  };

  const shown = (): ReactNode => {
    switch (page.kind) {
      case "choices": {
        return (
          <ChoicesPage
            google={flows.instrument}
            onGoogle={() => {
              connect("instrument", signedIn);
            }}
            onKey={openKey}
            onSubscription={() => {
              flows.instrument.cancel();
              setPage({ kind: "subscriptions" });
            }}
            offerCopy={offerCopy}
            passedOnPlan={passedOnPlan}
            signedIn={signedIn}
          />
        );
      }
      case "invite": {
        return <InvitePage invite={page.invite} onContinue={onDone} />;
      }
      case "subscriptions": {
        return (
          <SubscriptionsPage
            offerInstrument={!signedIn}
            onBack={() => {
              setPage({ kind: "choices" });
            }}
            onSignIn={connect}
          />
        );
      }
      case "waiting": {
        const { provider } = page;
        const flow = flows[provider];
        const claudeStatus = flows.claude.status;
        const line =
          flow.phase === "checking"
            ? `Checking your ${CONNECT_NAMES[provider]} subscription`
            : provider === "grok"
              ? grokWaitingLine(flows.grok.userCode ?? page.previewCode)
              : provider === "claude" &&
                  (claudeStatus?.install?.state === "downloading" ||
                    claudeStatus?.finishing)
                ? claudeWaitingLine(claudeStatus)
                : `Waiting for ${CONNECT_NAMES[provider]}…`;
        const stage: WaitingStage =
          provider === "claude" &&
          claudeStatus?.install?.state === "downloading"
            ? "preparing"
            : flow.phase === "checking" ||
                (provider === "claude" && claudeStatus?.finishing)
              ? "back"
              : "browser";
        const claudeLink =
          provider === "claude" &&
          flows.claude.phase === "signing-in" &&
          flows.claude.status?.signingIn
            ? flows.claude.status.signInLink
            : undefined;
        return (
          <WaitingPage
            below={
              claudeLink && (
                <ClaudeSignInCode
                  className="mt-4 w-100 text-center"
                  link={claudeLink}
                />
              )
            }
            line={line}
            onCancel={() => {
              leaveWait(provider);
            }}
            provider={provider}
            stage={stage}
          />
        );
      }
      case "outcome": {
        return (
          <OutcomePage
            flows={flows}
            offerCopy={offerCopy}
            offerInstrument={!signedIn}
            onBack={() => {
              setPage(waitedFrom);
            }}
            onConnect={(provider) => {
              // Signed in already, Google's retry is the website's plans.
              connect(provider, provider === "instrument" && signedIn);
            }}
            onContinue={() => {
              noteConnection({ kind: "sign-in", provider: page.provider });
              onDone();
            }}
            onKey={openKey}
            outcome={page.outcome}
            provider={page.provider}
            signedIn={signedIn}
          />
        );
      }
      case "key": {
        return (
          <KeyPage
            configs={isSwitchRead ? providerConfigs : undefined}
            isOff={isOff}
            onEnabled={keyWorks}
            onBack={() => {
              setPage(keyFrom);
            }}
            onOpen={(type, connectsNow) => {
              setPage({ connectsNow, kind: "provider", type });
            }}
            onQuery={setProviderQuery}
            query={providerQuery}
          />
        );
      }
      case "provider": {
        const provider = providerMetadataMap.get(page.type);
        return (
          provider && (
            <ProviderPage
              connectsNow={page.connectsNow}
              isAddedAlready={
                providerConfigs?.some(({ type }) => type === page.type) ?? false
              }
              key={page.type}
              onAdded={keyWorks}
              onBack={() => {
                setPage({ kind: "key" });
              }}
              onOtherServer={() => {
                setPage({ kind: "provider", type: "openai-compatible" });
              }}
              provider={provider}
            />
          )
        );
      }
      case "no-credits": {
        return (
          <NoCreditsPage
            flows={flows}
            offerCopy={offerCopy}
            offerInstrument={!signedIn}
            onBack={() => {
              setPage({ kind: "key" });
            }}
            onConnect={connect}
            onCredited={() => {
              noteConnection({
                kind: "key",
                providerConfigId: page.providerId,
              });
              onDone();
            }}
            providerId={page.providerId}
          />
        );
      }
    }
  };
  return (
    <SetupPageSwitch depth={PAGE_DEPTH[page.kind]} page={page.kind}>
      {shown()}
    </SetupPageSwitch>
  );
}

/** How far into choosing AI each page is, so going to a shallower one reads as Back. */
const PAGE_DEPTH: Record<ChooseAIPage["kind"], number> = {
  invite: 1,
  key: 1,
  "no-credits": 3,
  provider: 2,
  outcome: 3,
  subscriptions: 1,
  waiting: 2,
  choices: 0,
};

/**
 * How the person brings AI: Instrument's own, a subscription they pay for,
 * or a key. Welcome is on the folder step before it, so this page goes
 * straight to the question. Signed in to Instrument already, Google's button
 * is See plans; signed out, it offers the server's trial when there is one.
 * While the browser has Google or the plans, the page says so in the words
 * the app-wide dialog uses, with only Reopen and Cancel; Cancel brings the
 * choices back. Someone back without a plan is offered their own
 * subscription first.
 */
function ChoicesPage({
  google,
  offerCopy,
  onGoogle,
  onKey,
  onSubscription,
  passedOnPlan,
  signedIn,
}: {
  google: ConnectFlow<void>;
  offerCopy: OfferCopy;
  onGoogle: () => void;
  onKey: () => void;
  onSubscription: () => void;
  passedOnPlan: boolean;
  signedIn: boolean;
}) {
  const { data: status } = useBillingStatus();
  // Until the account's status is read, the trial the server offers stands
  // for whether the website will offer this person one.
  const hasTrial = status
    ? status.trial.state === "available"
    : offerCopy.trialDays !== undefined;
  const wait = google.waiting
    ? websiteWaitCopy(
        signedIn
          ? { stage: "plans", wants: hasTrial ? "trial" : "plan" }
          : { purpose: "models", stage: "google" },
      )
    : undefined;
  const trialDays = signedIn ? undefined : offerCopy.trialDays;
  const subscription = (
    <Button
      className="h-10 w-full text-base"
      key="subscription"
      onClick={onSubscription}
    >
      <span className="flex items-center gap-1.5">
        {PLAN_PROVIDERS.map((provider) => (
          <SubscriptionMark
            className="size-4"
            key={provider}
            provider={provider}
          />
        ))}
      </span>
      {/* copy: neil */}
      Use an existing subscription
    </Button>
  );
  const instrument = (
    <Button className="h-10 w-full text-base" key="google" onClick={onGoogle}>
      {!signedIn && <FcGoogle className="size-4" />}
      {signedIn
        ? "See plans"
        : trialDays === undefined
          ? `Sign in to use ${APP_NAME} AI`
          : `Sign in to try ${APP_NAME} AI free`}
    </Button>
  );
  return (
    <SetupPage
      align="center"
      footer={<TermsFooter className="px-8 pt-5 pb-6" />}
      hero={wait && <BrandMark className="size-16" />}
      // copy: neil
      subtitle={
        wait?.line ??
        `Pick your AI provider to begin. An ${APP_NAME} plan lets you pick models from OpenAI, Anthropic and more, at one affordable price.${trialDays === undefined ? "" : ` Try it free for ${String(trialDays)} days.`}`
      }
      title={wait?.title ?? `Which AI should ${APP_NAME} use?`}
    >
      {wait ? (
        <SetupWebsiteWait onCancel={google.cancel} wait={wait} />
      ) : (
        <>
          <div className="mt-10 flex w-95 max-w-full flex-col gap-3">
            {passedOnPlan
              ? [subscription, instrument]
              : [instrument, subscription]}
          </div>
          <Button
            className="mt-3 h-9 px-5"
            onClick={onKey}
            variant="ghost-muted"
          >
            Or use an API key or local model
          </Button>
        </>
      )}
    </SetupPage>
  );
}

/**
 * The welcome after a sign-in that claimed an invite: who it's from, what it
 * gave, and when that ends. Continue goes on with setup.
 */
function InvitePage({
  invite,
  onContinue,
}: {
  invite: ClaimedInvite;
  onContinue: () => void;
}) {
  const { endsAt, from, name, shownAs } = invite;
  const gift = shownAs
    ? `${shownAs.months === 1 ? "a month" : `${shownAs.months} months`} of ${shownAs.plan.charAt(0).toUpperCase()}${shownAs.plan.slice(1)}`
    : "a free trial";
  const ends = new Date(endsAt).toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
  });
  return (
    <SetupPage
      align="center"
      footer={<SetupFooter back={false} onContinue={onContinue} />}
      hero={<BrandMark className="mb-4" size={96} />}
      subtitle={
        from
          ? `${from} gave you ${gift}. It ends ${ends}.`
          : `You have ${gift}. It ends ${ends}.`
      }
      title={name ? `Welcome, ${name}` : `Welcome to ${APP_NAME}`}
    />
  );
}

function SubscriptionsPage({
  offerInstrument,
  onBack,
  onSignIn,
}: {
  offerInstrument: boolean;
  onBack?: () => void;
  onSignIn: (provider: PlanProvider) => void;
}) {
  return (
    <SetupPage
      footer={<SetupFooter next="none" onBack={onBack} />}
      subtitle={
        offerInstrument
          ? `${APP_NAME} will use it for AI. You’ll sign in on their site, and you’ll have the option to add a free ${APP_NAME} account after that.`
          : `${APP_NAME} will use it for AI. You’ll sign in on their site.`
      }
      title="Which subscription do you have?"
    >
      <SetupRowList className="mt-7">
        {PLAN_PROVIDERS.map((provider) => (
          <SubscriptionRow
            key={provider}
            onSignIn={() => {
              onSignIn(provider);
            }}
            provider={provider}
          />
        ))}
      </SetupRowList>
    </SetupPage>
  );
}

/** A subscription in the list of them: its tile, its paid plans, Sign in. */
function SubscriptionRow({
  onSignIn,
  provider,
}: {
  onSignIn: () => void;
  provider: PlanProvider;
}) {
  return (
    <SetupRow
      end={
        <Button className="w-29" onClick={onSignIn}>
          Sign in
        </Button>
      }
      icon={
        <BrandTile size={40}>
          <SubscriptionMark provider={provider} />
        </BrandTile>
      }
      inList
      line={CONNECT_PLANS[provider]}
      title={CONNECT_NAMES[provider]}
    />
  );
}

/**
 * A subscription's sign-in, from Claude Code getting ready through the browser
 * to its plan being checked, the title and the line under it settling in anew
 * at each stage.
 */
function WaitingPage({
  below,
  line,
  onCancel,
  provider,
  stage,
}: {
  below?: ReactNode;
  line: ReactNode;
  onCancel: () => void;
  provider: PlanProvider;
  stage: WaitingStage;
}) {
  const copy = waitingPageCopy(provider, stage);
  return (
    <SetupPage
      align="center"
      footer={<SetupFooter next="off" onBack={onCancel} />}
      hero={
        <BrandTile>
          <SubscriptionMark provider={provider} />
        </BrandTile>
      }
      subtitle={
        <StateArrival as="span" className="block" ring={false} state={stage}>
          {copy.subtitle}
        </StateArrival>
      }
      title={
        <StateArrival as="span" className="block" ring={false} state={stage}>
          {copy.title}
        </StateArrival>
      }
    >
      <div className="mt-8 flex max-w-130 items-center gap-3 text-sm text-muted-foreground">
        <Spinner className="size-4 shrink-0" delay={0} />
        <span data-waiting-line>{line}</span>
        <Button className="h-7.5 px-4 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {below}
    </SetupPage>
  );
}

/**
 * How a sign-in ended when it isn't ready: the sign-in.s mark with what went
 * wrong, the shared words, a row for each other choice still open, and links
 * to a key and to trying again. Out of usage keeps the account and goes on.
 */
function OutcomePage({
  flows,
  offerCopy,
  offerInstrument,
  onBack,
  onConnect,
  onContinue,
  onKey,
  outcome,
  provider,
  signedIn,
}: {
  flows: Record<ConnectProvider, ConnectFlow<void>>;
  offerCopy: OfferCopy;
  offerInstrument: boolean;
  onBack: () => void;
  onConnect: (provider: ConnectProvider) => void;
  onContinue: () => void;
  onKey: () => void;
  outcome: ConnectOutcome;
  provider: ConnectProvider;
  /** Signed in to Instrument, so Google's retry is the website's plans. */
  signedIn: boolean;
}) {
  const copy = connectPageCopy(outcome, provider);
  const isOutOfUsage = outcome.kind === "out-of-usage";
  const retry =
    outcome.kind === "no-plan"
      ? `I’ve upgraded. Try ${CONNECT_NAMES[provider]} again`
      : outcome.kind === "out-of-usage" || outcome.kind === "sign-up-refused"
        ? undefined
        : provider === "instrument" && signedIn
          ? "See plans again"
          : `Try ${provider === "instrument" ? "Google" : CONNECT_NAMES[provider]} again`;
  return (
    <SetupPage
      align="center"
      footer={
        <SetupFooter
          next={isOutOfUsage ? "quiet" : "none"}
          onBack={onBack}
          onContinue={onContinue}
        />
      }
      hero={
        <BrandTile
          badge={
            isOutOfUsage ? (
              <ClockIcon weight="bold" />
            ) : (
              <WarningIcon weight="bold" />
            )
          }
          isBare={provider === "instrument"}
        >
          {provider === "instrument" ? (
            <BrandMark className="size-16" />
          ) : (
            <SubscriptionMark provider={provider} />
          )}
        </BrandTile>
      }
      subtitle={copy?.subtitle}
      title={copy?.title}
    >
      <OtherChoices
        flows={flows}
        instrumentLabel={outcome.kind === "no-plan" ? "Learn more" : undefined}
        offerCopy={offerCopy}
        offerInstrument={offerInstrument && provider !== "instrument"}
        onConnect={onConnect}
        providers={PLAN_PROVIDERS.filter((other) => other !== provider)}
      />
      <OutcomeLinks
        keyLabel="Use your own API key"
        onKey={onKey}
        retry={
          retry
            ? {
                label: retry,
                onClick: () => {
                  onConnect(provider);
                },
              }
            : undefined
        }
      />
    </SetupPage>
  );
}

/**
 * An OpenRouter key whose account has nothing to spend: every other choice,
 * another key, and a check again once credits are added.
 */
function NoCreditsPage({
  flows,
  offerCopy,
  offerInstrument,
  onBack,
  onConnect,
  onCredited,
  providerId,
}: {
  flows: Record<ConnectProvider, ConnectFlow<void>>;
  offerCopy: OfferCopy;
  offerInstrument: boolean;
  /** Back to the key page, also "Use a different API key". */
  onBack: () => void;
  onConnect: (provider: ConnectProvider) => void;
  onCredited: () => void;
  providerId: AIProviderConfigId;
}) {
  const [check, setCheck] = useState<"checking" | "idle" | "still-none">(
    "idle",
  );
  const noCreditsCopy = noCreditsPageCopy();
  const checkAgain = async () => {
    setCheck("checking");
    if (await hasNoCredits(providerId)) {
      setCheck("still-none");
    } else {
      onCredited();
    }
  };
  return (
    <SetupPage
      align="center"
      footer={<SetupFooter next="none" onBack={onBack} />}
      hero={
        <BrandTile badge={<WarningIcon weight="bold" />}>
          <AIProviderIcon colored type="openrouter" />
        </BrandTile>
      }
      subtitle={noCreditsCopy.subtitle}
      title={noCreditsCopy.title}
    >
      <OtherChoices
        flows={flows}
        offerCopy={offerCopy}
        offerInstrument={offerInstrument}
        onConnect={onConnect}
        providers={PLAN_PROVIDERS}
      />
      <OutcomeLinks
        keyLabel="Use a different API key"
        onKey={onBack}
        retry={{
          busy: check === "checking",
          label: "I’ve added credits. Try again",
          onClick: () => {
            void checkAgain();
          },
        }}
      />
      {check === "still-none" && (
        <p className="mt-2 text-sm text-muted-foreground">
          OpenRouter still shows no credits. It can take a minute for new ones
          to show up.
        </p>
      )}
    </SetupPage>
  );
}

/**
 * The choices still open, as rows in one card: Instrument with its trial
 * when the offer has one (and this account isn't signed in yet), then each
 * subscription.
 */
function OtherChoices({
  flows,
  instrumentLabel,
  offerCopy,
  offerInstrument,
  onConnect,
  providers,
}: {
  flows: Record<ConnectProvider, ConnectFlow<void>>;
  /** What Instrument's button says while a trial can start. */
  instrumentLabel?: string;
  offerCopy: OfferCopy;
  offerInstrument: boolean;
  onConnect: (provider: ConnectProvider) => void;
  providers: PlanProvider[];
}) {
  return (
    <SetupRowList className="mt-8">
      {offerInstrument && (
        <SetupRow
          end={
            <BrowserHandoffButton
              className="px-5"
              onCancel={flows.instrument.cancel}
              onStart={() => {
                onConnect("instrument");
              }}
              variant="brand"
              waiting={flows.instrument.waiting}
            >
              {offerCopy.isTrial
                ? (instrumentLabel ?? offerCopy.action)
                : offerCopy.action}
            </BrowserHandoffButton>
          }
          icon={<BrandMark className="size-12 shrink-0" />}
          inList
          line={offerCopy.line}
          title={offerCopy.title}
        />
      )}
      {providers.map((provider) => (
        <SubscriptionRow
          key={provider}
          onSignIn={() => {
            onConnect(provider);
          }}
          provider={provider}
        />
      ))}
    </SetupRowList>
  );
}

/** Under the rows: another key, and trying the same sign-in again. */
function OutcomeLinks({
  keyLabel,
  onKey,
  retry,
}: {
  keyLabel: string;
  onKey: () => void;
  retry?: { busy?: boolean; label: string; onClick: () => void };
}) {
  return (
    <div className="mt-4 flex items-center text-muted-foreground">
      <Button className="h-9 px-5" onClick={onKey} variant="ghost-muted">
        {keyLabel}
      </Button>
      {retry && (
        <>
          <span aria-hidden className="text-sm text-gray-400">
            ·
          </span>
          <Button
            className="h-9 px-5"
            disabled={retry.busy}
            onClick={retry.onClick}
            variant="ghost-muted"
          >
            {retry.busy ? <Spinner delay={0} /> : <ArrowClockwiseIcon />}
            {retry.label}
          </Button>
        </>
      )}
    </div>
  );
}

/** Whether an OpenRouter config's key has nothing left to spend. */
async function hasNoCredits(providerId: AIProviderConfigId) {
  const result = await rpcClient.providerConfig.credits
    .call({ id: providerId })
    .catch(() => undefined);
  return result !== undefined && result.credits.remaining <= 0;
}

/**
 * The key choice: the providers the Add a provider sheet lists, without the
 * subscriptions the page before offers. Each opens its own page.
 */
function KeyPage({
  configs,
  isOff,
  onBack,
  onEnabled,
  onOpen,
  onQuery,
  query,
}: {
  /** The keys and servers added already, once read. */
  configs: ClientAIProviderConfig[] | undefined;
  isOff: (id: string) => boolean;
  onBack: () => void;
  onEnabled: (enabled: AddedProvider) => Promise<void>;
  onOpen: (type: AIProviderType, connectsNow: boolean) => void;
  onQuery: (query: string) => void;
  query: string;
}) {
  return (
    <SetupPage
      footer={<SetupFooter next="none" onBack={onBack} />}
      scrolls="content"
      subtitle="Use your own key from an AI company, or a model running on your computer."
      title={ADD_PROVIDER_TITLES.chat}
    >
      <div className="mt-6 flex min-h-0 w-130 max-w-full flex-1 flex-col">
        <ProviderSearch onChange={onQuery} value={query} />
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto scroll-fade-y px-1 pb-1">
          {configs && (
            <ProviderList
              configs={configs}
              isOff={isOff}
              onEnabled={onEnabled}
              onConnect={(type) => {
                onOpen(type, true);
              }}
              onOpen={(type) => {
                onOpen(type, false);
              }}
              query={query}
            />
          )}
        </div>
      </div>
    </SetupPage>
  );
}

/**
 * One provider's own page: its key, or its address, with OpenRouter's browser
 * connect inside it. One the provider accepts ends the step, unless it's an
 * OpenRouter key on an account with no credits.
 */
function ProviderPage({
  onBack,
  onOtherServer,
  ...adding
}: Parameters<typeof useAddProvider>[0] & {
  onBack: () => void;
  onOtherServer: () => void;
}) {
  const page = useAddProvider(adding);
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void page.add();
      }}
    >
      <SetupPage
        footer={
          <SetupFooter
            label={page.isBusy ? "Checking…" : "Continue"}
            next={page.isPasting ? (page.isReady ? "primary" : "off") : "none"}
            onBack={onBack}
            pending={page.isBusy}
            submits
          />
        }
        hero={
          <BrandTile>
            <AIProviderIcon colored type={adding.provider.type} />
          </BrandTile>
        }
        subtitle={page.line}
        title={page.title}
      >
        <div className="w-120 max-w-full pb-1">
          <AddProviderFields onOtherServer={onOtherServer} page={page} />
        </div>
      </SetupPage>
    </form>
  );
}

const SUBSCRIPTION_TYPES = {
  chatgpt: "chatgpt-account",
  claude: "claude-account",
  grok: "grok-account",
} as const;

/** A subscription's mark, in its brand's colors where it has them. */
export function SubscriptionMark({
  className,
  provider,
}: {
  className?: string;
  provider: PlanProvider;
}) {
  return (
    <AIProviderIcon
      className={className}
      colored
      type={SUBSCRIPTION_TYPES[provider]}
    />
  );
}

/**
 * Setup's step for choosing AI: Google, a subscription or a key. Done once
 * one is ready; an account with no plan stays here on its answer.
 */
export function ChooseAIStep({ hold, onContinue }: SetupStepProps) {
  return (
    <ChooseAI
      hold={hold}
      initial={previewPage<ChooseAIPage>("choose-ai") ?? { kind: "choices" }}
      onDone={onContinue}
    />
  );
}
