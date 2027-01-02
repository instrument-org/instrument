import { Fold } from "@/client/components/ui/fold";
import { useModelList } from "@/client/hooks/use-model-list";
import {
  type AIGatewayModel,
  type AIGatewayModelURI,
  isLocalConnection,
} from "@instrument-org/ai-gateway/client";
import {
  APP_NAME,
  isConnectFailureMessage,
  OUR_MODELS,
} from "@instrument-org/shared";
import {
  type ChatId,
  describeMessageError,
  isRestartedOn,
  saysCreditsSpent,
  type SessionMessage,
} from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PauseCircleIcon } from "@phosphor-icons/react/PauseCircle";
import { WifiSlashIcon } from "@phosphor-icons/react/WifiSlash";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  SIGN_IN_ACCOUNT_NAMES,
  type SignInAccountType,
} from "@/shared/notices";

import { openReportDialog } from "../atoms/report-dialog";
import { openLogin } from "@/client/atoms/login-modal";
import { manageProvider } from "@/client/atoms/manage-provider-modal";
import { useOpenSettings } from "./window/use-open-settings";
import {
  type OnlineRetry,
  useRetryWhenOnline,
} from "../hooks/use-retry-when-online";
import { useOpenExternalLink } from "../hooks/use-open-external-link";
import { useOpenPageBeside } from "../hooks/use-open-usage-page";
import { type PlanProvider } from "../hooks/use-connected-plans";
import { SignInButton, SignInWaitingLine } from "./window/sign-in-button";
import { usePlanConnect } from "./window/use-plan-connect";
import { stopLineText } from "../lib/billing";
import {
  parsePlatformApiError,
  requiresAutoModelRecovery,
} from "../lib/parse-platform-api-error";
import { readModelStatus } from "../lib/model-status";
import { accountLabel, accountLine } from "../lib/sign-in-accounts";
import { useSignInAccounts } from "../hooks/use-sign-in-accounts";
import { feedbackReport } from "../lib/problem-reports";
import { planAccountStop, planAccountStopLine } from "../lib/plan-account-stop";
import { cn, osConventions } from "../lib/utils";
import { rpcClient } from "../rpc/client";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxBody,
  ChatBoxHead,
  ChatBoxLine,
} from "./chat-box";
import { AnimatePresence } from "motion/react";
import { FadesInPlace } from "./transcript/card-motion";
import { ChatLineIcon } from "./chat-line";
import { CopyButton } from "./copy-button";
import { chatListOptions } from "./window/chat-list-query";
import { Button } from "./ui/button";
import { WarningMark } from "./warning-mark";
import { Spinner } from "./ui/spinner";

interface ErrorAction {
  label: string;
  onClick: () => void;
}

type MessageErrorData = NonNullable<
  SessionMessage.Assistant["metadata"]["error"]
>;

interface MessageErrorProps {
  /** The chat a report about the error sends along. */
  chatId: ChatId;
  /** What `errorOutcomeOf` decided it draws; a card when nothing says otherwise. */
  draws?: "card" | "cut-off" | "nothing" | "online-retry";
  isAgentRunning: boolean;
  /** The bar over the reply box says the app closed on it, so the cut-off line does not. */
  isCutOffInBar?: boolean;
  isLastMessage: boolean;
  /** Last, or above a retry that hasn't said anything yet (`isLatestAttempt`). */
  isLatestAttempt?: boolean;
  message: SessionMessage.Assistant;
  /** Opens the chat's model picker; the card offers no Change model without it. */
  onChooseModel?: () => void;
  /** Retries the pending request with another model; the card offers no switch without it. */
  onModelChange?: (modelURI: AIGatewayModelURI.Type) => void;
  /** Sends the last message again; the card offers no retry without it. */
  onRunAgain?: RunAgain;
}

/** Runs the turn again; with `ifIdle`, only if nothing is running in its session. */
export type RunAgain = (options?: { ifIdle: boolean }) => void;

