import { type MediaKind } from "@/client/lib/media-kind";
import { APP_NAME } from "@instrument-org/shared";
import { AddProviderForm } from "@/client/components/add-provider/form";
import { BrandMark } from "@/client/components/brand-mark";
import { BrowserHandoffButton } from "@/client/components/browser-handoff-button";
import { ClaudeSignInCode } from "@/client/components/claude-sign-in-code";
import {
  ConnectIcon,
  claudeWaitingLine,
  grokWaitingLine,
} from "@/client/components/connect-button";
import { type LastConnection } from "@/client/components/setup/last-connection";
import { Button } from "@/client/components/ui/button";
import { openSettings } from "@/client/atoms/settings-modal";
import { providerMetadataAtom } from "@/client/atoms/provider-metadata";
import { Spinner } from "@/client/components/ui/spinner";
import {
  useChatGPTConnect,
  useClaudeConnect,
  useGrokConnect,
  useInstrumentConnect,
} from "@/client/hooks/use-connect";
import {
  type ConnectFlow,
  type ConnectResult,
} from "@/client/hooks/use-connect-flow";
import {
  type PlanProvider,
  useConnectedPlans,
} from "@/client/hooks/use-connected-plans";
import { type OfferCopy, useOfferCopy } from "@/client/hooks/use-offer-copy";
import {
  CONNECT_NAMES,
  CONNECT_PLANS,
  connectPageCopy,
  waitingPageCopy,
} from "@/client/lib/connect-copy";
import { showConnectToast } from "@/client/lib/connect-toast";
import {
  MAIN_MODEL_TITLE,
  MainModelList,
  useMainModelChoice,
} from "@/client/components/setup/steps/model";
import { rpcClient } from "@/client/rpc/client";
import {
  type ConnectOutcome,
  type ConnectProvider,
} from "@/shared/connect-outcome";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { KeyIcon } from "@phosphor-icons/react/Key";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type AIProviderConfigId } from "@instrument-org/shared";
import { type ReactNode, useState } from "react";

const PLAN_PROVIDERS: PlanProvider[] = ["chatgpt", "claude", "grok"];
/** The subscriptions that make images and videos: a Grok account's do, ChatGPT's and Claude's don't. */
const MEDIA_PLAN_PROVIDERS: PlanProvider[] = ["grok"];

type View =
  | { kind: "answer"; outcome: ConnectOutcome; provider: ConnectProvider }
  | { kind: "key" }
  | { kind: "list" }
  /** A provider connected or a key was added: its main model, as setup asks it. */
  | { kind: "model"; connection?: LastConnection };

/**
 * The Add a provider sheet: the paid subscriptions people bring (ChatGPT,
 * Claude, Grok) and an API key, with the ones already connected marked.
 * Each plan connects right in its row, through the same flow as setup; an
 * answer other than ready takes the sheet over, in setup's words, with the
 * other providers beside it and a way to try again. Signed out of Instrument,
 * its free trial is offered too, and its Google sign-in hands the account
 * to what comes next (`onInstrumentSignedIn`). Once a plan connects, or a
 * key is added, the sheet asks for the main model the way setup does, which
 * is where the default for new chats changes. For the image model or the
 * video model (`makes`) it offers only the providers that make them (so no
 * free trial for videos), and one connected or added completes it at once.
 */
