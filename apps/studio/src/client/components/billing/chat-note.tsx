import { useModelList } from "@/client/hooks/use-model-list";
import { openLogin } from "@/client/atoms/login-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { ReplyNote, ReplyNoteButton } from "@/client/components/reply-note";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import { useSavePickAsDefault } from "@/client/hooks/use-default-model-uri";
import {
  accountNotice,
  type BillingNotice,
  noticeName,
  type NextStep,
  nextStepFor,
  type NoticeAction,
  refusalNotice,
  stopLineText,
  trialEnding,
  trialEndingText,
  usageWarning,
  usageWarningText,
} from "@/client/lib/billing";
import {
  openAccount,
  openPlans,
  openWebsitePage,
} from "@/client/lib/billing-website";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { reachModel } from "@/client/lib/model-status";
import { useClaudeAccountWithRoom } from "@/client/hooks/use-claude-account-with-room";
import { useDismissals } from "@/client/lib/dismissals";
import { parsePlatformApiError } from "@/client/lib/parse-platform-api-error";
import { contactReport } from "@/client/lib/problem-reports";
import { useSignInAccounts } from "@/client/hooks/use-sign-in-accounts";
import { accountLabel } from "@/client/lib/sign-in-accounts";
import { useOpenUsagePage } from "@/client/hooks/use-open-usage-page";
import { extraUsageNoteText, extraUsageRun } from "@/client/lib/extra-usage";
import {
  planUsageWarning,
  planUsageWarningText,
} from "@/client/lib/plan-usage";
import {
  hasUsageReturned,
  lastPlanAccountStop,
  planAccountNoteText,
  type PlanAccountStop,
  untimedStopAge,
  untimedStopAgesAt,
} from "@/client/lib/plan-account-stop";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { rpcClient } from "@/client/rpc/client";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { OUR_MODELS } from "@instrument-org/shared";
import {
  type ChatId,
  coversModel,
  limitedFamily,
  type SessionMessage,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { GaugeIcon } from "@phosphor-icons/react/Gauge";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

/** The least time between the billing reads a finished turn makes. */
const TURN_END_READ_GAP_MS = 15_000;

/** The longest a note waits to redraw itself at a moment it names. */
const MAX_RESET_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * What the reply box lends the note it draws: the flash a held send asks for,
 * its model picker, which calls `then` with a model picked from it, and
 * `pickModel`, which puts the chat on a model picked elsewhere, with what was
 * chosen for the one it is on where `keepsChoice`.
 */
type ChatNoteContext = {
  nudge: number;
  openModelPicker: (then?: (modelURI: AIGatewayModelURI.Type) => void) => void;
  pickModel: (
    modelURI: AIGatewayModelURI.Type,
    how?: { keepsChoice: boolean },
  ) => void;
};

/**
 * The note a chat has for its reply box about the account its model runs on.
 * `stop`: the next turn can't run, so a send is held and flashes the note.
 * `ready`: what stopped the chat has gone, and Continue sends the turn again.
 * `quiet`: worth knowing, and dismissible.
 * `holdsSend` is set only where the account as last read confirms the next
 * turn would be refused, so a note can never hold the box shut after the
 * trouble is fixed somewhere this app can't see.
 */
export type ChatNote = {
  holdsSend: boolean;
  /**
   * It gives the way past what Instrument's account stopped, so a card for
   * an image the same account refused leaves that to it.
   */
  isAboutInstrument?: true;
  rank: "quiet" | "ready" | "stop";
  render: (context: ChatNoteContext) => React.ReactNode;
  /** A quiet one that a new chat's box shows too, as it does every stop. */
  showsInNewChat?: true;
};

/** The provider a model's address names, without needing the rest of it to parse. */
function providerOf(modelURI: AIGatewayModelURI.Type | undefined) {
  const query = modelURI?.split("?")[1];
  return query ? new URLSearchParams(query).get("provider") : null;
}

/** The connection a model's address names, where it names one. */
function providerConfigIdOf(modelURI: AIGatewayModelURI.Type | undefined) {
  const query = modelURI?.split("?")[1];
  return query ? new URLSearchParams(query).get("providerConfigId") : null;
}

/**
 * Whether a model runs on the account a plan stop came from: the same
 * provider and, where both name one, the same connection, since a person can
 * connect two Claude accounts and each has its own plan.
 */
function isOnStoppedAccount(
  modelURI: AIGatewayModelURI.Type | undefined,
  stopped: { providerConfigId: string | undefined; stop: PlanAccountStop },
) {
  if (providerOf(modelURI) !== stopped.stop.provider) {
    return false;
  }
  const providerConfigId = providerConfigIdOf(modelURI);
  return (
    providerConfigId === null ||
    stopped.providerConfigId === undefined ||
    providerConfigId === stopped.providerConfigId
  );
}

/**
 * Whether a model would meet the same plan stop: it runs on the account that
 * stopped, and the limit is not known to be another model's alone.
 */
function meetsStop(
  modelURI: AIGatewayModelURI.Type | undefined,
  stopped: { providerConfigId: string | undefined; stop: PlanAccountStop },
) {
  if (!isOnStoppedAccount(modelURI, stopped)) {
    return false;
  }
  const family =
    stopped.stop.kind === "usage-limit"
      ? limitedFamily(stopped.stop.limit)
      : undefined;
  // The address without its connection, which a person can name.
  const model = modelURI?.split("?")[0];
  return !family || model === undefined || coversModel(family, model);
}

/**
 * The chat's one note about its account, for the reply box to draw above
 * itself. Only a chat whose model runs on that account gets one: a plan
 * Instrument refused, or one the status says the next turn would hit, shows
 * only while the chat is on Instrument's models, and a ChatGPT, Claude or Grok
 * plan's stop only while the chat is on a model that would meet it. Changing the model is
 * always a way out.
 */
export function useChatNote({
  chatId,
  isAgentRunning,
  messages,
  modelURI,
  onContinue,
}: {
  /** The chat the note is in, which a "Contact us" from it sends feedback about. */
  chatId?: ChatId;
  isAgentRunning: boolean;
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[];
  modelURI: AIGatewayModelURI.Type | undefined;
  /** Sends the stopped turn again, on `modelURI` when one was just picked. */
  onContinue?: (modelURI?: AIGatewayModelURI.Type) => void;
}): ChatNote | undefined {
  const { data: modelsData } = useModelList();
  const { data: disabledProviders = [] } = useQuery(
    rpcClient.workspace.providerConfig.live.disabled.experimental_liveOptions(),
  );
  const { data: signedOutAccounts = [] } = useQuery(
    rpcClient.notices.live.signedOut.experimental_liveOptions(),
  );
  // The connection the chat's turns run on here, which a chat from another
  // computer doesn't name.
  const unavailable = new Set<string>([
    ...disabledProviders,
    ...signedOutAccounts.map(({ id }) => id),
  ]);
  const reachedURI = reachModel({ ...modelsData, unavailable }, modelURI).uri;
  const accounts = useSignInAccounts();
  const provider = providerOf(reachedURI);
  const providerConfigId = providerConfigIdOf(reachedURI);
  const isOurs = provider === OUR_MODELS.providerType;
  const {
    data: status,
    dataUpdatedAt,
    isSignedIn,
    refetch,
  } = useBillingStatus();
  // Whether a model on another connection could take a refused turn instead.
  const hasOtherModel =
    modelsData?.models.some(
      (model) => model.params.provider !== OUR_MODELS.providerType,
    ) ?? false;
  const { data: defaultModelURI } = useQuery(
    rpcClient.workspace.models.live.defaultModelURI.experimental_liveOptions(),
  );
  const saveDefaultModel = useSavePickAsDefault(chatId);
  // When Start free trial sent the person to the website, so the trial
  // that starts there leads back into the chat.
  const [trialStartedAt, setTrialStartedAt] = useState<number>();
  const [dismissed, setDismissed] = useState<null | string>(null);
  const { dismiss, dismissals } = useDismissals();
  const openClaudeUsage = useOpenUsagePage("claude");

  // The turn the conversation ended on: its last reply, unless something has
  // been said since. Context the session records after a turn is neither.
  const last = messages.findLast(
    (message) => message.role === "assistant" || message.role === "user",
  );
  const refused =
    !isAgentRunning && last?.role === "assistant" ? last : undefined;
  const refusal = refused ? parsePlatformApiError(refused) : null;
  const refusedId = refusal ? refused?.id : undefined;

  // A finished turn spent some of the plan and a refusal is news about the
  // account, so what billing says is read again as each turn ends rather than
  // at the next focus: that is what moves the 80% line and the notices.
  // The API allows ten status reads a minute, so a run of short turns reads
  // it at most every 15 seconds; a new refusal is always read, once.
  const readRefusal = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (isAgentRunning || !isSignedIn) {
      return;
    }
    const isNewRefusal =
      refusedId !== undefined && readRefusal.current !== refusedId;
    if (
      isNewRefusal ||
      new Date().getTime() - dataUpdatedAt > TURN_END_READ_GAP_MS
    ) {
      readRefusal.current = refusedId;
      void refetch();
    }
  }, [isAgentRunning, refusedId, isSignedIn, refetch, dataUpdatedAt]);

  const now = new Date();
  const fromRefusal =
    refused && refusal
      ? refusalNotice({
          blocked: "models",
          now,
          refusal,
          refusedAt: new Date(refused.metadata.createdAt),
          status,
          statusReadAt: dataUpdatedAt,
        })
      : undefined;
  // A trial started from this note's button is said once the status has it
  // running, whatever the stopped turn's record says. Continue goes with it
  // only where a turn was stopped: one started from the note a chat shows
  // before any refusal has nothing to send again.
  const startedTrial =
    trialStartedAt !== undefined &&
    status?.account.tier === "trial" &&
    status.account.state === "active"
      ? ({ after: "trial-started", kind: "resumed" } satisfies BillingNotice)
      : undefined;
  const billing = isOurs
    ? (fromRefusal ??
      (isSignedIn ? accountNotice(status) : undefined) ??
      startedTrial)
    : undefined;
  const planStop = lastPlanAccountStop({ isAgentRunning, messages });
  const plan =
    planStop && meetsStop(reachedURI, planStop) ? planStop : undefined;
  // A later answer on the same connection, in any chat and from a model the
  // limit covers, shows the usage came back, whether or not the provider said when it would.
  const { data: usageBack = false } = useQuery({
    ...chatListOptions(),
    enabled: plan !== undefined && chatId !== undefined,
    select: (chats) =>
      chats.find((chat) => chat.id === chatId)?.usageBack === true,
  });
  const isPlanReady =
    plan !== undefined && (usageBack || hasUsageReturned(plan.stop, now));
  const planStopAge =
    plan && !isPlanReady ? untimedStopAge(plan.stop, now) : undefined;
  // Claude's alone: OpenAI's terms forbid an app encouraging people to rotate
  // accounts, and xAI's are unclear.
  const accountWithRoom = useClaudeAccountWithRoom({
    isStopped:
      plan?.stop.kind === "usage-limit" &&
      plan.stop.provider === "claude-account" &&
      !isPlanReady &&
      (planStopAge === undefined || planStopAge === "fresh"),
    models: modelsData?.models,
    modelURI: reachedURI,
    unavailable,
  });

  // A note that names a reset redraws itself once it passes, so "until 3:40
  // PM" turns into Continue without waiting on anything else to change, and
  // one with no reset redraws as it ages (`untimedStopAge`). The trial's last
  // day turns from tomorrow into today at midnight, and is over at its end.
  // Claude's extra usage, and a Claude plan close to its limit, are said until
  // the plan resets, when the redraw takes them away.
  const extraUsage =
    provider === "claude-account"
      ? extraUsageRun({ messages, now, providerConfigId })
      : undefined;
  const planUsage =
    provider === "claude-account"
      ? planUsageWarning({
          messages,
          now,
          providerConfigId,
        })
      : undefined;
  const ending = isOurs
    ? trialEnding(isSignedIn ? status : undefined, now)
    : undefined;
  const resetsAt =
    billing?.kind === "blocked"
      ? billing.resetsAt
      : plan?.stop.kind === "usage-limit"
        ? (plan.stop.resetsAt ?? untimedStopAgesAt(plan.stop, now))
        : plan?.stop.kind === "credits-required"
          ? plan.stop.resetsAt
          : (ending?.changesAt ??
            extraUsage?.planResetsAt ??
            planUsage?.resetsAt);
  const [, redraw] = useState(0);
  useEffect(() => {
    const wait = resetsAt ? resetsAt.getTime() - Date.now() : 0;
    if (wait <= 0 || wait > MAX_RESET_WAIT_MS) {
      return;
    }
    const timer = setTimeout(() => {
      redraw((count) => count + 1);
      void refetch();
    }, wait + 1000);
    return () => {
      clearTimeout(timer);
    };
  }, [resetsAt, refetch]);

  // What the website's dialog goes on with once a plan lands: the turn that
  // stopped for want of it, while this chat is open and still ends on it. The
  // note that says the plan landed goes too, since the dialog said it.
  const stopped = useRef<{
    id: string | undefined;
    run: (readyKey: string) => void;
  }>(undefined);
  useEffect(() => {
    stopped.current = {
      id: refused?.id,
      run: (readyKey) => {
        setDismissed(readyKey);
        setTrialStartedAt(undefined);
        onContinue?.();
      },
    };
    return () => {
      stopped.current = undefined;
    };
  });
  const continueStopped = (about: string) => {
    const id = refused?.id;
    return () => {
      if (id !== undefined && stopped.current?.id === id) {
        stopped.current.run(`${about}:resumed`);
      } else {
        setTrialStartedAt(undefined);
      }
    };
  };

  /** `about` is what the note's keys start with, whatever it comes to say. */
  const act = (action: NoticeAction, about: string) => {
    switch (action.kind) {
      case "choose-plan":
      case "upgrade": {
        openPlans(action.plan, { onContinue: continueStopped(about) });
        break;
      }
      case "contact": {
        openReportDialog(contactReport(action, chatId));
        break;
      }
      case "continue": {
        onContinue?.();
        break;
      }
      case "sign-in": {
        // Every note here is about an account already signed in.
        break;
      }
      case "start-trial": {
        setTrialStartedAt(Date.now());
        openPlans(action.plan, {
          isTrial: true,
          onContinue: continueStopped(about),
        });
        break;
      }
      case "update-card": {
        openAccount();
        break;
      }
      case "website": {
        if (action.page) {
          openWebsitePage(action.page, action.plan);
        }
        break;
      }
      default: {
        action.kind satisfies never;
      }
    }
  };

  if (billing) {
    const about =
      refused?.id ??
      (billing === startedTrial ? `trial:${trialStartedAt ?? 0}` : "account");
    const key = `${about}:${noticeName(billing)}`;
    const isReady = billing.kind === "resumed";
    const step = nextStepFor(
      {
        blocked: "models",
        notice: billing,
        otherModelCan: hasOtherModel,
        status,
      },
      now,
    );
    const { action: stepAction, ...withoutAction } = step;
    if (!(isReady && dismissed === key)) {
      return {
        holdsSend:
          !isReady && isSignedIn && accountNotice(status) !== undefined,
        isAboutInstrument: true,
        rank: isReady ? "ready" : "stop",
        render: (context) => (
          <BillingNote
            addsProvider={
              !step.changeModel &&
              billing.kind === "blocked" &&
              billing.outcome !== "payment-failed"
            }
            context={context}
            isReady={isReady}
            name={noticeName(billing)}
            onModelPicked={
              refusal
                ? (picked) => {
                    // The account stopped every model of ours alike.
                    if (providerOf(picked) !== OUR_MODELS.providerType) {
                      setDismissed(key);
                      onContinue?.(picked);
                      // New chats open on the pick, as on any pick in a
                      // chat; after a trial, only until a plan starts.
                      saveDefaultModel({
                        modelURI: picked,
                        ...(billing.kind === "blocked" &&
                          billing.outcome === "trial-ended" &&
                          providerOf(defaultModelURI) ===
                            OUR_MODELS.providerType && {
                            standsInFor: defaultModelURI,
                          }),
                      });
                    }
                  }
                : undefined
            }
            onAct={(action) => {
              if (action.kind === "continue") {
                setDismissed(key);
                setTrialStartedAt(undefined);
              }
              act(action, about);
            }}
            onDismiss={
              isReady
                ? () => {
                    setDismissed(key);
                    setTrialStartedAt(undefined);
                  }
                : undefined
            }
            step={
              stepAction?.kind === "continue" && !refusal ? withoutAction : step
            }
          />
        ),
      };
    }
  }

  if (plan) {
    const key = `${plan.messageId}:${plan.stop.kind}`;
    if (
      planStopAge !== "expired" &&
      !((isPlanReady || planStopAge === "stale") && dismissed === key)
    ) {
      // Whether a ChatGPT, Claude or Grok plan has room again is the provider's to
      // say, so the note never holds a send: the next turn is how to find out.
      return {
        holdsSend: false,
        rank: isPlanReady
          ? "ready"
          : planStopAge === "stale"
            ? "quiet"
            : "stop",
        render: (context) => (
          <PlanAccountNote
            account={accountLabel(
              accounts,
              plan.providerConfigId ?? providerConfigId ?? undefined,
            )}
            context={context}
            isReady={isPlanReady}
            isStale={planStopAge === "stale"}
            now={now}
            onContinue={(picked) => {
              if (picked && meetsStop(picked, plan)) {
                return;
              }
              setDismissed(key);
              onContinue?.(picked);
              // New chats open on the pick, as on any pick in a chat.
              if (picked) {
                saveDefaultModel({ modelURI: picked });
              }
            }}
            onDismiss={() => {
              setDismissed(key);
            }}
            providerConfigId={plan.providerConfigId}
            stop={plan.stop}
            switchTo={
              accountWithRoom && {
                label: accountWithRoom.label,
                onSwitch: () => {
                  context.pickModel(accountWithRoom.modelURI, {
                    keepsChoice: true,
                  });
                  // The turn runs again at once, with no Continue between.
                  setDismissed(`${plan.messageId}:switched`);
                  onContinue?.(accountWithRoom.modelURI);
                },
              }
            }
            usageBack={usageBack}
          />
        ),
      };
    }
  }

  // A stop the chat's model no longer runs into: the person changed the
  // model since, so the stopped turn can go again on the new one.
  const stoppedOn =
    refused && refusal && !isOurs && stopLineText(refusal) !== undefined
      ? refused.id
      : planStop && !meetsStop(reachedURI, planStop)
        ? planStop.messageId
        : undefined;
  if (stoppedOn && modelURI && dismissed !== `${stoppedOn}:switched`) {
    const key = `${stoppedOn}:switched`;
    const name = modelsData?.models
      .find((model) => model.uri === reachedURI)
      ?.name.trim();
    return {
      holdsSend: false,
      rank: "ready",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton
              kind="filled"
              onClick={() => {
                setDismissed(key);
                onContinue?.();
              }}
            >
              Continue
            </ReplyNoteButton>
          }
          data-billing-notice="model-changed"
          icon={CheckCircleIcon}
          onDismiss={() => {
            setDismissed(key);
          }}
          tone="neutral"
        >
          {name ? `Ready to continue on ${name}` : "Ready to continue"}
        </ReplyNote>
      ),
    };
  }

  // A Claude plan past its own limit, which goes on from extra usage the
  // person pays for.
  const extraUsageKey = dismissalKey.extraUsage(providerConfigId ?? "");
  if (
    extraUsage &&
    dismissals !== undefined &&
    extraUsage.about !== dismissals[extraUsageKey]?.about
  ) {
    const { line, title } = extraUsageNoteText(
      extraUsage,
      now,
      accountLabel(accounts, providerConfigId ?? undefined),
    );
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton
              onClick={() => {
                openClaudeUsage();
              }}
            >
              Manage usage
            </ReplyNoteButton>
          }
          data-plan-account-note="extra-usage"
          icon={GaugeIcon}
          line={line}
          onDismiss={() => {
            dismiss(extraUsageKey, extraUsage.about);
          }}
          tone="neutral"
        >
          {title}
        </ReplyNote>
      ),
    };
  }

  // A Claude plan close to a limit, as the usage warning below says of
  // Instrument's.
  if (
    planUsage &&
    dismissals !== undefined &&
    planUsage.resetsAt.toISOString() !==
      dismissals[dismissalKey.planUsage(planUsage.key)]?.about
  ) {
    const { line, title } = planUsageWarningText(
      planUsage,
      now,
      accountLabel(accounts, providerConfigId ?? undefined),
    );
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton
              onClick={() => {
                openClaudeUsage();
              }}
            >
              Manage usage
            </ReplyNoteButton>
          }
          data-plan-account-note="near-limit"
          icon={GaugeIcon}
          line={line}
          onDismiss={() => {
            dismiss(
              dismissalKey.planUsage(planUsage.key),
              planUsage.resetsAt.toISOString(),
            );
          }}
          tone="neutral"
        >
          {title}
        </ReplyNote>
      ),
    };
  }

  // Ahead of the usage warning: a plan is all that keeps the models running
  // past the trial's end.
  if (
    ending &&
    dismissals !== undefined &&
    ending.key !== dismissals[dismissalKey.trialEnding]?.about
  ) {
    const { line, title } = trialEndingText(ending);
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton
              onClick={() => {
                openPlans();
              }}
            >
              See plans
            </ReplyNoteButton>
          }
          data-billing-notice="trial-ending"
          icon={ClockIcon}
          line={line}
          onDismiss={() => {
            dismiss(dismissalKey.trialEnding, ending.key);
          }}
          tone="neutral"
        >
          {title}
        </ReplyNote>
      ),
      showsInNewChat: true,
    };
  }

  const warning = isOurs
    ? usageWarning(isSignedIn ? status : undefined)
    : undefined;
  if (
    !warning ||
    dismissals === undefined ||
    warning.key === dismissals[dismissalKey.usageWarning]?.about
  ) {
    return undefined;
  }
  const upgradeTo = status?.account.upgradeTo;
  const canGoUp = warning.kind === "trial" || upgradeTo !== undefined;
  return {
    holdsSend: false,
    rank: "quiet",
    render: () => (
      <ReplyNote
        action={
          canGoUp && (
            <ReplyNoteButton
              onClick={() => {
                openPlans(warning.kind === "trial" ? undefined : upgradeTo);
              }}
            >
              See plans
            </ReplyNoteButton>
          )
        }
        data-billing-usage-warning={warning.kind}
        icon={GaugeIcon}
        onDismiss={() => {
          dismiss(dismissalKey.usageWarning, warning.key);
        }}
        tone="neutral"
      >
        {usageWarningText(warning, now)}
      </ReplyNote>
    ),
  };
}

