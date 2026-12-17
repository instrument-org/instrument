import {
  type BillingStatus,
  onBillingStatus,
  readBillingStatus,
} from "@/electron-main/lib/billing-status";
import { openBillingWebsite } from "@/electron-main/lib/billing-website";
import { setDefaultModel } from "@/electron-main/lib/set-default-model";
import { isSetupUp } from "@/electron-main/lib/setup-state";
import { getToken } from "@/electron-main/platform-api/utils";
import { publisher } from "@/electron-main/rpc/publisher";
import { getDefaultModelURI } from "@/electron-main/stores/workspace/preferences";
import {
  getAppWindow,
  getAppWindows,
} from "@/electron-main/windows/app-window";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import { commandWindow } from "@/electron-main/windows/window-command";
import {
  type PlanOrTrial,
  type SignInPurpose,
  type WebsiteWait,
  type WebsiteWaitOutcome,
  type WebsiteWaitPlace,
  type WebsiteWaitState,
} from "@/shared/website-wait";

/** How long the account is read for a plan before the app stops asking. */
const WAIT_MS = 30 * 60 * 1000;
/** How often while a window shows the wait, within the API's limit. */
const POLL_MS = 10_000;
/** How often once the person has closed it. */
const CLOSED_POLL_MS = 30_000;
/** A window coming to the front reads at once, unless one just did. */
const FOCUS_READ_GAP_MS = 5000;
/**
 * How long after coming back from the website a second read has the last word
 * on there being no plan: a payment can reach the account a moment later.
 */
const SETTLE_MS = 4000;

/** What the account has: the plan it pays for, or a running trial. */
interface Standing {
  hasTrial: boolean;
  plan: string | undefined;
}

type Stage =
  | { got: PlanOrTrial; stage: "landed" }
  | { purpose: SignInPurpose; stage: "google" }
  | { stage: "no-plan" }
  | { stage: "plans"; wants: PlanOrTrial };

interface Trip {
  /**
   * What the account had as the trip began, so only something new ends it.
   * Undefined until a read says, for an account none had read yet.
   */
  before: Standing | undefined;
  end: (outcome: WebsiteWaitOutcome) => void;
  ended: Promise<WebsiteWaitOutcome>;
  id: number;
  /** Whether its window shows it. Closed, it goes on unseen. */
  isShown: boolean;
  openAgain: () => Promise<unknown>;
  place: WebsiteWaitPlace;
  stage: Stage;
  token: ReturnType<typeof getToken>;
  wants: PlanOrTrial;
  /** The web contents of the window that started it. */
  windowId: number;
}

const NOTHING: Standing = { hasTrial: false, plan: undefined };

let lastId = 0;
let lastWindowId: number | undefined;
/** The one trip to the browser there is; a newer one takes its place. */
let trip: Trip | undefined;
let late:
  | {
      got: PlanOrTrial;
      id: number;
      token: ReturnType<typeof getToken>;
      windowId: number;
    }
  | undefined;
let known:
  | { standing: Standing; token: ReturnType<typeof getToken> }
  | undefined;

let poll: ReturnType<typeof setTimeout> | undefined;
let pollUntil = 0;
let lastReadAt = 0;

/** Starts the wait on Google's sign-in page, which `openAgain` opens again. */
export function waitOnGoogle({
  openAgain,
  place,
  purpose,
  windowId,
}: {
  openAgain: () => Promise<unknown>;
  place: WebsiteWaitPlace;
  purpose: SignInPurpose;
  windowId: number;
}) {
  return begin({
    before: NOTHING,
    openAgain,
    place,
    stage: { purpose, stage: "google" },
    wants: "plan",
    windowId,
  });
}

/**
 * Google's page is done with trip `id`. Signed in and sent `on` to the
 * website's plans, the same trip goes on there; otherwise it is over.
 */
export function googleAnswered(id: number, { on }: { on: boolean }) {
  if (trip?.id !== id || trip.stage.stage !== "google") {
    return;
  }
  if (!on) {
    finish("closed");
    return;
  }
  trip.token = getToken();
  trip.openAgain = () => openBillingWebsite({ page: "plans" });
  waitForPlan(trip);
}

/**
 * Starts the wait on the website's plans. An account not read yet is read at
 * once, so a plan it already has is not taken for the one it went there for.
 */
