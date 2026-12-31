import {
  type ConnectOutcome,
  type ConnectProvider,
  type WrongAccount,
} from "@instrument-org/shared";
import { type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";

import { describeWhen } from "./billing";

/**
 * The words for how connecting a provider ended, one function per surface:
 * a page (setup, and the Add a provider sheet's answer), the line under a
 * button or a row, a toast, and the note above the reply box. Every surface
 * draws from these, so an answer reads the same wherever it shows.
 *
 * `canceled` has no words anywhere: the person did it. Network trouble has
 * none of its own either; the window's network pill says that, and here it
 * reads as `failed` or `timed-out`.
 */

/** Grok connection copy shared by provider settings and the unmade video card. */
export const GROK_CONNECT_COPY = {
  caption: "Use your own paid Grok or X subscription.",
};

/** What each provider is called. */
export const CONNECT_NAMES: Record<ConnectProvider, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
  grok: "Grok",
  instrument: APP_NAME,
};

/**
 * The plans each subscription counts, as setup's subscription list and the
 * Add a provider sheet say them.
 */
export const CONNECT_PLANS: Record<
  Exclude<ConnectProvider, "instrument">,
  string
> = {
  chatgpt: "Plus, Pro or another paid plan",
  claude: "Pro, Max or another paid plan",
  grok: "Plus, Premium or another paid plan",
};

interface Context {
  /** Whether the Instrument account has a plan or trial, where that is known. */
  hasPlan?: boolean;
  /** What the Instrument account includes with no plan, for a sign-in that was for it. */
  included?: string;
  /** The model the sign-in made the default, when it made one. */
  modelName?: string;
  now?: Date;
}

export interface ConnectPageCopy {
  subtitle: string;
  title: string;
}

/**
 * Where a subscription's sign-in stands while setup waits on it: Claude Code
 * getting ready before the browser opens, the browser having it, or back from
 * the browser while the account is connected and its plan checked.
 */
export type WaitingStage = "back" | "browser" | "preparing";

/** The waiting page's title and any line under it, for each stage. */
export function waitingPageCopy(
  provider: Exclude<ConnectProvider, "instrument">,
  stage: WaitingStage,
): { subtitle?: string; title: string } {
  const name = CONNECT_NAMES[provider];
  switch (stage) {
    case "back": {
      return {
        title: `You’re signed in to ${name}`,
      };
    }
    case "browser": {
      return {
        subtitle: `Sign in to ${name}, then return here.`,
        title: "Finish in your browser",
      };
    }
    case "preparing": {
      return {
        subtitle: "Your browser will open next so you can sign in.",
        title: "Downloading Claude Code",
      };
    }
  }
}

/** What a sign-in the browser finished as the wrong account says, wherever it shows. */
function wrongAccountCopy(outcome: WrongAccount, provider: ConnectProvider) {
  switch (outcome.kind) {
    case "already-added": {
      return {
        line: `You signed in to ${outcome.account}. To add another one, switch accounts in your browser first.`,
        title: "You’ve already added this account",
      };
    }
    case "different-account": {
      return {
        line: `You signed in to ${outcome.signedIn}. Sign in to ${outcome.asked} to keep using it here.`,
        title: `That’s a different ${CONNECT_NAMES[provider]} account`,
      };
    }
  }
}

/** A page's title and the line under it. */
export function connectPageCopy(
  outcome: ConnectOutcome,
  provider: ConnectProvider,
  { modelName, now = new Date() }: Context = {},
): ConnectPageCopy | undefined {
  const name = CONNECT_NAMES[provider];
  switch (outcome.kind) {
    case "already-added":
    case "different-account": {
      const { line, title } = wrongAccountCopy(outcome, provider);
      return { subtitle: line, title };
    }
    case "canceled": {
      return undefined;
    }
    case "declined": {
      return provider === "chatgpt"
        ? {
            subtitle: `Continue with ChatGPT again and allow ${APP_NAME} to use your subscription.`,
            title: `${APP_NAME} can’t use your ChatGPT subscription yet`,
          }
        : {
            subtitle: "Try again, or choose another way to use AI.",
            title: `You didn’t finish signing in ${signInTo(provider)}`,
          };
    }
    case "failed": {
      return {
        subtitle:
          "Something went wrong. Try again, or choose another way to use AI.",
        title: `Couldn’t sign in ${signInTo(provider)}`,
      };
    }
    case "no-plan": {
      return {
        subtitle: `${noPlanReason(provider)} Upgrade and try again, or choose another way to use AI.`,
        title: noPlanTitle(provider),
      };
    }
    case "out-of-usage": {
      return {
        subtitle: [
          usageLimitReason(outcome.resetsAt, now),
          `Continue to use ${CONNECT_NAMES[provider]} ${outcome.resetsAt ? "then" : "once your limit resets"}, or choose another way to use AI.`,
        ]
          .filter(Boolean)
          .join(" "),
        title: outOfUsageTitle(provider),
      };
    }
    case "ready": {
      return {
        subtitle: readyLine(provider, modelName),
        title:
          provider === "instrument"
            ? `You’re signed in to ${APP_NAME}`
            : `${name} is ready to use`,
      };
    }
    case "sign-up-refused": {
      return {
        // copy: neil
        subtitle: `You can still use ${APP_NAME} today with your own paid AI subscription or API key.`,
        title: `${APP_NAME} isn’t open to new accounts yet`,
      };
    }
    case "signed-out": {
      return {
        subtitle: `Sign in to ${name} again to use your subscription here.`,
        title: `You’re signed out of ${name}`,
      };
    }
    case "timed-out": {
      return {
        subtitle: `${APP_NAME} couldn’t check your ${name} subscription. Try again, or choose another way to use AI.`,
        title: `${name} didn’t answer in time`,
      };
    }
  }
}