export function AddProviderSheet({
  makes,
  onBack,
  onComplete,
  onDone,
  onInstrumentSignedIn,
}: {
  /** Only the providers that make these, with no main model step after. */
  makes?: MediaKind;
  /** Back to what opened the sheet, beside Done. */
  onBack?: () => void;
  /** A provider connected, or a key was added. */
  onComplete: () => void;
  /** Closed without adding one. */
  onDone: () => void;
  /** Signed in to Instrument with Google. */
  onInstrumentSignedIn: (result: ConnectResult) => void;
}) {
  const flows = {
    chatgpt: useChatGPTConnect({ takesSignedIn: true }),
    claude: useClaudeConnect({ takesSignedIn: true }),
    grok: useGrokConnect({ takesSignedIn: true }),
    instrument: useInstrumentConnect({ takesSignedIn: true }),
  };
  const connected = useConnectedPlans();
  const connections = useConnections();
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: providerConfigs } = useQuery(
    rpcClient.providerConfig.live.list.experimental_liveOptions(),
  );
  // What Instrument's row says, from the snapshot the build shipped with until
  // the server answers (`billing-offer-snapshot.ts`).
  const offerCopy = useOfferCopy({ enabled: hasToken === false });
  // The rows wait for what this computer knows, so they appear once rather
  // than a row at a time, or as one provider and then another.
  const rowsReady =
    connected !== undefined &&
    providerConfigs !== undefined &&
    hasToken !== undefined;
  const [view, setView] = useState<View>({ kind: "list" });
  const planProviders = makes ? MEDIA_PLAN_PROVIDERS : PLAN_PROVIDERS;
  // The keys from before the key page, so the one the form adds is the new one.
  const [knownKeys, setKnownKeys] = useState<Set<AIProviderConfigId>>();
  const keyAdded = async () => {
    const list = await rpcClient.providerConfig.list
      .call({})
      .catch(() => undefined);
    if (makes) {
      onComplete();
      return;
    }
    const fresh = list?.find((config) => !knownKeys?.has(config.id));
    setView({
      kind: "model",
      connection: fresh && { kind: "key", providerConfigId: fresh.id },
    });
  };
  const openKey = () => {
    setKnownKeys(new Set(providerConfigs?.map((config) => config.id)));
    setView({ kind: "key" });
  };

  const settle = (provider: ConnectProvider, result: ConnectResult) => {
    const { outcome } = result;
    if (outcome.kind === "canceled") {
      return;
    }
    if (outcome.kind === "ready" && provider === "instrument") {
      onInstrumentSignedIn(result);
      return;
    }
    if (outcome.kind === "ready") {
      showConnectToast(result, provider);
      if (makes) {
        onComplete();
        return;
      }
      setView({ kind: "model", connection: { kind: "sign-in", provider } });
      return;
    }
    setView({ kind: "answer", outcome, provider });
  };
  const connect = (provider: ConnectProvider) => {
    // One sign-in at a time: the browser has room for one.
    for (const other of Object.keys(flows) as ConnectProvider[]) {
      if (other !== provider) {
        flows[other].cancel();
      }
    }
    void flows[provider].start().then((result) => {
      if (result) {
        settle(provider, result);
      }
    });
  };

  const rowFor = (provider: ConnectProvider, title?: string) => (
    <ConnectRow
      connectedAs={
        provider !== "instrument" && connected?.[provider]
          ? (connections.plans[provider] ?? "Connected")
          : undefined
      }
      flow={flows[provider]}
      offerCopy={offerCopy}
      key={provider}
      onCancel={flows[provider].cancel}
      onStart={() => {
        connect(provider);
      }}
      provider={provider}
      title={title}
      waitingLine={waitingLineFor(provider, flows)}
      below={
        provider === "claude" &&
        flows.claude.phase === "signing-in" &&
        flows.claude.status?.signingIn &&
        flows.claude.status.signInLink && (
          <ClaudeSignInCode
            className="mt-2 pl-11"
            link={flows.claude.status.signInLink}
          />
        )
      }
    />
  );
  // Instrument's plans make images and no videos.
  const offersInstrument = makes !== "video";
  const trialRow =
    offersInstrument && hasToken === false && rowFor("instrument");

  if (view.kind === "model") {
    return <ModelView connection={view.connection} onDone={onComplete} />;
  }

  // Back from the browser while the plan is checked: the sheet waits with
  // it, as setup does, rather than leaving the wait to one line in a row.
  const returning = PLAN_PROVIDERS.find(
    (provider) =>
      flows[provider].phase === "checking" ||
      (provider === "claude" &&
        flows.claude.phase === "signing-in" &&
        flows.claude.status?.finishing),
  );
  if (returning) {
    return (
      <ReturningView
        line={waitingLineFor(returning, flows)}
        onCancel={flows[returning].cancel}
        provider={returning}
      />
    );
  }

  if (view.kind === "key") {
    return (
      <div className="px-8 pt-8 pb-8">
        <AddProviderForm
          makes={makes}
          onBack={() => {
            setView({ kind: "list" });
          }}
          onSuccess={() => {
            void keyAdded();
          }}
          providers={providerConfigs ?? []}
          submitLabel="Add"
        />
      </div>
    );
  }

  if (view.kind === "answer") {
    const copy = connectPageCopy(view.outcome, view.provider);
    const retrying = flows[view.provider];
    return (
      <SheetFrame
        footer={
          <>
            <Button
              onClick={() => {
                setView({ kind: "list" });
              }}
              variant="ghost"
            >
              Back
            </Button>
            <BrowserHandoffButton
              onCancel={retrying.cancel}
              onStart={() => {
                connect(view.provider);
              }}
              waiting={retrying.waiting}
            >
              Try {CONNECT_NAMES[view.provider]} again
            </BrowserHandoffButton>
          </>
        }
      >
        <div className="flex flex-col items-center text-center">
          <AnswerMark outcome={view.outcome} provider={view.provider} />
          <h2 className="font-serif text-[22px] font-medium text-foreground">
            {copy?.title}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {retrying.waiting
              ? waitingLineFor(view.provider, flows)
              : copy?.subtitle}
          </p>
        </div>
        <div className="mt-6 w-full space-y-2">
          {planProviders
            .filter((provider) => provider !== view.provider)
            .map((provider) =>
              rowFor(provider, `Use ${CONNECT_NAMES[provider]} instead`),
            )}
          {view.provider !== "instrument" && trialRow}
          <KeyRow
            makes={makes}
            keyNames={connections.keyNames}
            onAdd={openKey}
          />
        </div>
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      footer={
        <>
          {onBack && (
            <Button onClick={onBack} variant="ghost">
              Back
            </Button>
          )}
          <Button onClick={onDone} variant="outline">
            Done
          </Button>
        </>
      }
    >
      <h2 className="font-serif text-[22px] font-medium text-foreground">
        Add an AI provider
      </h2>
      <p
        className="mt-1 text-sm text-muted-foreground"
        hidden={!offersInstrument}
      >
        {/* copy: neil */}
        Use {APP_NAME}’s AI, or bring your own paid AI subscription or API key.
      </p>
      {!offersInstrument && (
        <p className="mt-1 text-sm text-muted-foreground">
          {/* copy: jeremy */}
          Bring your own paid AI subscription or API key.
        </p>
      )}
      {rowsReady && (
        <>
          <div className="mt-6 space-y-2">
            {trialRow}
            {planProviders.map((provider) => rowFor(provider))}
            <KeyRow
              makes={makes}
              keyNames={connections.keyNames}
              onAdd={openKey}
            />
          </div>
        </>
      )}
    </SheetFrame>
  );
}

