import { openLogin } from "@/client/atoms/login-modal";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { useOpenSettings } from "@/client/components/window/use-open-settings";
import { ReplyNote, ReplyNoteButton } from "@/client/components/reply-note";
import { useBillingStatus } from "@/client/hooks/use-billing-status";
import {
  accountNotice,
  type BillingNotice,
  type BillingRefusal,
  isNoteDismissed,
  noteDismissalKey,
  noticeName,
  type NextStep,
  nextStepFor,
  type NoticeAction,
  refusalNotice,
  stopLineText,
  usageWarning,
  usageWarningText,
} from "@/client/lib/billing";
import {
  openAccount,
  openPlans,
  openWebsitePage,
} from "@/client/lib/billing-website";
import { showConnectToast } from "@/client/lib/connect-toast";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { parsePlatformApiError } from "@/client/lib/parse-platform-api-error";
import { feedbackReport } from "@/client/lib/problem-reports";
import { useOpenChatGPTUsage } from "@/client/hooks/use-open-chatgpt-usage";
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
  type SessionMessage,
  type SessionMessagePart,
  type TranscriptMessage,
  type TranscriptPart,
} from "@instrument-org/workspace/client";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { GaugeIcon } from "@phosphor-icons/react/Gauge";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { useMutation, useQuery } from "@tanstack/react-query";
import { FcGoogle } from "react-icons/fc";
import { useInstrumentConnect } from "@/client/hooks/use-connect";
import { useEffect, useRef, useState } from "react";

/** The least time between the billing reads a finished turn makes. */
const TURN_END_READ_GAP_MS = 15_000;

/** The longest a note waits to redraw itself at a reset it names. */
const MAX_RESET_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * What the reply box lends the note it draws: the flash a held send asks for,
 * and its model picker, which calls `then` with a model picked from it.
 */
type ChatNoteContext = {
  nudge: number;
  openModelPicker: (then?: (modelURI: AIGatewayModelURI.Type) => void) => void;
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
  rank: "quiet" | "ready" | "stop";
  render: (context: ChatNoteContext) => React.ReactNode;
};

/** The provider a model's address names, without needing the rest of it to parse. */
function providerOf(modelURI: AIGatewayModelURI.Type | undefined) {
  const query = modelURI?.split("?")[1];
  return query ? new URLSearchParams(query).get("provider") : null;
}

/**
 * The chat's one note about its account, for the reply box to draw above
 * itself. Only a chat whose model runs on that account gets one: a plan
 * Instrument refused, or one the status says the next turn would hit, shows
 * only while the chat is on Instrument's models, and a ChatGPT, Claude or Grok
 * plan's stop only while the chat is on that plan. Changing the model is
 * always a way out.
 */
