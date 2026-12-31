import { missedTitle, stoppedTitle } from "@/client/lib/schedule-times";
import { isSignInAccountType, SIGN_IN_ACCOUNT_NAMES } from "@/shared/notices";
import { accountLine } from "@/client/lib/sign-in-accounts";
import { daysAhead } from "@/shared/run-time-words";
import { APP_NAME, OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import {
  nextRunTimes,
  type Schedule,
  type UnfinishedRun,
} from "@instrument-org/workspace/client";

const DAY_MS = 24 * 60 * 60 * 1000;

/** What refused a run, each a sentence of its own; a sign-in names what is signed out of (`signedOutWords`). */
const REFUSAL_LINES = {
  content: "Blocked by the provider’s content rules.",
  disk: "Your disk is full.",
  model: "Its model isn’t available.",
  payment: "Your payment didn’t go through.",
  plan: `You need an ${APP_NAME} plan.`,
  "too-long": "Too long for this model.",
  unsendable: "Content the model refused.",
  usage: "Usage limit reached.",
} as const satisfies Record<
  Exclude<NonNullable<UnfinishedRun["refusal"]>, "sign-in">,
  string
>;

/** Whether a rule has a single run in all, past or to come. */
export function runsOnce({ start, timeZone, ...rule }: Schedule["rule"]) {
  // Its clock time read as UTC is within a day of when it is anywhere.
  const before = Date.parse(`${start}Z`) - 2 * DAY_MS;
  return nextRunTimes({ ...rule, start, timeZone }, before, 2).length === 1;
}

/** What a run is refused for with no one signed in, or with a key that doesn't work; `account` is which of several was signed out. */
function signedOutWords(
  provider: UnfinishedRun["provider"],
  account: string | undefined,
): string {
  if (provider?.type === OUR_PROVIDER_CONFIG.type) {
    return `You’re signed out of ${APP_NAME}.`;
  }
  if (provider && isSignInAccountType(provider.type)) {
    const signedOut = `You’re signed out of ${SIGN_IN_ACCOUNT_NAMES[provider.type]}`;
    return account ? accountLine(signedOut, account) : `${signedOut}.`;
  }
  return "The API key didn’t work.";
}

/**
 * Why a scheduled chat's run didn't finish, as its row on the Scheduled chats
 * page says it, with the computer where there are several: "Didn’t run today
 * at 8:00 AM on Nora’s iMac", "Stopped partway today at 7:32
 * AM, when Instrument closed".
 */
export function unfinishedRunWords(
  run: Pick<
    UnfinishedRun,
    "first" | "last" | "partway" | "provider" | "reason" | "refusal"
  >,
  {
    account,
    computer,
    isOnce,
    isSignedIn,
    now,
  }: {
    /** The label of the account it runs on, where there are several of its subscription. */
    account?: string;
    /** The computer that runs the schedule, where the person has more than one. */
    computer?: string;
    /** Whether the schedule has a single run in all (`runsOnce`). */
    isOnce: boolean;
    /** Whether what refused it for a sign-in is signed in again. */
    isSignedIn: boolean;
    now: number;
  },
): string {
  const on = computer === undefined ? "" : ` on ${computer}`;
  const stopped = `${stoppedTitle(run, now)}${on}`;
  const missed = `${missedTitle(run, now)}${on}`;
  switch (run.reason) {
    case "appClosed": {
      return isOnce
        ? `${missed}. It was only set for ${daysAhead(run.last, now) === 0 ? "today" : "that day"}.`
        : missed;
    }
    case "cutOff": {
      return `${stopped}, when ${APP_NAME} closed`;
    }
    case "failed": {
      return `${stopped}. It ran into a problem.`;
    }
    case "otherComputer": {
      return missed;
    }
    case "refused": {
      const what = run.partway ? stopped : missed;
      if (run.refusal === "sign-in") {
        return isSignedIn
          ? what
          : `${what}. ${signedOutWords(run.provider, account)}`;
      }
      return run.refusal ? `${what}. ${REFUSAL_LINES[run.refusal]}` : what;
    }
  }
}