/**
 * Setup's main model step in the sheet: the same list and line, with Skip
 * leaving the default where it is and Done making the one picked the
 * default for new chats.
 */
function ModelView({
  connection,
  onDone,
}: {
  /** What was just connected, whose models the list holds to. */
  connection?: LastConnection;
  onDone: () => void;
}) {
  const choice = useMainModelChoice(connection);
  return (
    <SheetFrame
      footer={
        <>
          <Button onClick={onDone} variant="ghost">
            Skip
          </Button>
          <Button
            disabled={choice.isLoading || choice.isSaving}
            onClick={() => {
              choice.save(onDone);
            }}
            variant="brand"
          >
            {choice.doneLabel("Done")}
          </Button>
        </>
      }
    >
      <h2 className="font-serif text-[22px] font-medium text-foreground">
        {MAIN_MODEL_TITLE}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{choice.subtitle}</p>
      <MainModelList choice={choice} className="mt-6" />
    </SheetFrame>
  );
}

/** Signed in and back from the browser, while the plan is checked. */
function ReturningView({
  line,
  onCancel,
  provider,
}: {
  line: ReactNode;
  onCancel: () => void;
  provider: PlanProvider;
}) {
  const copy = waitingPageCopy(provider, "back");
  return (
    <SheetFrame
      footer={
        <Button onClick={onCancel} variant="ghost">
          Cancel
        </Button>
      }
    >
      <div className="flex flex-col items-center py-6 text-center">
        <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted">
          <ConnectIcon className="size-7" provider={provider} />
        </div>
        <h2 className="font-serif text-[22px] font-medium text-foreground">
          {copy.title}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">{copy.subtitle}</p>
        <div className="mt-6 flex items-center gap-3 text-sm text-muted-foreground">
          <Spinner className="size-4 shrink-0" delay={0} />
          <span data-waiting-line>{line}</span>
        </div>
      </div>
    </SheetFrame>
  );
}