export function waitOnPlans({
  openAgain,
  place,
  wants,
  windowId,
}: {
  openAgain: () => Promise<unknown>;
  place: WebsiteWaitPlace;
  wants: PlanOrTrial;
  windowId: number;
}) {
  const token = getToken();
  const started = begin({
    // Setup asks only while the account has neither, so what it finds there
    // is news.
    before:
      place === "setup"
        ? NOTHING
        : known && known.token === token
          ? known.standing
          : undefined,
    openAgain,
    place,
    stage: { stage: "plans", wants },
    wants,
    windowId,
  });
  waitForPlan(started);
  if (!started.before) {
    void read();
  }
  return started.id;
}

/** How the wait in the window `windowId` ends; "closed" at once with none. */
export function websiteWaitEnded(
  windowId: number,
): Promise<WebsiteWaitOutcome> {
  return shownIn(windowId)?.ended ?? Promise.resolve("closed");
}

/**
 * The person closed the wait in the window `windowId`. One for a plan goes
 * on unseen until its half hour is up, so a plan paid for in the meantime is
 * still noticed. Answers the stage it was closed at.
 */
export function closeWebsiteWait(windowId: number) {
  const current = shownIn(windowId);
  if (!current) {
    return undefined;
  }
  const { stage } = current.stage;
  if (stage === "google") {
    finish("closed");
  } else {
    putAway(current);
  }
  return stage;
}

/** Opens the page the trip went to once more, and waits on it afresh. */
export async function openWebsiteAgain(windowId: number) {
  const current = shownIn(windowId);
  if (!current) {
    return;
  }
  await current.openAgain();
  if (
    trip === current &&
    current.isShown &&
    current.stage.stage === "no-plan"
  ) {
    waitForPlan(current);
  }
}

/**
 * The website's Open Instrument button reached the loopback. With
 * `subscriptions` the person chose to bring their own, which setup offers on
 * its page and the app in its Add a provider dialog. Without, they may be
 * back with a plan or with none.
 */
export function receiveAppOpen(step: string | undefined) {
  if (step === "subscriptions") {
    if (trip?.isShown && trip.place === "setup") {
      finish("use-subscription");
    } else {
      const window = openWindow(trip?.windowId) ?? getAppWindow();
      if (trip?.isShown && trip.stage.stage !== "google") {
        putAway(trip);
      }
      if (window && !isSetupUp()) {
        commandWindow(window, { type: "addProvider" });
      }
    }
  } else if (trip?.stage.stage === "plans" || trip?.stage.stage === "no-plan") {
    void settle(trip);
  }
  focusWaitingWindow();
}

/** Brings the window that last sent the person to the browser forward. */
export function focusWaitingWindow() {
  focusAppWindow(lastWindowId);
}

/** What the window `windowId` shows of the trip, and what it may yet say. */
export function websiteWaitIn(windowId: number): WebsiteWaitState {
  return {
    late:
      late && lateWindowId(late) === windowId
        ? { got: late.got, id: late.id }
        : null,
    wait:
      trip?.isShown && trip.place === "dialog" && trip.windowId === windowId
        ? ({ id: trip.id, ...trip.stage } satisfies WebsiteWait)
        : null,
  };
}

/** Whether the asking window is the one to say that `id` landed late, once. */
export function takeLatePlan(id: number) {
  if (late?.id !== id) {
    return false;
  }
  late = undefined;
  changed();
  return true;
}

function begin(
  from: Pick<
    Trip,
    "before" | "openAgain" | "place" | "stage" | "wants" | "windowId"
  >,
) {
  finish("closed");
  let end: Trip["end"] = () => {};
  const ended = new Promise<WebsiteWaitOutcome>((resolve) => {
    end = resolve;
  });
  lastId += 1;
  lastWindowId = from.windowId;
  late = undefined;
  trip = {
    ...from,
    end,
    ended,
    id: lastId,
    isShown: true,
    token: getToken(),
  };
  changed();
  return trip;
}

/** Puts the trip on the website's plans, its half hour starting over. */
function waitForPlan(current: Trip) {
  current.stage = { stage: "plans", wants: current.wants };
  pollUntil = Date.now() + WAIT_MS;
  schedule();
  changed();
}

function finish(outcome: WebsiteWaitOutcome) {
  const current = trip;
  if (!current) {
    return;
  }
  clearTimeout(poll);
  trip = undefined;
  current.end(outcome);
  changed();
}

/** Takes the trip off its window: over once landed, unseen before that. */
function putAway(current: Trip) {
  if (current.stage.stage === "landed") {
    finish("landed");
  } else {
    hide(current, "closed");
  }
}

function hide(current: Trip, outcome: WebsiteWaitOutcome) {
  current.isShown = false;
  current.end(outcome);
  schedule();
  changed();
}

