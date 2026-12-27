import {
  type SetupFacts,
  type SetupRecord,
  type SetupState,
  SETUP_STEPS,
  type SetupStep,
} from "@/shared/setup";

/**
 * When the Mac app's bundle ID changed (3.0.0). macOS keys notification
 * permission by bundle ID, so an answer recorded before it was given to the
 * old app and leaves the new one never asked.
 */
const MAC_BUNDLE_ID_CHANGED_AT = Date.parse("2026-12-04T21:18:46Z");

function isAnsweredBeforeBundleIdChange(record: SetupRecord): boolean {
  const at = record.answered.notifications;
  return at !== undefined && Date.parse(at) < MAC_BUNDLE_ID_CHANGED_AT;
}

/**
 * Whether `step` has an answer that still counts. A notifications answer
 * from before the bundle ID changed doesn't while macOS can still ask
 * (`notificationsAskable`, which only a Mac reads as true).
 */
function isAnswered(
  facts: SetupFacts,
  record: SetupRecord,
  step: SetupStep,
): boolean {
  if (record.answered[step] === undefined) {
    return false;
  }
  return !(
    step === "notifications" &&
    facts.notificationsAskable &&
    isAnsweredBeforeBundleIdChange(record)
  );
}

/**
 * The steps asked only before setup finishes: someone already in the app
 * has no use for them, so a later build adding one never brings setup back.
 */
const ASKED_BEFORE_FINISHING = new Set<SetupStep>([
  "apps",
  "text-size",
  "welcome-back",
]);

/**
 * When each step has something to ask, by the facts and the record. A step
 * a person can't do here (notifications off macOS) is never needed, so it
 * is skipped rather than shown. Choosing AI also asks an Instrument account
 * with no plan and no AI of its own, whose way on is the website's plans.
 */
const NEEDED: Record<
  SetupStep,
  (facts: SetupFacts, record: SetupRecord) => boolean
> = {
  apps: (_facts, record) => record.finishedAt === undefined,
  "free-account": (facts) => facts.hasUsableAI && !facts.hasInstrumentAccount,
  folder: (facts) => !facts.folderSettled,
  look: () => true,
  model: () => true,
  notifications: (facts) => facts.notificationsAskable,
  "text-size": (_facts, record) => record.finishedAt === undefined,
  "choose-ai": (facts) =>
    !facts.hasUsableAI ||
    (facts.hasInstrumentAccount &&
      !facts.isCheckingPlan &&
      !facts.hasInstrumentPlan &&
      !facts.hasOwnAI),
  "welcome-back": (facts, record) =>
    facts.testedBefore && record.finishedAt === undefined,
};

/**
 * The step setup is on: the first one that is needed and not answered, or
 * none. Before finishing, a fact settles a step as surely as an answer
 * does. Finishing answers every step, so afterwards only a step a later
 * build added (or notifications answered before the bundle ID changed) can
 * come up, and a fact that turns (signing out of every AI,
 * the folder back in app data) never reopens setup. With no workspace yet,
 * whatever the record says, the folder step is the one: nothing else can
 * run until it places one. A step in `skipped` is never needed.
 */
export function currentSetupStep(
  facts: SetupFacts,
  record: SetupRecord,
  skipped: ReadonlySet<SetupStep> = new Set(),
): null | SetupStep {
  if (!facts.hasWorkspace) {
    return "folder";
  }
  return (
    SETUP_STEPS.find(
      (step) =>
        !skipped.has(step) &&
        !isAnswered(facts, record, step) &&
        NEEDED[step](facts, record),
    ) ?? null
  );
}

/**
 * Setup is back after finishing, for only the steps added since. Not for a
 * workspace with no folder, whose folder step is setup's first.
 */
export function isNewStepOnly(
  facts: SetupFacts,
  record: SetupRecord,
  skipped: ReadonlySet<SetupStep> = new Set(),
): boolean {
  return (
    facts.hasWorkspace &&
    record.finishedAt !== undefined &&
    currentSetupStep(facts, record, skipped) !== null
  );
}

/**
 * Whether every step this build knows is answered, or once finished not
 * asked any more, so no fact can bring setup up. On a Mac, a notifications
 * answer from before the bundle ID changed leaves it to the notification
 * status.
 */
