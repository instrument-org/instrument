import {
  getNoticesStore,
  type NoticesStore,
} from "@/electron-main/stores/machine/notices";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  FEEDBACK_FOLLOW_UPS,
  FEEDBACK_QUESTION,
  type FeedbackAnswer,
  type FeedbackFollowUp,
  type MissedPart,
  WRITTEN_FOLLOW_UP_IDS,
} from "@/shared/feedback-question";
import { type ReportInput } from "@/shared/problem-reports";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { app, BrowserWindow } from "electron";
import ms from "ms";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { createScopedLogger } from "./electron-logger";
import { workspaceMachineDir } from "./get-workspace-folder";
import { installedDay, updateCardClosedSinceLaunch } from "./notices";
import { sendReport } from "./problem-reports";
import { testSource } from "./test-source";

const log = createScopedLogger("FeedbackQuestion");

/** The day of use the question is first asked on. */
const ASK_ON_DAY = 3;

/** How many more days of use a question nobody answers stays up for. */
const UNANSWERED_DAYS = 3;

/** How long until it is asked again, once answered or closed. */
const ASK_AGAIN_MS = ms("90 days");

/** How old a copy that never counted its days is taken to be past its first ones. */
const LONG_INSTALLED_MS = ms("7 days");

/** How long an answer that couldn't be sent is kept to try again. */
const KEEP_UNSENT_MS = ms("30 days");

/** How long after a chat settles its own card asking how it went has had time to be added. */
const RATING_CARD_WAIT_MS = ms("5 seconds");

/** The surface the reports service files these under. */
const SURFACE = "sidebar-question";

type State = NonNullable<NoticesStore["feedbackQuestion"]>;

// Asked for in this launch, and not on screen yet.
let isDue = false;
let hasOpened = false;
let sending: Promise<void> = Promise.resolve();

/** The day a moment falls on, on this computer's clock, as `Sat Dec 26 2026`. */
const dayOf = (at: number) => new Date(at).toDateString();

/**
 * What is kept about the question, or how it starts: a copy installed well
 * before its days were counted counts today as the day the question is due.
 */
function stateAt(now: number): State {
  const kept = getNoticesStore().get("feedbackQuestion");
  if (kept) {
    return kept;
  }
  const installed = installedDay();
  const isLongInstalled =
    installed !== null && now - Date.parse(installed) >= LONG_INSTALLED_MS;
  return { days: isLongInstalled ? ASK_ON_DAY - 1 : 0 };
}

function keep(state: State) {
  getNoticesStore().set("feedbackQuestion", state);
}

/** Puts the question away until it is next asked. */
function putAway(state: State, now: number): State {
  isDue = false;
  return { ...state, notBefore: now + ASK_AGAIN_MS, shownOnDay: undefined };
}

/** Counts today as a day the app was used, and puts away a question left unanswered for too many of them. */
export function noteUse(now = Date.now()) {
  const state = stateAt(now);
  const today = dayOf(now);
  if (state.lastDay === today) {
    return;
  }
  const used = { ...state, days: state.days + 1, lastDay: today };
  keep(
    used.shownOnDay !== undefined &&
      used.days - used.shownOnDay > UNANSWERED_DAYS
      ? putAway(used, now)
      : used,
  );
}

/** Whether a chat asked how it went today, which is enough asking for one day. */
async function ratingCardShownOn(day: string): Promise<boolean> {
  try {
    const { lastShownAt } = z
      .object({ lastShownAt: z.coerce.date() })
      .parse(
        JSON.parse(
          await fs.readFile(
            path.join(
              workspaceMachineDir(),
              WORKSPACE_MACHINE_ENTRIES.ratingCards,
            ),
            "utf8",
          ),
        ),
      );
    return dayOf(lastShownAt.getTime()) === day;
    // oxlint-disable-next-line studio/no-read-error-as-missing -- nothing writes this back; the worst a failed read does is ask on the same day
  } catch {
    // No card has ever been shown, or its file can't be read.
    return false;
  }
}

/** Asks the question when it is time: enough days of use, and not asked lately. */
export async function askWhenDue(now = Date.now()): Promise<void> {
  const { days, notBefore = 0 } = stateAt(now);
  if (
    days < ASK_ON_DAY ||
    now < notBefore ||
    (await ratingCardShownOn(dayOf(now)))
  ) {
    return;
  }
  isDue = true;
  publisher.publish("notices.updated", null);
}