/** The action the sign-in's own button stands for. */
const SIGN_IN = "sign-in";

const PLAN_OF = {
  "chatgpt-account": "chatgpt",
  "claude-account": "claude",
  "grok-account": "grok",
} as const satisfies Record<SignInAccountType, PlanProvider>;

/**
 * A turn that ended in an error, said in our words with the way forward
 * beside it.
 *
 * Three layers, each asked for by the one before it. The card says what
 * happened and what to do, in a sentence of ours and the one or two actions
 * that fix it. Under Details, and only for someone entitled to read it, is the
 * provider's own account: the status, the request, the body it sent back,
 * whole and copyable, because that is what a person pastes into a support
 * thread. Nothing is clipped to a scrolling box inside the card; a body long
 * enough to need one is read by copying it.
 *
 * An error the session has already moved past is kept to its one-line
 * summary, since the turn after it is what the reader is following.
 */
export function MessageError({
  chatId,
  draws = "card",
  isAgentRunning,
  isCutOffInBar = false,
  isLastMessage,
  isLatestAttempt = isLastMessage,
  message,
  onChooseModel,
  onModelChange,
  onRunAgain,
}: MessageErrorProps) {
  const error = message.metadata.error;
  const { data: modelsData } = useModelList();
  const accounts = useSignInAccounts();
  const [showDetails, setShowDetails] = useState(false);
  const [expandedPast, setExpandedPast] = useState(false);
  const [reportSent, setReportSent] = useState(false);
  // Its ways forward stay where they are once shown, through the moments
  // between pressing one and the reply that puts the card behind it.
  const [hasOffered, setHasOffered] = useState(false);
  if (isLastMessage && !isAgentRunning && !hasOffered) {
    setHasOffered(true);
  }
  const openSettings = useOpenSettings();
  const openExternalLink = useOpenExternalLink();
  const openPageBeside = useOpenPageBeside();
  const planConnect = usePlanConnect();
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const { data: chatStatus } = useQuery({
    ...chatListOptions(),
    select: (chats) => chats.find((chat) => chat.id === chatId)?.status,
  });
  const failedConnectionId =
    message.metadata.aiGatewayModel?.params.providerConfigId;
  const { data: failedConnection } = useQuery({
    ...rpcClient.workspace.providerConfig.live.list.experimental_liveOptions(),
    select: (configs) =>
      configs.find((config) => config.id === failedConnectionId),
  });
  const onlineRetry = useRetryWhenOnline({
    failedAt: message.metadata.createdAt,
    isConnectionFailure:
      error !== undefined && isConnectFailureMessage(error.message),
    // Where there's a way to run it again, and the person hasn't stopped it.
    isRetryable:
      isLatestAttempt &&
      onRunAgain !== undefined &&
      chatStatus !== "stopped" &&
      error !== undefined &&
      "classification" in error &&
      error.classification === "transient",
    isRunning: isAgentRunning,
    needsInternet:
      failedConnection === undefined || !isLocalConnection(failedConnection),
    // Every view of this chat hears the computer come back at once.
    run:
      onRunAgain &&
      (() => {
        onRunAgain({ ifIdle: true });
      }),
  });

  if (draws === "cut-off") {
    return isCutOffInBar ? null : (
      <AppClosedLine
        // A transcript's reply carries its parts, which this prop's type
        // leaves out; a call a restart cut off is read from them.
        isRestart={isRestartedOn({ parts: [], ...message })}
        onContinue={
          isAgentRunning || chatStatus === "stopped" || !onRunAgain
            ? undefined
            : () => {
                onRunAgain({ ifIdle: true });
              }
        }
      />
    );
  }
  if (!error || draws === "nothing") {
    return null;
  }

  const platformError = parsePlatformApiError(message);
  // A turn our platform turned away for the plan ends on one plain line: the
  // way forward is the notice over the reply box, not a card in the
  // transcript.
  const stopLine = platformError ? stopLineText(platformError) : undefined;
  if (stopLine) {
    return <BillingStopLine text={stopLine} />;
  }
  // The same for a turn the person's ChatGPT, Claude or Grok plan stopped: the note
  // over the reply box says when it is back and how to keep going.
  const planStop = planAccountStop(message);
  if (planStop) {
    return <BillingStopLine text={planAccountStopLine(planStop)} />;
  }
  if (onlineRetry) {
    return (
      <OnlineRetryNotice
        onTryNow={
          // A turn still running tries by itself.
          onRunAgain && !isAgentRunning
            ? () => {
                onRunAgain({ ifIdle: true });
              }
            : undefined
        }
        retry={onlineRetry}
      />
    );
  }
  const classification =
    "classification" in error ? error.classification : undefined;
  if (draws === "online-retry") {
    return null;
  }

  const provider = message.metadata.aiGatewayModel?.params.provider;
  // A model on the user's own key answers about an account they hold, so its
  // own account of the failure is theirs to read. Ours writes about upstream
  // models and vendor accounts they have no part in. A message that recorded
  // no provider counts as ours.
  const canReadProviderText =
    provider !== undefined && provider !== OUR_MODELS.providerType;
  const showActions = isLastMessage && (!isAgentRunning || hasOffered);

  const { detail, summary } =
    (platformError && describePlatformRefusal(platformError)) ??
    describeForProvider(describeMessageError(error), {
      classification,
      isOutOfCredits: saysOutOfCredits(error),
      provider,
      providerName: message.metadata.aiGatewayModel?.providerName,
      statusCode: error.kind === "api-call" ? error.statusCode : undefined,
    });
  // Which of several accounts a sign-in to redo is for.
  const signedOutOf =
    classification === "auth"
      ? accountLabel(accounts, failedConnectionId)
      : undefined;
  const modelName = message.metadata.aiGatewayModel?.name.trim();
  const needsAutoRecovery =
    !!platformError && requiresAutoModelRecovery(message);
  // A turn the app itself failed to start (a wake after a sign-in, say) has
  // no provider behind it, and its own message is the only one that says why.
  const ownFailure =
    message.metadata.synthetic === true &&
    error.kind === "unknown" &&
    (classification === undefined || classification === "unknown");
  const title = needsAutoRecovery
    ? `${modelName ?? "This model"} isn’t available`
    : ownFailure
      ? "Couldn’t continue"
      : summary;
  const body = needsAutoRecovery
    ? (modelRefusal(platformError.code, modelName) ??
      (platformError.message || error.message))
    : ownFailure
      ? asSentence(error.message)
      : signedOutOf
        ? accountLine(signedOutOf, detail)
        : detail;
  // Unclassified, our sentence is only that something failed, so the
  // provider's own line is the one that says what; on a classified error ours
  // already says it better. A usage limit is the exception: one class covers a
  // window that resets and a balance to top up, which only the provider's
  // line tells apart.
  const providerLine =
    canReadProviderText &&
    (classification === undefined ||
      classification === "unknown" ||
      classification === "usage-limit" ||
      (error.kind === "api-call" && error.statusCode === 402))
      ? providerSentence(error)
      : undefined;

  const plan = isSignInAccount(provider) ? PLAN_OF[provider] : undefined;
  const billingURL = modelsData?.connections.find(
    (connection) => connection.id === failedConnectionId,
  )?.billingURL;
  const actions = errorActions({
    switchTo: needsAutoRecovery
      ? recoveryFor(message.metadata.aiGatewayModel?.uri, modelsData?.models)
      : undefined,
    chooseModel: helpedByAnotherModel(error) ? onChooseModel : undefined,
    classification,
    kind: error.kind,
    onModelChange,
    onRunAgain,
    openExternalLink,
    openSettings,
    provider,
    replaceKey: failedConnection?.maskedApiKey
      ? () => {
          manageProvider(failedConnection, { replacesKey: true });
        }
      : undefined,
    logIn:
      provider === OUR_MODELS.providerType && hasToken === false
        ? () => {
            openLogin({ instrumentOnly: true });
          }
        : undefined,
    canSignIn: plan !== undefined,
    isUnpaid:
      canReadProviderText &&
      plan === undefined &&
      error.kind === "api-call" &&
      error.statusCode === 402,
    viewBalance:
      billingURL === undefined
        ? undefined
        : () => {
            openPageBeside(billingURL);
          },
  });
  const signsIn = showActions && actions.includes(SIGN_IN);
  const waitingIn =
    plan === undefined || !signsIn ? undefined : planConnect.waitingIn(plan);
  const signInButton =
    plan === undefined ? null : (
      <SignInButton
        canSignInHere={planConnect.canSignInHere}
        onCancel={() => {
          planConnect.cancel(plan);
        }}
        onCopyLink={() => {
          planConnect.start(plan, {
            accountId: message.metadata.aiGatewayModel?.params.providerConfigId,
            where: "link",
          });
        }}
        onStart={(where) => {
          planConnect.start(plan, {
            accountId: message.metadata.aiGatewayModel?.params.providerConfigId,
            where,
          });
        }}
        size="compact"
        variant="brand"
        waiting={waitingIn !== undefined}
      />
    );
  // While the sign-in waits, what does something else stands aside.
  const offered =
    showActions && waitingIn === undefined
      ? actions.filter((action) => action !== SIGN_IN)
      : [];

  // A sign-in, a limit of their own account or a full disk is theirs to fix;
  // anything else may be ours.
  const reportable =
    classification !== "auth" &&
    classification !== "usage-limit" &&
    error.kind !== "api-key" &&
    error.kind !== "disk-full";
  const sendReport = () => {
    openReportDialog(
      feedbackReport({
        chatId,
        onSent: () => {
          setReportSent(true);
        },
        surface: "model-error",
        tag: "bug",
        writeup: {
          text: detailsText(detailFacts(error, message), detailBody(error)),
          title: `${title}: ${error.message}`,
        },
      }),
    );
  };
  const reportButton = reportSent ? (
    <span className="inline-flex h-7 items-center gap-1.5 text-[13px] text-muted-foreground">
      <CheckIcon className="size-3.5 text-brand-600" />
      Report sent
    </span>
  ) : (
    <Button
      className="-ml-2.5"
      onClick={sendReport}
      size="compact"
      variant="ghost-muted"
    >
      Send a report
    </Button>
  );

  // The session moving past it leaves its line in the card's place, and the
  // card fades out over it.
  return (
    <AnimatePresence initial={false}>
      {!isLastMessage && !expandedPast ? (
        <button
          key="line"
          className="group/row flex h-7 max-w-full min-w-0 items-center gap-2 rounded-lg text-left text-sm"
          onClick={() => {
            setExpandedPast(true);
          }}
          type="button"
        >
          <WarningMark />
          <span className="min-w-0 truncate text-muted-foreground group-hover/row:text-foreground">
            {title}
          </span>
          <CaretRightIcon className="size-3 shrink-0 text-faint-foreground" />
        </button>
      ) : (
        <FadesInPlace key="card">
          <ChatBox role="alert">
            <ChatBoxHead
              icon={<WarningMark className="size-4.5" />}
              title={title}
            >
              <ChatBoxLine>
                {waitingIn === undefined ? (
                  body
                ) : (
                  <SignInWaitingLine where={waitingIn} />
                )}
              </ChatBoxLine>
              {providerLine && <ChatBoxLine>{providerLine}</ChatBoxLine>}
            </ChatBoxHead>
            {(signsIn ||
              offered.length > 0 ||
              canReadProviderText ||
              reportable) && (
              <ChatBoxActions
                start={
                  canReadProviderText ? (
                    <Button
                      aria-expanded={showDetails}
                      className="-ml-2.5"
                      onClick={() => {
                        setShowDetails(!showDetails);
                      }}
                      size="compact"
                      variant="ghost-muted"
                    >
                      <CaretRightIcon
                        className={cn(
                          "transition-transform",
                          showDetails && "rotate-90",
                        )}
                      />
                      Details
                    </Button>
                  ) : reportable ? (
                    reportButton
                  ) : undefined
                }
              >
                {/* The first way forward is the filled one, at the right edge. */}
                {offered.toReversed().map((action) => (
                  <Button
                    inert={isAgentRunning}
                    key={action.label}
                    onClick={action.onClick}
                    size="compact"
                    variant={
                      !signsIn && action === offered[0] ? "brand" : "secondary"
                    }
                  >
                    {action.label}
                  </Button>
                ))}
                {signsIn && signInButton}
              </ChatBoxActions>
            )}
            <Fold isOpen={canReadProviderText && showDetails}>
              <ChatBoxBody>
                <ErrorDetails error={error} message={message} />
                {reportable && <div className="mt-2">{reportButton}</div>}
              </ChatBoxBody>
            </Fold>
          </ChatBox>
        </FadesInPlace>
      )}
    </AnimatePresence>
  );
}