function changed() {
  publisher.publish("website-wait.changed", null);
}

/** Reads the account once the gap since its last read is up. */
function schedule() {
  clearTimeout(poll);
  if (!trip) {
    return;
  }
  const gap = trip.isShown ? POLL_MS : CLOSED_POLL_MS;
  const left = pollUntil - Date.now();
  if (left <= 0) {
    return;
  }
  poll = setTimeout(
    () => {
      const current = trip;
      void read().then(() => {
        if (current && isWaiting(current) && Date.now() >= pollUntil) {
          noPlan(current);
        }
      });
    },
    Math.min(gap, left),
  );
}

/** Whether the account could be read; `heard` takes what it says. */
async function read() {
  lastReadAt = Date.now();
  try {
    await readBillingStatus();
    return true;
  } catch {
    schedule();
    return false;
  }
}

/** Back from the website: reads at once, and again before saying no plan. */
async function settle(current: Trip) {
  await read();
  await new Promise((resolve) => {
    setTimeout(resolve, SETTLE_MS);
  });
  if (isWaiting(current) && (await read()) && isWaiting(current)) {
    noPlan(current);
  }
}

function isWaiting(current: Trip) {
  return trip === current && current.stage.stage === "plans";
}

/**
 * Says the website left no plan, which the dialog shows and setup acts on.
 * One who had a plan or trial all along has nothing to be told, so the dialog
 * only closes, as it does when no read could say.
 */
function noPlan(current: Trip) {
  if (!current.isShown) {
    return;
  }
  if (!current.before || current.before.plan || current.before.hasTrial) {
    putAway(current);
    return;
  }
  if (current.place === "setup") {
    hide(current, "no-plan");
    return;
  }
  current.stage = { stage: "no-plan" };
  changed();
}

function heard(status: BillingStatus) {
  const token = getToken();
  const standing = {
    hasTrial:
      status.account.tier === "trial" && status.trial.state === "active",
    plan:
      status.account.tier === "paid" &&
      status.account.state !== "payment-failed"
        ? (status.account.planName ?? status.plan)
        : undefined,
  };
  known = { standing, token };
  if (
    !trip ||
    trip.token !== token ||
    trip.stage.stage === "google" ||
    trip.stage.stage === "landed"
  ) {
    return;
  }
  trip.before ??= standing;
  const got = gained(trip.before, standing);
  if (got) {
    landed(trip, got);
  } else {
    schedule();
  }
}

function gained(before: Standing, now: Standing): PlanOrTrial | undefined {
  if (now.plan !== undefined && now.plan !== before.plan) {
    return "plan";
  }
  return now.hasTrial && !before.hasTrial ? "trial" : undefined;
}

function landed(current: Trip, got: PlanOrTrial) {
  const { id, token, windowId } = current;
  // The sign-in stored no default for an account that had no plan.
  if (getDefaultModelURI() === undefined) {
    void setDefaultModel({ replacing: "nothing" });
  }
  if (!current.isShown) {
    late = { got, id, token, windowId };
    finish("landed");
    return;
  }
  if (current.place === "setup") {
    finish("landed");
  } else {
    clearTimeout(poll);
    current.stage = { got, stage: "landed" };
    changed();
  }
  focusAppWindow(windowId);
}

function shownIn(windowId: number) {
  return trip?.isShown && trip.windowId === windowId ? trip : undefined;
}

function openWindow(windowId: number | undefined) {
  return getAppWindows().find((window) => window.webContents.id === windowId);
}

/** The window that started the trip, or the one in front once it closed. */
function lateWindowId({ windowId }: { windowId: number }) {
  return (openWindow(windowId) ?? getAppWindow())?.webContents.id;
}

onBillingStatus(heard);

void publisher.subscribe("window.focus-changed", ({ webContentsId }) => {
  if (
    webContentsId !== null &&
    trip &&
    (trip.stage.stage === "plans" || trip.stage.stage === "no-plan") &&
    Date.now() < pollUntil &&
    Date.now() - lastReadAt >= FOCUS_READ_GAP_MS
  ) {
    void read();
  }
});

void publisher.subscribe("windows.changed", () => {
  if (trip?.isShown && !openWindow(trip.windowId)) {
    putAway(trip);
  }
});

// Another account, or none: what was waited for is no longer this one's.
void publisher.subscribe("session.apiBearerToken.updated", () => {
  const token = getToken();
  if (late && late.token !== token) {
    late = undefined;
  }
  if (trip && trip.stage.stage !== "google" && trip.token !== token) {
    finish("closed");
  }
});