/**
 * Whether the app may ask how it is doing, here or with a chat's rating card:
 * only in an installed release, while Ask for feedback is on.
 * FORCE_FEEDBACK_QUESTION=true lets any other run ask on the same schedule, to
 * work on either card.
 */
export function mayAskForFeedback(): boolean {
  return (
    (!testSource() || process.env.FORCE_FEEDBACK_QUESTION === "true") &&
    getMachinePreferences().get("offerFeedback")
  );
}

/**
 * Whether the question is up. The What's new card goes first in its place,
 * and once that is closed the question waits for the app to open again.
 */
export function isFeedbackQuestionUp(): boolean {
  if (!mayAskForFeedback() || updateCardClosedSinceLaunch()) {
    return false;
  }
  return isDue || stateAt(Date.now()).shownOnDay !== undefined;
}

/** Notes that the question is on screen, which its days unanswered count from. */
export function noteFeedbackQuestionShown(now = Date.now()) {
  const state = stateAt(now);
  if (state.shownOnDay === undefined && isFeedbackQuestionUp()) {
    keep({ ...state, shownOnDay: state.days });
  }
}

/** Closes the question without an answer. */
export function closeFeedbackQuestion(now = Date.now()) {
  keep(putAway(stateAt(now), now));
}

/** Takes the answer pressed: it is sent, and the question is put away. */
export function answerFeedbackQuestion(
  answer: Pick<FeedbackAnswer, "id" | "label">,
  now = Date.now(),
): Promise<void> {
  keep({
    ...putAway(stateAt(now), now),
    answerReport: undefined,
    unsent: {
      answer: {
        answer: answer.id,
        automatic: false,
        kind: "feedback",
        note: `${answer.label}\n\n${FEEDBACK_QUESTION}`,
        surface: SURFACE,
        title: answer.label,
      },
      at: now,
    },
  });
  return sendUnsentAnswers(now);
}

/** Takes what the person said next, a part they picked or their own words, sent as an answer to their first. */
export function answerFeedbackFollowUp(
  followUp: FeedbackFollowUp,
  said: { note: string } | { part: MissedPart },
  now = Date.now(),
): Promise<void> {
  const state = stateAt(now);
  const report: ReportInput = {
    answer: "part" in said ? said.part.id : WRITTEN_FOLLOW_UP_IDS[followUp],
    automatic: false,
    kind: "feedback",
    note: `${"part" in said ? said.part.label : said.note}\n\n${FEEDBACK_FOLLOW_UPS[followUp]}`,
    surface: SURFACE,
    title: FEEDBACK_FOLLOW_UPS[followUp],
  };
  keep({ ...state, unsent: { at: now, ...state.unsent, followUp: report } });
  return sendUnsentAnswers(now);
}

/**
 * Sends what was answered, the first answer before what follows it, since the
 * second names the first's report. One that can't be sent stays kept for the
 * next time the app is used, so an answer given offline still arrives.
 */
export function sendUnsentAnswers(now = Date.now()): Promise<void> {
  sending = sending.then(async () => {
    try {
      const { unsent } = stateAt(now);
      if (!unsent) {
        return;
      }
      if (now - unsent.at > KEEP_UNSENT_MS) {
        keep({ ...stateAt(now), unsent: undefined });
        return;
      }
      if (unsent.answer) {
        const { id } = await sendReport(unsent.answer);
        const state = stateAt(now);
        keep({
          ...state,
          answerReport: id,
          unsent: state.unsent && { ...state.unsent, answer: undefined },
        });
      }
      const { answerReport, unsent: left } = stateAt(now);
      if (left?.followUp) {
        await sendReport({ ...left.followUp, answer_to: answerReport });
      }
      keep({ ...stateAt(now), unsent: undefined });
    } catch (error) {
      log.warn("Could not send an answer, so it is kept for later", error);
    }
  });
  return sending;
}

/** Asks the question, when it is due, once a chat has finished. */
export function askOnceChatFinished() {
  setTimeout(() => void askWhenDue(), RATING_CARD_WAIT_MS).unref();
}

/** Counts the days the app is used, and asks the question, when it is due, as the app opens. */
export function startFeedbackQuestion() {
  const used = () => {
    noteUse();
    void sendUnsentAnswers();
    if (!hasOpened) {
      hasOpened = true;
      void askWhenDue();
    }
  };
  // Opened by the person rather than started behind them: a window in front.
  app.on("browser-window-focus", used);
  if (BrowserWindow.getFocusedWindow()) {
    used();
  }
}