/**
 * Our platform's refusals of a hosted request that are still errors, said for
 * the person rather than the integrator. The plan's refusals end the turn on
 * a stop line instead (`stopLineText`). Undefined for a code with no wording
 * of its own here.
 */
function describePlatformRefusal(
  platformError: NonNullable<ReturnType<typeof parsePlatformApiError>>,
): undefined | { detail: string; summary: string } {
  switch (platformError.code) {
    case "meter-unavailable": {
      return {
        detail: "Try again in a moment.",
        summary: "Couldn’t check your usage",
      };
    }
    case "concurrency-limit":
    case "model-not-allowed":
    case "model-not-found":
    case "no-model-requested":
    case "rate-limit-exceeded":
    case "subscription-required":
    case "usage-limit-exceeded":
    default: {
      return undefined;
    }
  }
}

/**
 * Our sentence, naming the service when we know which one refused. Instrument
 * reaches several, so "the provider" leaves the reader to work out which
 * account hit its limit or signed them out.
 */
function describeForProvider(
  described: { detail: string; summary: string },
  {
    classification,
    isOutOfCredits,
    provider,
    providerName,
    statusCode,
  }: {
    classification: string | undefined;
    isOutOfCredits: boolean;
    provider: string | undefined;
    providerName: string | undefined;
    statusCode: number | undefined;
  },
): { detail: string; summary: string } {
  // A saved key's own account: a spent balance there never resets by itself
  // and a 402 is its billing rather than the key, and the provider's own line
  // shown under this one says which.
  if (
    provider !== undefined &&
    provider !== OUR_MODELS.providerType &&
    !isSignInAccount(provider)
  ) {
    if (isOutOfCredits) {
      return {
        detail: "Add credits, or switch to another model.",
        summary: `Your ${providerName ? `${providerName} ` : ""}key is out of credits`,
      };
    }
    if (statusCode === 402) {
      return {
        detail:
          "Check the billing on your account with the provider, or switch to another model.",
        summary: "Payment required",
      };
    }
    if (classification === "usage-limit") {
      return {
        detail:
          "Check your account with the provider, or switch to another model.",
        summary: "Usage limit reached",
      };
    }
    return described;
  }
  if (provider === "claude-account") {
    if (classification === "auth") {
      return {
        detail:
          "Sign in again to keep using your Claude subscription, or switch to another model.",
        summary: "Signed out of Claude",
      };
    }
    return described;
  }
  if (provider === "grok-account") {
    if (classification === "auth") {
      return {
        detail:
          "Sign in again to keep using your Grok subscription, or switch to another model.",
        summary: "Signed out of Grok",
      };
    }
    return described;
  }
  if (provider !== "chatgpt-account") {
    return described;
  }
  if (classification === "auth") {
    return {
      detail:
        "Sign in again to keep using your ChatGPT subscription, or switch to another model.",
      summary: "Signed out of ChatGPT",
    };
  }
  return described;
}