/** One short sentence under a button or a row: a sign-in that didn't land. */
export function connectLine(
  outcome: ConnectOutcome,
  provider: ConnectProvider,
  { now = new Date() }: Context = {},
): string | undefined {
  const name = CONNECT_NAMES[provider];
  switch (outcome.kind) {
    case "already-added":
    case "different-account": {
      return wrongAccountCopy(outcome, provider).line;
    }
    case "canceled":
    case "ready": {
      return undefined;
    }
    case "declined": {
      return provider === "chatgpt"
        ? `Continue again and allow ${APP_NAME} to use your subscription.`
        : "You didn’t finish signing in.";
    }
    case "failed": {
      return "Something went wrong. Try again.";
    }
    case "no-plan": {
      return provider === "instrument"
        ? undefined
        : `${noPlanTitle(provider)}.`;
    }
    case "out-of-usage": {
      return outOfUsageLine(provider, outcome.resetsAt, now);
    }
    case "sign-up-refused": {
      return `${APP_NAME} isn’t open to new accounts yet.`;
    }
    case "signed-out": {
      return "You’re signed out. Sign in again.";
    }
    case "timed-out": {
      return `${name} didn’t answer in time. Try again.`;
    }
  }
}

export interface ConnectToastCopy {
  description?: string;
  /** An answer that went wrong, said as an error toast. */
  isError: boolean;
  /** What pressing to go through the sign-in again is called, where that may help. */
  retry?: string;
  title: string;
}

/** A toast, for a surface that has no room of its own to say it, like Settings. */
export function connectToast(
  outcome: ConnectOutcome,
  provider: ConnectProvider,
  { hasPlan = true, included, modelName, now = new Date() }: Context = {},
): ConnectToastCopy | undefined {
  const name = CONNECT_NAMES[provider];
  switch (outcome.kind) {
    case "already-added":
    case "different-account": {
      const { line, title } = wrongAccountCopy(outcome, provider);
      return {
        description: line,
        isError: true,
        retry: "Try again",
        title,
      };
    }
    case "canceled": {
      return undefined;
    }
    case "declined": {
      // Saying no on the service's page was the person's own choice, except
      // that ChatGPT also answers this for plan access left unchecked.
      return provider === "chatgpt"
        ? {
            description: `Continue with ChatGPT again and allow ${APP_NAME} to use your subscription.`,
            isError: true,
            retry: "Continue",
            title: `${APP_NAME} can’t use your ChatGPT subscription yet`,
          }
        : undefined;
    }
    case "failed": {
      return {
        isError: true,
        retry: "Try again",
        title: `Couldn’t sign in ${signInTo(provider)}`,
      };
    }
    case "no-plan": {
      return {
        description: noPlanReason(provider),
        isError: true,
        title: noPlanTitle(provider),
      };
    }
    case "out-of-usage": {
      return {
        description: usageLimitReason(outcome.resetsAt, now),
        isError: true,
        title: outOfUsageTitle(provider),
      };
    }
    case "ready": {
      return {
        description: hasPlan
          ? // A new default model is news; where its models are gives way to
            // which of several accounts it was.
            modelName === undefined && outcome.account !== undefined
            ? outcome.account.label
            : readyLine(provider, modelName)
          : included && `You can use ${included} with any AI.`,
        isError: false,
        title:
          provider === "instrument"
            ? `Signed in to ${APP_NAME}`
            : `Connected your ${name} account`,
      };
    }
    case "sign-up-refused": {
      return {
        description:
          "You can still use your own ChatGPT, Claude or Grok subscription.",
        isError: true,
        title: `${APP_NAME} isn’t open to new accounts yet`,
      };
    }
    case "signed-out": {
      return {
        description: `Sign in to ${name} again to use your subscription here.`,
        isError: true,
        retry: "Sign in",
        title: `You’re signed out of ${name}`,
      };
    }
    case "timed-out": {
      return {
        description: `${APP_NAME} couldn’t check your ${name} subscription. Try again.`,
        isError: true,
        retry: "Try again",
        title: `${name} didn’t answer in time`,
      };
    }
  }
}