/**
 * What is connected already, for the rows to say: each plan's account (its
 * email, or how many when there are several) and the names of the keys.
 * Changing any of them is Settings' job, which each row's Manage opens.
 */
function useConnections() {
  const { data: chatgpt } = useQuery(
    rpcClient.chatgptAccount.live.status.experimental_liveOptions(),
  );
  const { data: claude } = useQuery(
    rpcClient.claudeAccount.live.status.experimental_liveOptions(),
  );
  const { data: grok } = useQuery(
    rpcClient.grokAccount.live.status.experimental_liveOptions(),
  );
  const { data: keys } = useQuery(
    rpcClient.providerConfig.live.list.experimental_liveOptions(),
  );
  const { providerMetadataMap } = useAtomValue(providerMetadataAtom);
  const accountsLine = (
    accounts: { email?: string | null; label: string; state: string }[],
  ) => {
    const signedIn = accounts.filter(
      (account) => account.state === "signed-in",
    );
    if (signedIn.length > 1) {
      return `${signedIn.length} accounts connected`;
    }
    const only = signedIn[0];
    return only && `Connected as ${only.email ?? only.label}`;
  };
  const plans: Record<PlanProvider, string | undefined> = {
    chatgpt: accountsLine(chatgpt?.accounts ?? []),
    claude:
      claude?.kind === "signed-in"
        ? claude.email
          ? `Connected as ${claude.email}`
          : "Connected"
        : undefined,
    grok: accountsLine(grok?.accounts ?? []),
  };
  const keyNames = (keys ?? []).map(
    (config) =>
      config.displayName ||
      providerMetadataMap.get(config.type)?.name ||
      config.type,
  );
  return { keyNames, plans };
}

function SheetFrame({
  children,
  footer,
}: {
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex flex-1 flex-col px-8 pt-8 pb-6">{children}</div>
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-t border-border px-6 [&>:only-child]:ml-auto">
        {footer}
      </div>
    </div>
  );
}