/**
 * Our own sentence for why our gateway refused a model, in place of the
 * platform's, which is written for whoever reads its logs. Undefined for a
 * code this does not know, which falls back to the platform's words.
 */
function modelRefusal(code: string | undefined, modelName: string | undefined) {
  const model = modelName ?? "this model";
  switch (code) {
    case "model-not-allowed": {
      return `Your plan doesn’t include ${model}.`;
    }
    case "model-not-found": {
      return `${APP_NAME} doesn’t offer ${model} anymore.`;
    }
    case "no-model-requested": {
      return "This chat doesn’t have a model chosen.";
    }
    case undefined:
    default: {
      return undefined;
    }
  }
}

function detailFacts(
  error: MessageErrorData,
  message: SessionMessage.Assistant,
): [string, string][] {
  const model = message.metadata.aiGatewayModel;
  const facts: [string, string][] = [["Error", error.message]];
  if (model) {
    facts.push([
      "Model",
      [model.name.trim(), model.providerName].filter(Boolean).join(" · "),
    ]);
  }
  if (error.kind === "api-call") {
    if (error.statusCode !== undefined) {
      facts.push(["Status", String(error.statusCode)]);
    }
    facts.push(["Request", error.url]);
  }
  if ((error.kind === "api-call" || error.kind === "unknown") && error.cause) {
    facts.push(["Cause", error.cause]);
  }
  if (error.kind === "no-such-tool") {
    facts.push(["Tool", error.toolName]);
  }
  return facts;
}

