import { type PageStanding } from "@instrument-org/shared/page-standing";
import { sleep } from "radashi";

import { type ChatId } from "../../schemas/chat-id";
import { type BrowserConfig, type BrowserTargetId } from "../../types";
import { type ModelAccess } from "../model-access/model-access";
import { report } from "../reporter";
import { chatAskStates } from "./asks";
import { type ChatTabsOptions } from "./chat-page-tabs";
import { closePageCard } from "./drive-asks";
import { pageShowsFinished } from "./page-finished";

const READ_EVERY_MS = 1000;

/** How often a page asleep is read, which has no frames drawn for it to keep up with. */
const READ_ASLEEP_EVERY_MS = 5000;

/** How long a page stays as it is before it is looked at, so a step on the way to another is passed over. */
const SETTLED_MS = 2000;

/** How long a page that never settles (a slideshow, a feed) is waited on. */
const UNSETTLED_MAX_MS = 10_000;

/** Each look is a request to the chat's model, so a card gets this many. */
export const LOOKS_MAX = 10;

/**
 * How many of them go to a page that changed where it was with nobody
 * touching it: an approval on a phone does, and so does a slideshow, which
 * would otherwise spend every look before the person had begun.
 */
export const UNTOUCHED_LOOKS_MAX = 3;

/**
 * How long a page that did not look finished stays as it is before its one
 * second look: a model now and then gives a finished page the wrong word, and
 * a page finished with never changes again to be looked at.
 */
const SECOND_LOOK_AFTER_MS = 8000;

/** Looks come further apart the more there have been: this long for each one before. */
const GAP_PER_LOOK_MS = 2000;

/**
 * Closes a card that hands the person a page (`instrument window wait`) once
 * the page shows they have done what it asks, as Done would. A card still up
 * after the workspace's process restarted is answered by its buttons.
 */
export async function closeOncePageFinished(
  {
    askId,
    browser,
    chatId,
    models,
    tabHost,
  }: ChatTabsOptions & {
    askId: string;
    browser: WatchedBrowser;
    models: ModelAccess;
  },
  targetId: BrowserTargetId,
  asked: { reason: string; title: string },
): Promise<void> {
  const isUp = async () => (await openCard(chatId, askId)) !== undefined;
  if (
    await untilPageFinished({ asked, browser, chatId, isUp, models, targetId })
  ) {
    const card = await openCard(chatId, askId);
    if (card) {
      await closePageCard({ browser, chatId, tabHost }, card, {
        pageFinished: true,
      });
    }
  }
}

/** What a watch reads of the browser. */
type WatchedBrowser = Pick<
  BrowserConfig,
  "isGuestAsleep" | "pageStanding" | "personInputAt"
>;

/**
 * Watches a page the person was asked to do something in, asleep or on
 * screen, until it shows they have. The chat's model is asked each time the
 * page has changed and settled, and once more if it then stays as it is,
 * `LOOKS_MAX` times at most (`UNTOUCHED_LOOKS_MAX` of a page nobody
 * touches). False once the card asking is no longer up (`isUp`) or the looks
 * run out.
 */
export async function untilPageFinished({
  asked,
  browser,
  chatId,
  isUp,
  models,
  targetId,
}: {
  asked: { reason: string; title: string };
  browser: WatchedBrowser;
  chatId: ChatId;
  isUp: () => Promise<boolean>;
  models: ModelAccess;
  targetId: BrowserTargetId;
}): Promise<boolean> {
  // A guest that went away mid-read shows nothing.
  const read = async () =>
    browser.pageStanding?.(targetId).catch(() => undefined);
  let handedOver = await read();
  let looked = handedOver?.mark;
  let lookedDocument = handedOver?.document;
  let looks = 0;
  let untouchedLooks = 0;
  let lookedAt = Date.now();
  let isSecondLookDue = false;
  let last: PageStanding | undefined;
  let changedAt = 0;
  let stillSince = 0;
  while (looks < LOOKS_MAX) {
    await sleep(
      browser.isGuestAsleep(targetId) ? READ_ASLEEP_EVERY_MS : READ_EVERY_MS,
    );
    if (!(await isUp())) {
      return false;
    }
    const now = await read();
    if (!now) {
      continue;
    }
    if (!handedOver) {
      // First read only now, so it may be finished with: it gets its look.
      handedOver = now;
      lookedDocument = now.document;
    }
    const isSecondLook = now.mark === looked;
    if (isSecondLook) {
      last = undefined;
      if (!isSecondLookDue || Date.now() - lookedAt < SECOND_LOOK_AFTER_MS) {
        continue;
      }
    } else if (last?.mark !== now.mark) {
      changedAt = last ? changedAt : Date.now();
      stillSince = Date.now();
      last = now;
    }
    const isSettled =
      isSecondLook ||
      Date.now() - stillSince >= SETTLED_MS ||
      Date.now() - changedAt >= UNSETTLED_MAX_MS;
    if (!isSettled || Date.now() - lookedAt < looks * GAP_PER_LOOK_MS) {
      continue;
    }
    const isUntouched =
      !isSecondLook &&
      now.document === lookedDocument &&
      (browser.personInputAt(targetId) ?? 0) <= lookedAt;
    if (isUntouched && untouchedLooks >= UNTOUCHED_LOOKS_MAX) {
      continue;
    }
    untouchedLooks += isUntouched ? 1 : 0;
    looks += 1;
    lookedAt = Date.now();
    looked = now.mark;
    lookedDocument = now.document;
    last = undefined;
    isSecondLookDue = !isSecondLook;
    const isFinished = await pageShowsFinished(models, chatId, {
      ...asked,
      handedOver: handedOver.words,
      now: now.words,
    }).catch((error: unknown) => {
      report(error, { area: "page-check" });
      return false;
    });
    // The page may have moved on while the model read it.
    if (isFinished && (await read())?.mark === now.mark) {
      return true;
    }
  }
  return false;
}

/** The page card by its id, while it waits on the person. */
async function openCard(chatId: ChatId, askId: string) {
  const ask = (await chatAskStates(chatId)).find(
    (state) => state.live && state.ask.id === askId,
  )?.ask;
  return ask?.kind === "permission" ? ask : undefined;
}