export function useChatNote({
  chatId,
  isAgentRunning,
  messages,
  modelURI,
  onContinue,
}: {
  /** The chat a "Contact us" from the note sends feedback about. */
  chatId?: ChatId;
  isAgentRunning: boolean;
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[];
  modelURI: AIGatewayModelURI.Type | undefined;
  /** Sends the stopped turn again, on `modelURI` when one was just picked. */
  onContinue?: (modelURI?: AIGatewayModelURI.Type) => void;
}): ChatNote | undefined {
  const provider = providerOf(modelURI);
  const isOurs = provider === OUR_MODELS.providerType;
  const {
    data: status,
    dataUpdatedAt,
    isSignedIn,
    isSignedOut,
    refetch,
  } = useBillingStatus();
  // Whether a model on another connection could take a refused turn instead.
  const { data: modelsData } = useQuery(
    rpcClient.gateway.models.live.list.experimental_liveOptions(),
  );
  const hasOtherModel =
    modelsData?.models.some(
      (model) => model.params.provider !== OUR_MODELS.providerType,
    ) ?? false;
  const signIn = useInstrumentConnect();
  const { data: defaultModelURI } = useQuery(
    rpcClient.preferences.live.defaultModelURI.experimental_liveOptions(),
  );
  const { mutate: saveDefaultModel } = useMutation(
    rpcClient.preferences.setDefaultModelURI.mutationOptions(),
  );
  // When Start free trial sent the person to the website, so the trial
  // that starts there leads back into the chat.
  const [trialStartedAt, setTrialStartedAt] = useState<number>();
  const [dismissed, setDismissed] = useState<null | string>(null);
  const { dismiss, dismissals } = useDismissals();
  // Until the dismissals are read, every note they could hide waits.
  const isOfferDismissed = (key: string) =>
    dismissals === undefined ||
    isNoteDismissed({
      blocksOwnSend: false,
      dismissedAt: dismissals[dismissalKey.billingNote(key)]?.at,
      now: Date.now(),
    });
  const dismissOffer = (key: string) => {
    dismiss(dismissalKey.billingNote(key));
  };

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
    planStop && planStop.stop.provider === provider ? planStop : undefined;
  // A later answer on the same connection, in any chat, shows the usage
  // came back, whether or not the provider said when it would.
  const { data: usageBack = false } = useQuery({
    ...chatListOptions(),
    enabled: plan !== undefined && chatId !== undefined,
    select: (chats) =>
      chats.find((chat) => chat.id === chatId)?.usageBack === true,
  });

  // A note that names a reset redraws itself once it passes, so "until 3:40
  // PM" turns into Continue without waiting on anything else to change, and
  // one with no reset redraws as it ages (`untimedStopAge`).
  const resetsAt =
    billing?.kind === "blocked"
      ? billing.resetsAt
      : plan?.stop.kind === "usage-limit"
        ? (plan.stop.resetsAt ?? untimedStopAgesAt(plan.stop, now))
        : undefined;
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
        openReportDialog(
          feedbackReport({ chatId, surface: "usage-limit", tag: "other" }),
        );
        break;
      }
      case "continue": {
        onContinue?.();
        break;
      }
      case "sign-in": {
        void signIn.start({ purpose: "images" }).then((result) => {
          // One that went through is the window's to say.
          if (result && result.outcome.kind !== "ready") {
            showConnectToast(result, "instrument");
          }
        });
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
                      // A new chat on our models would stop the same way
                      // until the account changes, so it opens on the pick.
                      if (
                        billing.kind === "blocked" &&
                        (billing.outcome === "trial-ended" ||
                          billing.outcome === "access-revoked") &&
                        providerOf(defaultModelURI) === OUR_MODELS.providerType
                      ) {
                        saveDefaultModel({ modelURI: picked });
                      }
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
    const isReady = usageBack || hasUsageReturned(plan.stop, now);
    const age = isReady ? undefined : untimedStopAge(plan.stop, now);
    if (
      age !== "expired" &&
      !((isReady || age === "stale") && dismissed === key)
    ) {
      // Whether a ChatGPT, Claude or Grok plan has room again is the provider's to
      // say, so the note never holds a send: the next turn is how to find out.
      return {
        holdsSend: false,
        rank: isReady ? "ready" : age === "stale" ? "quiet" : "stop",
        render: (context) => (
          <PlanAccountNote
            context={context}
            isReady={isReady}
            isStale={age === "stale"}
            now={now}
            onContinue={(picked) => {
              // A model on the same plan meets the same stop.
              if (picked && providerOf(picked) === plan.stop.provider) {
                return;
              }
              setDismissed(key);
              onContinue?.(picked);
            }}
            onDismiss={() => {
              setDismissed(key);
            }}
            stop={plan.stop}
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
      : planStop && planStop.stop.provider !== provider
        ? planStop.messageId
        : undefined;
  if (stoppedOn && modelURI && dismissed !== `${stoppedOn}:switched`) {
    const key = `${stoppedOn}:switched`;
    const name = modelsData?.models
      .find((model) => model.uri === modelURI)
      ?.name.trim();
    return {
      holdsSend: false,
      rank: "ready",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton
              emphasis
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
          <span className="font-medium">
            {name ? `Ready to continue on ${name}` : "Ready to continue"}
          </span>
        </ReplyNote>
      ),
    };
  }

  // An image nothing connected could make, or that Instrument refused, in
  // any chat whatever its model: the free account, or what the account can
  // do about its plan. The image never stopped the chat, so the note holds
  // nothing back and can be set aside.
  const image = refused ? imageBlock(messages) : undefined;
  const imageNotice: BillingNotice | undefined =
    image?.kind === "sign-in"
      ? isSignedOut
        ? { kind: "sign-in" }
        : undefined
      : image && refused
        ? refusalNotice({
            blocked: "images",
            now,
            refusal: image.refusal,
            refusedAt: new Date(refused.metadata.createdAt),
            status,
            statusReadAt: dataUpdatedAt,
          })
        : undefined;
  const aboutImage = refused ? `${refused.id}:image` : "image";
  const imageKey =
    imageNotice && refused && `${aboutImage}:${noticeName(imageNotice)}`;
  // Dismissing an offer holds a week for the reason, across chats; a ready
  // note goes for this turn alone.
  const imageOffer =
    imageNotice && imageNotice.kind !== "resumed"
      ? noteDismissalKey("images", noticeName(imageNotice))
      : undefined;
  if (
    imageNotice &&
    imageKey &&
    dismissed !== imageKey &&
    !(imageOffer && isOfferDismissed(imageOffer))
  ) {
    const isReady = imageNotice.kind === "resumed";
    return {
      holdsSend: false,
      rank: isReady ? "ready" : "quiet",
      render: (context) => (
        <BillingNote
          context={context}
          icon={isReady ? undefined : ImageIcon}
          isBusy={signIn.waiting}
          isReady={isReady}
          quiet
          name={noticeName(imageNotice)}
          onAct={(action) => {
            if (action.kind === "continue") {
              setDismissed(imageKey);
            }
            act(action, aboutImage);
          }}
          onDismiss={() => {
            if (imageOffer) {
              dismissOffer(imageOffer);
            } else {
              setDismissed(imageKey);
            }
          }}
          step={nextStepFor(
            {
              blocked: "images",
              notice: imageNotice,
              otherModelCan: false,
              status,
            },
            now,
          )}
        />
      ),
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
 * forward it offers, and Change model beside it where another model could do
 * the job, or Add a provider where none could. A ready one, or one that asks nothing of the chat (signing in),
 * is neutral; the rest are a warning.
 */
function BillingNote({
  addsProvider = false,
  context,
  icon,
  isBusy = false,
  isReady,
  name,
  onAct,
  onDismiss,
  onModelPicked,
  quiet = false,
  step,
}: {
  /**
   * Offers Add a provider, whose sheet hands on to the model picker once
   * something connects, so the stopped turn can run on it.
   */
  addsProvider?: boolean;
  context: ChatNoteContext;
  icon?: typeof WarningIcon;
  /** A sign-in under way, which holds its button. */
  isBusy?: boolean;
  isReady: boolean;
  /** What the note is about (`noticeName`), for tests and the debug pages to find it by. */
  name: string;
  onAct: (action: NoticeAction) => void;
  onDismiss?: () => void;
  /** Runs the stopped turn on a model picked from the note's Change model. */
  onModelPicked?: (modelURI: AIGatewayModelURI.Type) => void;
  /**
   * Something that stopped on its own while the chat goes on (an image, a
   * search): neutral, never the warning a stopped chat gets.
   */
  quiet?: boolean;
  step: NextStep;
}) {
  const { action } = step;
  return (
    <ReplyNote
      action={
        <>
          {step.changeModel && (
            <ReplyNoteButton
              onClick={() => {
                context.openModelPicker(onModelPicked);
              }}
            >
              Change model
            </ReplyNoteButton>
          )}
          {addsProvider && (
            <ReplyNoteButton
              onClick={() => {
                openLogin(undefined, () => {
                  context.openModelPicker(onModelPicked);
                });
              }}
            >
              Add a provider
            </ReplyNoteButton>
          )}
          {action && (
            <ReplyNoteButton
              disabled={action.kind === "sign-in" && isBusy}
              emphasis={
                action.kind === "continue" ||
                action.kind === "choose-plan" ||
                action.kind === "sign-in" ||
                action.kind === "start-trial" ||
                action.kind === "update-card" ||
                action.kind === "upgrade" ||
                action.kind === "website"
              }
              onClick={() => {
                onAct(action);
              }}
            >
              {action.kind === "sign-in" && (
                <FcGoogle className="size-3.5 rounded-full bg-white p-px" />
              )}
              {action.label}
            </ReplyNoteButton>
          )}
        </>
      }
      data-billing-notice={name}
      icon={icon ?? (isReady ? CheckCircleIcon : WarningIcon)}
      line={step.line}
      nudge={context.nudge}
      onDismiss={onDismiss}
      tone={isReady || quiet ? "neutral" : "warn"}
    >
      <span className="font-medium">{step.title}</span>
    </ReplyNote>
  );
}

/**
 * A stop the person's own ChatGPT, Claude or Grok plan made: when its usage
 * comes back, with Change model and where to see its usage beside it
 * (ChatGPT's own page, or the plan's row in Settings), and Try again, since
 * usage bought on the provider's site comes back before any reset it named.
 * Continue once the reset has passed or the connection has answered since.
 * A limit with no reset time, once stale, says only that it stopped the chat,
 * and can be set aside.
 */
function PlanAccountNote({
  context,
  isReady,
  isStale,
  now,
  onContinue,
  onDismiss,
  stop,
  usageBack,
}: {
  context: ChatNoteContext;
  isReady: boolean;
  /** A limit with no reset time, old enough that it may well be gone. */
  isStale: boolean;
  now: Date;
  /** Sends the stopped turn again, on `modelURI` when one was just picked. */
  onContinue: (modelURI?: AIGatewayModelURI.Type) => void;
  onDismiss: () => void;
  stop: PlanAccountStop;
  usageBack: boolean;
}) {
  const openSettings = useOpenSettings();
  const openUsage = useOpenChatGPTUsage();
  const { line, title } = planAccountNoteText(stop, now, usageBack);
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
              emphasis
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
        onDismiss={onDismiss}
        tone="neutral"
      >
        <span className="font-medium">{title}</span>
      </ReplyNote>
    );
  }
  if (isReady) {
    return (
      <ReplyNote
        action={
          <ReplyNoteButton
            emphasis
            onClick={() => {
              onContinue();
            }}
          >
            Continue
          </ReplyNoteButton>
        }
        data-plan-account-note="usage-returned"
        icon={CheckCircleIcon}
        onDismiss={onDismiss}
        tone="neutral"
      >
        <span className="font-medium">{title}</span>
      </ReplyNote>
    );
  }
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
          {stop.kind === "not-eligible" ? (
            // Its row in Settings is where another account is signed in to.
            <ReplyNoteButton
              onClick={() => {
                openSettings({ setting: stop.provider, tab: "Providers" });
              }}
            >
              Use another account
            </ReplyNoteButton>
          ) : stop.provider === "chatgpt-account" ? (
            <ReplyNoteButton
              onClick={() => {
                openUsage();
              }}
            >
              Manage usage
            </ReplyNoteButton>
          ) : (
            <ReplyNoteButton
              onClick={() => {
                openSettings(
                  stop.provider === "claude-account"
                    ? {
                        providerUsage: "claude-account",
                        setting: "claude-account",
                        tab: "Providers",
                      }
                    : { setting: stop.provider, tab: "Providers" },
                );
              }}
            >
              See usage
            </ReplyNoteButton>
          )}
          {stop.kind === "usage-limit" && (
            <ReplyNoteButton
              emphasis
              onClick={() => {
                onContinue();
              }}
            >
              Try again
            </ReplyNoteButton>
          )}
        </>
      }
      data-plan-account-note={stop.kind}
      icon={WarningIcon}
      line={line}
      nudge={context.nudge}
      tone="warn"
    >
      <span className="font-medium">{title}</span>
    </ReplyNote>
  );
}

/**
 * What the last turn's last image call ran into: nothing connected that
 * makes images (`sign-in`, since an account would), or Instrument's refusal
 * for the plan. The turn is every reply since the last thing the person said.
 */
function imageBlock(
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[],
):
  | { kind: "refused"; refusal: BillingRefusal }
  | { kind: "sign-in" }
  | undefined {
  const part = lastTurnParts(messages).findLast(
    (candidate) => candidate.type === "tool-generate_image",
  );
  if (
    part?.type !== "tool-generate_image" ||
    part.state !== "output-available" ||
    part.output.state !== "failure"
  ) {
    return undefined;
  }
  if (part.output.errorType === "no-image-model") {
    return { kind: "sign-in" };
  }
  return part.output.errorType === "refused" && part.output.refusal
    ? { kind: "refused", refusal: part.output.refusal }
    : undefined;
}

/** The parts of the replies since the last thing the person said, in order. */
function lastTurnParts(
  messages: readonly (SessionMessage.WithParts | TranscriptMessage)[],
): (SessionMessagePart.Type | TranscriptPart)[] {
  const start = messages.findLastIndex((message) => message.role === "user");
  return messages
    .slice(start + 1)
    .flatMap(
      (message): (SessionMessagePart.Type | TranscriptPart)[] => message.parts,
    );
}
