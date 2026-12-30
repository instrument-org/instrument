import { displayLocale } from "@/client/lib/display-locale";
import { missedTimesWords } from "@/client/lib/schedule-times";
import { isSignInAccountType, SIGN_IN_ACCOUNT_NAMES } from "@/shared/notices";
import { daysAhead, runTimeWords } from "@/shared/run-time-words";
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
  plan: `${APP_NAME} needs a plan.`,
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

/** What a run is refused for with no one signed in, or with a key that doesn't work. */
function signedOutWords(provider: UnfinishedRun["provider"]): string {
  if (provider?.type === OUR_PROVIDER_CONFIG.type) {
    return `You’re signed out of ${APP_NAME}.`;
  }
  return provider && isSignInAccountType(provider.type)
    ? `You’re signed out of ${SIGN_IN_ACCOUNT_NAMES[provider.type]}.`
    : "The API key didn’t work.";
}

/**
 * Why a scheduled chat's run didn't finish, as its row on the Scheduled chats
 * page says it: "Didn’t run today at 8:00 AM", "Stopped partway today at 7:32
 * AM, when Instrument closed".
 */
export function unfinishedRunWords(
  run: Pick<
    UnfinishedRun,
    "first" | "last" | "partway" | "provider" | "reason" | "refusal"
  >,
  {
    computer = "another computer",
    isOnce,
    isSignedIn,
    now,
  }: {
    /** The other computer's name, for a run it missed. */
    computer?: string;
    /** Whether the schedule has a single run in all (`runsOnce`). */
    isOnce: boolean;
    /** Whether what refused it for a sign-in is signed in again. */
    isSignedIn: boolean;
    now: number;
  },
): string {
  const stopped = `Stopped ${run.partway ? "partway " : ""}${runTimeWords(run.last, now, displayLocale, { inSentence: true })}`;
  switch (run.reason) {
    case "appClosed": {
      const missed = `Didn’t run ${missedTimesWords(run, now)}`;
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
      return `Didn’t run ${missedTimesWords(run, now)} on ${computer}`;
    }
    case "refused": {
      const what = run.partway
        ? stopped
        : `Didn’t run ${missedTimesWords(run, now)}`;
      if (run.refusal === "sign-in") {
        return isSignedIn ? what : `${what}. ${signedOutWords(run.provider)}`;
      }
      return run.refusal ? `${what}. ${REFUSAL_LINES[run.refusal]}` : what;
    }
  }
}