export function isEveryStepAnswered(
  record: SetupRecord,
  platform: NodeJS.Platform,
): boolean {
  return (
    SETUP_STEPS.every(
      (step) =>
        record.answered[step] !== undefined ||
        (record.finishedAt !== undefined && ASKED_BEFORE_FINISHING.has(step)),
    ) && !(platform === "darwin" && isAnsweredBeforeBundleIdChange(record))
  );
}

/**
 * The record with a notifications answer from before the bundle ID changed
 * stamped again, once macOS reads a standing answer (allowed or denied):
 * nothing is left to ask, and boot stops waiting on the notification status
 * for it. Undefined when there is nothing to stamp.
 */
export function restampedNotificationsAnswer(
  record: SetupRecord,
  status: string,
  at: Date,
): SetupRecord | undefined {
  return (status === "allowed" || status === "denied") &&
    isAnsweredBeforeBundleIdChange(record)
    ? answeredStep(record, "notifications", at)
    : undefined;
}

export function answeredStep(
  record: SetupRecord,
  step: SetupStep,
  at: Date,
): SetupRecord {
  return {
    ...record,
    answered: { ...record.answered, [step]: at.toISOString() },
  };
}

/**
 * The record once setup's folder step has placed a first launch's workspace:
 * the folder answered, and Welcome back too, which comes before it but was
 * never asked with no workspace. An Instrument folder with chats opened
 * there would otherwise greet the person after they picked it.
 */
export function answeredByPlacing(record: SetupRecord, at: Date): SetupRecord {
  const time = at.toISOString();
  return {
    ...record,
    answered: {
      "welcome-back": time,
      ...record.answered,
      folder: time,
    },
  };
}

/**
 * The step Back returns to from `step`: the nearest one before it that was
 * answered and would still ask something. A step settled by a fact (`choose-ai`)
 * keeps no answer, so Back passes over it. None once setup has finished,
 * since a step added later is all that is left to ask.
 */
export function stepBefore(
  facts: SetupFacts,
  record: SetupRecord,
  step: SetupStep,
): null | SetupStep {
  if (record.finishedAt !== undefined) {
    return null;
  }
  return (
    SETUP_STEPS.slice(0, SETUP_STEPS.indexOf(step))
      .toReversed()
      .find(
        (before) =>
          record.answered[before] !== undefined &&
          NEEDED[before](facts, record),
      ) ?? null
  );
}

/** The record with `step`'s answer forgotten, so setup asks it again. */
export function unansweredStep(
  record: SetupRecord,
  step: SetupStep,
): SetupRecord {
  const { [step]: _forgotten, ...answered } = record.answered;
  return { ...record, answered };
}

/**
 * Every step not answered yet is answered as of finishing. A notifications
 * answer from before the bundle ID changed is answered again too: finishing
 * from the notifications step it brought back (Skip) is the new answer, and
 * keeping the old one would bring the step straight back.
 */
export function finishedRecord(record: SetupRecord, at: Date): SetupRecord {
  const time = at.toISOString();
  return {
    answered: {
      ...Object.fromEntries(SETUP_STEPS.map((step) => [step, time])),
      ...record.answered,
      ...(isAnsweredBeforeBundleIdChange(record) && { notifications: time }),
    },
    finishedAt: record.finishedAt ?? time,
  };
}

/**
 * Setup's state from its facts and record. `skip` (`SKIP_ONBOARDING`) hides
 * setup without writing anything, for fixtures and smoke tests; `skipped`
 * (`SKIP_AI_SETUP` in a dev build) passes over those steps alone.
 */
export function setupStateFrom({
  facts,
  record,
  skip,
  skipped,
}: {
  facts: SetupFacts;
  record: SetupRecord;
  skip: boolean;
  skipped?: ReadonlySet<SetupStep>;
}): SetupState {
  if (skip) {
    return { back: null, facts, isNewStepOnly: false, step: null };
  }
  const step = currentSetupStep(facts, record, skipped);
  return {
    back: step === null ? null : stepBefore(facts, record, step),
    facts,
    isNewStepOnly: isNewStepOnly(facts, record, skipped),
    step,
  };
}