/**
 * The note above the reply box once a turn on the plan stopped: only the
 * answers a turn can stop on have one.
 */
export function connectNote(
  outcome: ConnectOutcome,
  provider: Exclude<ConnectProvider, "instrument">,
  { now = new Date() }: Context = {},
): string | undefined {
  const name = CONNECT_NAMES[provider];
  switch (outcome.kind) {
    case "no-plan": {
      return `${noPlanTitle(provider)}.`;
    }
    case "out-of-usage": {
      return outOfUsageLine(provider, outcome.resetsAt, now);
    }
    case "signed-out": {
      return `You’re signed out of ${name}.`;
    }
    case "already-added":
    case "canceled":
    case "declined":
    case "different-account":
    case "failed":
    case "ready":
    case "sign-up-refused":
    case "timed-out": {
      return undefined;
    }
  }
}

/** "to ChatGPT", or "with Google" for Instrument, whose sign-in is Google's. */
function signInTo(provider: ConnectProvider) {
  return provider === "instrument"
    ? "with Google"
    : `to ${CONNECT_NAMES[provider]}`;
}

function noPlanTitle(provider: ConnectProvider) {
  return `Your ${CONNECT_NAMES[provider]} account doesn’t have a paid plan`;
}

function noPlanReason(provider: ConnectProvider) {
  if (provider === "instrument") {
    return `This account doesn’t have an ${APP_NAME} plan.`;
  }
  const reason = `${APP_NAME} only works with paid ${CONNECT_NAMES[provider]} plans.`;
  // Grok's plan can be paid through X, which counts only once the X
  // account is linked to the xAI account that signed in.
  return provider === "grok"
    ? `${reason} If you pay through X, link your X account at accounts.x.ai.`
    : reason;
}

/**
 * The page for an OpenRouter key whose account has nothing to spend.
 * OpenRouter still serves its free models with no credits, so the line says
 * most models rather than all of them.
 */
export function noCreditsPageCopy() {
  return {
    otherKey: "Use a different API key",
    retry: "I’ve added credits. Try again",
    stillNone:
      "OpenRouter still shows no credits. It can take a minute for new ones to show up.",
    subtitle: `${APP_NAME} needs credits on the account to use most OpenRouter models. Add some and try again, or choose another way to use AI.`,
    title: "Your OpenRouter account has no credits",
  } satisfies ConnectPageCopy & Record<string, string>;
}

/** "Your limit resets at 3:40 PM.", when the provider said when. */
function usageLimitReason(resetsAt: string | undefined, now: Date) {
  return resetsAt
    ? `Your limit resets ${resetsWhen(new Date(resetsAt), now)}.`
    : undefined;
}

/**
 * When a usage limit resets, after "resets": "at 3:40 PM", "tomorrow at
 * 9:12 AM", "Monday at 9:12 AM", "on November 5".
 */
export function resetsWhen(resetsAt: Date, now: Date) {
  const when = describeWhen(resetsAt, now);
  return /^(at|tomorrow) |^\w+day at /.test(when) ? when : `on ${when}`;
}

/** What the limit a plan reached is called: "You’ve reached your Claude usage limit". */
export function outOfUsageTitle(provider: ConnectProvider) {
  return `You’ve reached your ${CONNECT_NAMES[provider]} usage limit`;
}

function outOfUsageLine(
  provider: ConnectProvider,
  resetsAt: string | undefined,
  now: Date,
) {
  const name = CONNECT_NAMES[provider];
  return resetsAt
    ? `Your ${name} usage limit resets ${resetsWhen(new Date(resetsAt), now)}.`
    : `${outOfUsageTitle(provider)}.`;
}

function readyLine(provider: ConnectProvider, modelName: string | undefined) {
  if (provider === "instrument") {
    return `New chats can use ${APP_NAME}’s AI models.`;
  }
  return modelName
    ? `New chats use ${modelName} from your subscription.`
    : "Its models are in the model picker.";
}

/**
 * What Instrument's own row says beside the subscriptions, from the server's
 * offer: a free trial when one can start, otherwise signing in to choose a
 * plan. `useOfferCopy` is how a surface reads it.
 */
export function offerCopy(offer: RPCOutput["billing"]["offer"] | undefined): {
  action: string;
  isTrial: boolean;
  line: string;
  title: string;
} {
  const trial = offer?.trial;
  if (trial && trial.available !== false) {
    return {
      action: "Start free trial",
      isTrial: true,
      line: `Sign in with Google for ${String(trial.days)} days free.${trial.cardRequired ? "" : " No card needed."}`,
      title: `Try ${APP_NAME} free`,
    };
  }
  return {
    action: "Sign in",
    isTrial: false,
    line: "Sign in with Google and choose a plan.",
    title: APP_NAME,
  };
}