/** One provider: its mark and plans, and Continue, Manage, or the wait. */
function ConnectRow({
  below,
  connectedAs,
  flow,
  offerCopy,
  onCancel,
  onStart,
  provider,
  title,
  waitingLine,
}: {
  below?: ReactNode;
  /** The connected account, in place of the plans, as "Connected as …". */
  connectedAs?: string;
  flow: ConnectFlow<void>;
  /** What Instrument's own row says. */
  offerCopy: OfferCopy;
  onCancel: () => void;
  onStart: () => void;
  provider: ConnectProvider;
  /** In place of the provider's own name, as "Use Claude instead". */
  title?: string;
  waitingLine: ReactNode;
}) {
  const isInstrument = provider === "instrument";
  return (
    <div
      className="rounded-xl border border-border bg-card px-4 py-3"
      data-connect-row={provider}
    >
      <div className="flex items-center gap-3">
        <div className="flex size-8 shrink-0 items-center justify-center">
          {isInstrument ? (
            <BrandMark className="size-8" />
          ) : (
            <ConnectIcon className="size-5" provider={provider} />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-foreground">
            {title ??
              (isInstrument ? offerCopy.title : CONNECT_NAMES[provider])}
          </p>
          {connectedAs ? (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <CheckCircleIcon
                className="size-3.5 shrink-0 text-brand-600 dark:text-brand-400"
                weight="fill"
              />
              <span className="truncate">{connectedAs}</span>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {flow.waiting
                ? waitingLine
                : isInstrument
                  ? offerCopy.line
                  : CONNECT_PLANS[provider]}
            </p>
          )}
        </div>
        {connectedAs ? (
          <ManageButton />
        ) : (
          <BrowserHandoffButton
            className="shrink-0"
            onCancel={onCancel}
            onStart={onStart}
            size="sm"
            variant={isInstrument ? "default" : "outline"}
            waiting={flow.waiting}
          >
            Continue
          </BrowserHandoffButton>
        )}
      </div>
      {below}
    </div>
  );
}

/** Settings › Providers, where what is connected is changed. */
function ManageButton() {
  return (
    <Button
      className="shrink-0"
      onClick={() => {
        openSettings({ tab: "Providers" });
      }}
      size="sm"
      variant="ghost"
    >
      Manage
    </Button>
  );
}

const keyList = new Intl.ListFormat("en", {
  style: "long",
  type: "conjunction",
});

function KeyRow({
  makes,
  keyNames,
  onAdd,
}: {
  /** Names only providers whose keys make these. */
  makes: MediaKind | undefined;
  /** The keys added already, by provider name. */
  keyNames: string[];
  onAdd: () => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex size-8 shrink-0 items-center justify-center">
        <KeyIcon className="size-5 text-muted-foreground" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">An API key</p>
        {keyNames.length > 0 ? (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <CheckCircleIcon
              className="size-3.5 shrink-0 text-brand-600 dark:text-brand-400"
              weight="fill"
            />
            <span className="truncate">
              {`${keyList.format([...new Set(keyNames)])} added`}
            </span>
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            {makes === "image"
              ? "OpenAI, Google, OpenRouter and more"
              : makes === "video"
                ? "Google, OpenRouter, xAI and more"
                : "Anthropic, OpenAI, OpenRouter and more"}
          </p>
        )}
      </div>
      {keyNames.length > 0 && <ManageButton />}
      <Button className="shrink-0" onClick={onAdd} size="sm" variant="outline">
        Add key
      </Button>
    </div>
  );
}

/**
 * The provider's mark, badged with what the answer is about, as setup's own
 * answer pages show it (`BrandTile`).
 */
function AnswerMark({
  outcome,
  provider,
}: {
  outcome: ConnectOutcome;
  provider: ConnectProvider;
}) {
  const Badge = outcome.kind === "out-of-usage" ? ClockIcon : WarningIcon;
  return (
    <div className="relative mb-4 flex size-14 items-center justify-center rounded-2xl border bg-card shadow-xs">
      <ConnectIcon className="size-7" provider={provider} />
      <span className="absolute -right-1.5 -bottom-1.5 flex size-6 items-center justify-center rounded-full bg-warning-100 text-warning-700 shadow-(--shadow-badge) ring-1 ring-background">
        <Badge className="size-3" weight="bold" />
      </span>
    </div>
  );
}

function waitingLineFor(
  provider: ConnectProvider,
  flows: {
    claude: ReturnType<typeof useClaudeConnect>;
    grok: ReturnType<typeof useGrokConnect>;
  } & Record<ConnectProvider, ConnectFlow<void>>,
): ReactNode {
  const flow = flows[provider];
  if (flow.phase === "checking") {
    return `Checking your ${CONNECT_NAMES[provider]} subscription`;
  }
  switch (provider) {
    case "claude": {
      return claudeWaitingLine(flows.claude.status);
    }
    case "grok": {
      return grokWaitingLine(flows.grok.userCode);
    }
    case "chatgpt": {
      return "Finish signing in with ChatGPT in your browser";
    }
    case "instrument": {
      return "Finish signing in with Google in your browser";
    }
  }
}