function detailsText(facts: [string, string][], body: string | undefined) {
  const lines = facts.map(([label, value]) => `${label}: ${value}`);
  return body ? [...lines, "", body].join("\n") : lines.join("\n");
}

function errorActions({
  chooseModel,
  switchTo,
  classification,
  kind,
  logIn,
  onModelChange,
  onRunAgain,
  openExternalLink,
  openSettings,
  provider,
  replaceKey,
  canSignIn,
  isUnpaid,
  viewBalance,
}: {
  /** Opens the chat's model picker, where another model might get past it. */
  chooseModel: (() => void) | undefined;
  /** Whether the account's own sign-in can be started again. */
  canSignIn: boolean;
  /** Signs in to Instrument, when its model was refused for being signed out. */
  logIn: (() => void) | undefined;
  switchTo: AIGatewayModel.Type | undefined;
  classification: string | undefined;
  /** The saved key's provider asked for payment (a 402), which a new key does not settle. */
  isUnpaid: boolean;
  kind: MessageErrorData["kind"];
  onModelChange: ((modelURI: AIGatewayModelURI.Type) => void) | undefined;
  onRunAgain: (() => void) | undefined;
  openExternalLink: ReturnType<typeof useOpenExternalLink>;
  openSettings: ReturnType<typeof useOpenSettings>;
  provider: string | undefined;
  /** Opens the saved key the turn ran on, with the field for a new one ready. */
  replaceKey: (() => void) | undefined;
  /** Opens the provider's page for what the saved key has left, where it has one. */
  viewBalance: (() => void) | undefined;
}): (ErrorAction | typeof SIGN_IN)[] {
  const tryAgain = onRunAgain
    ? [
        {
          label: "Try again",
          onClick: () => {
            onRunAgain();
          },
        },
      ]
    : [];
  const providerSettings = {
    label: "Edit AI providers",
    onClick: () => {
      openSettings({ tab: "Providers" });
    },
  };

  if (switchTo && onModelChange) {
    const name = isAuto(switchTo) ? "Auto" : switchTo.name.trim();
    return [
      {
        label: `Switch to ${name}`,
        onClick: () => {
          onModelChange(switchTo.uri);
        },
      },
    ];
  }
  const changeModel = chooseModel
    ? [{ label: "Change model", onClick: chooseModel }]
    : [];
  if (kind === "disk-full") {
    const storage = osConventions().storageSettings;
    return [
      ...(storage
        ? [
            {
              label: storage.label,
              onClick: () => {
                openExternalLink(storage.url);
              },
            },
          ]
        : []),
      ...tryAgain,
    ];
  }
  if (classification === "usage-limit" || isUnpaid) {
    return viewBalance
      ? [
          ...changeModel,
          { label: "View balance", onClick: viewBalance },
          ...tryAgain,
        ]
      : [...changeModel, ...tryAgain, providerSettings];
  }
  // The same request meets the same rules, so another model leads.
  if (classification === "content-policy") {
    return [...changeModel, ...tryAgain];
  }
  if (classification === "auth" || kind === "api-key") {
    if (provider === OUR_MODELS.providerType) {
      return [
        ...(logIn ? [{ label: "Sign in", onClick: logIn }] : []),
        ...tryAgain,
        ...changeModel,
      ];
    }
    return canSignIn
      ? [SIGN_IN, ...tryAgain, ...changeModel]
      : [
          replaceKey
            ? { label: "Replace key", onClick: replaceKey }
            : providerSettings,
          ...tryAgain,
          ...changeModel,
        ];
  }
  return [...tryAgain, ...changeModel];
}