/**
 * A note about Instrument's account: what `nextStep` says and the way
 * forward it offers, filled, and Change model beside it where another model
 * could do the job, or Add a provider where none could, filled where the
 * account has no way forward of its own. A ready one is neutral; the rest are
 * a warning.
 */
function BillingNote({
  addsProvider = false,
  context,
  isReady,
  name,
  onAct,
  onDismiss,
  onModelPicked,
  step,
}: {
  /**
   * Offers Add a provider, whose sheet ends on picking a model: the stopped
   * turn runs on that one, and the model picker opens only where the sheet
   * picked none that can run.
   */
  addsProvider?: boolean;
  context: ChatNoteContext;
  isReady: boolean;
  /** What the note is about (`noticeName`), for tests and the debug pages to find it by. */
  name: string;
  onAct: (action: NoticeAction) => void;
  onDismiss?: () => void;
  /** Runs the stopped turn on a model picked from Change model or Add a provider. */
  onModelPicked?: (modelURI: AIGatewayModelURI.Type) => void;
  step: NextStep;
}) {
  const { action } = step;
  // Writing to the team is the last resort, so a way on by oneself leads it.
  const isActionLeading =
    action !== undefined &&
    (action.kind !== "contact" || !(step.changeModel || addsProvider));
  const actionButton = action && (
    <ReplyNoteButton
      kind={isActionLeading ? "filled" : "outlined"}
      onClick={() => {
        onAct(action);
      }}
    >
      {action.label}
    </ReplyNoteButton>
  );
  return (
    <ReplyNote
      action={
        <>
          {!isActionLeading && actionButton}
          {step.changeModel && (
            <ReplyNoteButton
              kind={isActionLeading ? "outlined" : "filled"}
              onClick={() => {
                context.openModelPicker(onModelPicked);
              }}
            >
              Change model
            </ReplyNoteButton>
          )}
          {addsProvider && (
            <ReplyNoteButton
              kind={isActionLeading ? "outlined" : "filled"}
              onClick={() => {
                openLogin({ forStoppedChat: true }, (picked) => {
                  if (
                    picked &&
                    providerOf(picked) !== OUR_MODELS.providerType
                  ) {
                    context.pickModel(picked);
                    onModelPicked?.(picked);
                  } else {
                    context.openModelPicker(onModelPicked);
                  }
                });
              }}
            >
              Add a provider
            </ReplyNoteButton>
          )}
          {isActionLeading && actionButton}
        </>
      }
      data-billing-notice={name}
      icon={isReady ? CheckCircleIcon : WarningIcon}
      line={step.line}
      nudge={context.nudge}
      onDismiss={onDismiss}
      tone={isReady ? "neutral" : "warn"}
    >
      {step.title}
    </ReplyNote>
  );
}