/**
 * Whether running the turn on another model might get past the error: all but
 * a full disk, which no model fixes, and a stop, which the person or the app
 * asked for. A timeout is the model going quiet, so it counts.
 */
function helpedByAnotherModel(error: MessageErrorData): boolean {
  if (error.kind === "disk-full") {
    return false;
  }
  return error.kind !== "aborted" || error.reason === "timeout";
}

/**
 * Everything the provider said, laid out to be read and copied rather than
 * scrolled: the facts in a short list, then the body it sent back, whole.
 */
function ErrorDetails({
  error,
  message,
}: {
  error: MessageErrorData;
  message: SessionMessage.Assistant;
}) {
  const facts = detailFacts(error, message);
  const body = detailBody(error);

  return (
    <div className="relative flex flex-col gap-3 rounded-lg bg-black/3 p-3 pr-10 text-xs dark:bg-white/3">
      <CopyButton
        className="absolute top-2 right-2 size-6 rounded-sm p-1 text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        iconSize={14}
        label="Copy error details"
        onCopy={() => navigator.clipboard.writeText(detailsText(facts, body))}
        tooltip="Copy error details"
      />
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        {facts.map(([label, value]) => (
          <div className="contents" key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      {body && (
        <pre className="font-mono break-words whitespace-pre-wrap text-foreground">
          {body}
        </pre>
      )}
    </div>
  );
}

/** Whether the provider's own words say the account behind the key has no credits left. */
function saysOutOfCredits(error: MessageErrorData): boolean {
  const body = error.kind === "api-call" ? error.responseBody : undefined;
  return saysCreditsSpent([error.message, body].filter(Boolean).join("\n"));
}

/** What the provider sent back, or the tool input the model got wrong. */
function detailBody(error: MessageErrorData): string | undefined {
  if (error.kind === "api-call" && error.responseBody) {
    return prettyBody(error.responseBody);
  }
  return error.kind === "invalid-tool-input" ? error.input : undefined;
}

function prettyBody(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

/** A message as a sentence: its first letter up and a period at its end. */
function asSentence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return trimmed;
  }
  const capped = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}

/**
 * The one sentence a provider wrote for a person, pulled out of its body
 * when it has one: `error.message` in the shapes providers share, else the
 * error's own message.
 */
function providerSentence(error: MessageErrorData): string {
  if (error.kind === "api-call" && error.responseBody) {
    try {
      const parsed: unknown = JSON.parse(error.responseBody);
      const nested =
        typeof parsed === "object" && parsed !== null && "error" in parsed
          ? parsed.error
          : undefined;
      if (
        typeof nested === "object" &&
        nested !== null &&
        "message" in nested &&
        typeof nested.message === "string"
      ) {
        return nested.message;
      }
    } catch {
      // Not JSON: the error's own message stands.
    }
  }
  return error.message;
}

/**
 * A reply the app closed on, by a quit or a crash, or that chats restarting
 * ended while the window stayed open (`isRestart`), with the way on: the
 * turn runs again from where its records end, only when the person asks.
 */
function AppClosedLine({
  isRestart,
  onContinue,
}: {
  isRestart: boolean;
  onContinue: (() => void) | undefined;
}) {
  return (
    <StopRow mark={<PauseCircleIcon />}>
      {isRestart
        ? `${APP_NAME} ran into a problem before this reply finished.`
        : `${APP_NAME} closed before this reply finished.`}
      {onContinue && (
        <Button
          className="-my-1 font-medium text-foreground"
          onClick={onContinue}
          size="xs"
          variant="ghost"
        >
          Continue
        </Button>
      )}
    </StopRow>
  );
}

/**
 * A line a turn stopped on, drawn as the transcript's other rows are: the
 * mark in their 16px place and words at their size, so it lines up with the
 * steps above it. Whatever follows the words wraps under them, not the mark.
 */
function StopRow({
  children,
  mark,
  ...rest
}: {
  children: React.ReactNode;
  mark: React.ReactNode;
} & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className="flex min-h-7 items-start gap-2 text-sm" {...rest}>
      <ChatLineIcon className="mt-1.5">{mark}</ChatLineIcon>
      <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground">
        {children}
      </div>
    </div>
  );
}

/** How a turn our platform turned away for the plan ends: one plain line. */
function BillingStopLine({ text }: { text: string }) {
  return (
    <StopRow data-billing-stop-line mark={<PauseCircleIcon />}>
      {text}
    </StopRow>
  );
}

/** A turn that failed for want of a connection, which goes out once there is one. */
function OnlineRetryNotice({
  onTryNow,
  retry,
}: {
  onTryNow: (() => void) | undefined;
  retry: OnlineRetry;
}) {
  if (retry !== "offline") {
    return (
      <StopRow
        data-online-retry={retry}
        mark={<Spinner className="size-3.5" delay={0} />}
      >
        You’re back online. Trying again.
      </StopRow>
    );
  }
  return (
    <ChatBox data-online-retry={retry}>
      <ChatBoxHead icon={<WifiSlashIcon />} title="Couldn’t connect">
        <ChatBoxLine>
          {`You’re offline. ${APP_NAME} will try again when you’re back online.`}
        </ChatBoxLine>
      </ChatBoxHead>
      {onTryNow && (
        <ChatBoxActions>
          <Button onClick={onTryNow} size="compact" variant="brand">
            Try now
          </Button>
        </ChatBoxActions>
      )}
    </ChatBox>
  );
}

const isSignInAccount = (
  provider: string | undefined,
): provider is SignInAccountType =>
  provider !== undefined && provider in SIGN_IN_ACCOUNT_NAMES;

const isAuto = (model: AIGatewayModel.Type) =>
  model.providerId === OUR_MODELS.text.id;

/**
 * What to move a turn to after our gateway refused its model: whatever the
 * composer would offer for the same model (its next release, or the same
 * model through another connection), and Auto when the list still thinks the
 * model is fine, since the gateway refusing it says otherwise.
 */
function recoveryFor(
  failedURI: AIGatewayModelURI.Type | undefined,
  models: AIGatewayModel.Type[] | undefined,
): AIGatewayModel.Type | undefined {
  const status = readModelStatus({
    dismissedOffers: new Set(),
    models,
    modelURI: failedURI,
  });
  const fix =
    status.kind === "gone" || status.kind === "restricted"
      ? status.fix
      : status.kind === "newer"
        ? status.newer
        : undefined;
  return fix ?? models?.find(isAuto);
}