/**
 * A stop the person's own ChatGPT, Claude or Grok plan made: when its usage
 * comes back, with Change model leading, since it is what gets the chat going
 * now, and where to see its usage beside it (the plan's row in Settings), or
 * Add credits on Claude's page when it needs usage credits. At a ChatGPT
 * usage limit its own usage page leads, as OpenAI asks of apps. At a Claude
 * one with room on another account, moving the chat there leads, in See
 * usage's place. Try again is the quiet one: usage bought on the provider's
 * site comes back before any reset it named, and otherwise it stops again.
 * Continue once the reset has passed or the connection has answered since.
 * A limit with no reset time, once stale, says only that it stopped the chat,
 * and can be set aside.
 */
function PlanAccountNote({
  account,
  context,
  isReady,
  isStale,
  now,
  onContinue,
  onDismiss,
  providerConfigId,
  stop,
  switchTo,
  usageBack,
}: {
  /** The account's label, where there are several of its subscription. */
  account: string | undefined;
  context: ChatNoteContext;
  isReady: boolean;
  /** A limit with no reset time, old enough that it may well be gone. */
  isStale: boolean;
  now: Date;
  /** Sends the stopped turn again, on `modelURI` when one was just picked. */
  onContinue: (modelURI?: AIGatewayModelURI.Type) => void;
  onDismiss: () => void;
  /** The account's connection, whose row See usage opens Settings at. */
  providerConfigId: string | undefined;
  stop: PlanAccountStop;
  /** Another account with room, by its label, and the press that moves the chat to it and runs the stopped turn. */
  switchTo: undefined | { label: string; onSwitch: () => void };
  usageBack: boolean;
}) {
  const openSettings = useOpenSettings();
  const openUsage = useOpenUsagePage("chatgpt");
  const openClaudeUsage = useOpenUsagePage("claude");
  const { line, title } = planAccountNoteText(stop, now, {
    account,
    usageBack,
  });
  const lead = switchTo ? (
    // It asks for as much of the row as See usage had, then takes what the
    // row has left: the buttons break as they did without it, so the note
    // stays its height, and a long label is cut short.
    <ReplyNoteButton
      className="max-w-max min-w-0 shrink grow basis-[5.3125rem]"
      kind="filled"
      onClick={switchTo.onSwitch}
      title={`Switch to ${switchTo.label}`}
    >
      <span className="truncate">Switch to {switchTo.label}</span>
    </ReplyNoteButton>
  ) : (
    stop.kind === "usage-limit" &&
    stop.provider === "chatgpt-account" && (
      <ReplyNoteButton
        kind="filled"
        onClick={() => {
          openUsage();
        }}
      >
        Manage usage
      </ReplyNoteButton>
    )
  );
  if (isStale) {
    return (
      <ReplyNote
        action={
          <>
            <ReplyNoteButton
              onClick={() => {
                context.openModelPicker(onContinue);
              }}
            >
              Change model
            </ReplyNoteButton>
            <ReplyNoteButton
              kind="filled"
              onClick={() => {
                onContinue();
              }}
            >
              Try again
            </ReplyNoteButton>
          </>
        }
        data-plan-account-note="usage-limit-stale"
        icon={GaugeIcon}
        line={line}
        onDismiss={onDismiss}
        tone="neutral"
      >
        {title}
      </ReplyNote>
    );
  }
  if (isReady) {
    return (
      <ReplyNote
        action={
          <ReplyNoteButton
            kind="filled"
            onClick={() => {
              onContinue();
            }}
          >
            Continue
          </ReplyNoteButton>
        }
        data-plan-account-note="usage-returned"
        icon={CheckCircleIcon}
        line={line}
        onDismiss={onDismiss}
        tone="neutral"
      >
        {title}
      </ReplyNote>
    );
  }
  return (
    <ReplyNote
      action={
        <>
          {stop.kind !== "not-eligible" && (
            <ReplyNoteButton
              kind="quiet"
              onClick={() => {
                onContinue();
              }}
            >
              Try again
            </ReplyNoteButton>
          )}
          {lead ? null : stop.kind === "credits-required" ? (
            // Claude's own page, where usage credits are bought.
            <ReplyNoteButton
              onClick={() => {
                openClaudeUsage();
              }}
            >
              Add credits
            </ReplyNoteButton>
          ) : stop.kind === "not-eligible" ? (
            // Its row in Settings is where another account is signed in to.
            <ReplyNoteButton
              onClick={() => {
                openSettings({ setting: stop.provider, tab: "Providers" });
              }}
            >
              Use another account
            </ReplyNoteButton>
          ) : (
            <ReplyNoteButton
              onClick={() => {
                openSettings({
                  setting: providerConfigId
                    ? `provider:${providerConfigId}`
                    : stop.provider,
                  tab: "Providers",
                });
              }}
            >
              See usage
            </ReplyNoteButton>
          )}
          <ReplyNoteButton
            kind={lead ? "outlined" : "filled"}
            onClick={() => {
              context.openModelPicker(onContinue);
            }}
          >
            Change model
          </ReplyNoteButton>
          {lead}
        </>
      }
      data-plan-account-note={stop.kind}
      icon={WarningIcon}
      line={line}
      nudge={context.nudge}
      tone="warn"
    >
      {title}
    </ReplyNote>
  );
}
