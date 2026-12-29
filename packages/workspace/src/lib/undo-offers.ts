import { randomUUID } from "node:crypto";
import ms from "ms";

import { type ChatId } from "../schemas/chat-id";
import { onChatDeletion } from "./record-changes";

/**
 * The Undo a delete offers, which decides when its chats are removed for
 * good: not while it can still be pressed, and as soon as it can't. The
 * window that shows it holds it open (`undoOfferStands`) for as long as its
 * toast is up, so a toast that ran out, was closed or was pushed out, and a
 * window that closed or crashed, all end it the same way. Hovering a toast
 * or hiding the window keeps it up, so it is taken down after
 * `STANDS_MS` whatever holds it. Each end is said to the window first, and
 * the chats go `LAST_PRESS_MS` later, so an Undo on screen always works.
 */
const STANDS_MS = ms("1 minute");
/** How long after an offer ends an Undo pressed as it did is still taken. */
const LAST_PRESS_MS = ms("2 seconds");

interface Offer {
  /** The chats it brings back. */
  chats: Set<ChatId>;
  /** Called with the chats still deleted once it can no longer be taken. */
  onOver: (chats: readonly ChatId[]) => void;
  /** Set once it is being taken off the screen. */
  isEnding: boolean;
  /** Set while its chats are being brought back, when nothing ends it. */
  isTaken: boolean;
  timer?: NodeJS.Timeout;
  wake?: () => void;
}

const offers = new Map<string, Offer>();

/**
 * Offers to undo the delete of `chats`, in one, and answers the offer's id:
 * a new one, or the one a window still shows it by (`offerAgain`).
 */
export function offerUndo(
  chats: readonly ChatId[],
  onOver: Offer["onOver"],
  id: string = randomUUID(),
): string {
  const offer: Offer = {
    chats: new Set(chats),
    isEnding: false,
    isTaken: false,
    onOver,
  };
  offers.set(id, offer);
  standFor(id, offer);
  return id;
}

/** Whether an offer by that id can still be taken. */
export function isOffer(id: string): boolean {
  return offers.has(id);
}

/** Whether a chat's delete can still be undone. */
export function isUndoOffered(chat: ChatId): boolean {
  return [...offers.values()].some(({ chats }) => chats.has(chat));
}

/**
 * Takes an offer, having `putBack` bring back each of its chats, and answers
 * which came back; none for an offer that is over. It is over only once every
 * chat is back: it stands again for one that is not, which is not removed
 * while the person wants it.
 */
export async function takeUndoOffer(
  id: string,
  putBack: (chat: ChatId) => Promise<void>,
): Promise<{ back: ChatId[]; failed: ChatId[] } | undefined> {
  const offer = offers.get(id);
  if (!offer || offer.isTaken) {
    return undefined;
  }
  offer.isTaken = true;
  clearTimeout(offer.timer);
  const chats = [...offer.chats];
  try {
    // Each that comes back leaves the offer as it is said to.
    await Promise.all(chats.map(putBack));
  } finally {
    if (offer.chats.size === 0) {
      drop(id, offer);
    } else {
      offer.isTaken = false;
      offer.isEnding = false;
      standFor(id, offer);
    }
  }
  return {
    back: chats.filter((chat) => !offer.chats.has(chat)),
    failed: [...offer.chats],
  };
}

/**
 * Holds an offer open for the window that shows it, whose clock starts now:
 * says once that it stands, and ends once it no longer does. Stopping it
 * (`signal`, or the reader going) ends the offer.
 */
export async function* undoOfferStands(
  id: string,
  signal: AbortSignal | undefined,
): AsyncGenerator<{ stands: true }> {
  const offer = offers.get(id);
  if (!offer || !isStanding(id, offer)) {
    return;
  }
  standFor(id, offer);
  const end = () => {
    endOffer(id, offer);
  };
  signal?.addEventListener("abort", end, { once: true });
  try {
    if (signal?.aborted !== true) {
      yield { stands: true };
    }
    while (isStanding(id, offer)) {
      await new Promise<void>((resolve) => {
        offer.wake = resolve;
      });
    }
  } finally {
    signal?.removeEventListener("abort", end);
    end();
  }
}

/** Whether an offer is on the screen, or may be put there. */
function isStanding(id: string, offer: Offer): boolean {
  return offers.get(id) === offer && !offer.isEnding;
}

/** Starts an offer's clock, over again where it had one. */
function standFor(id: string, offer: Offer): void {
  clearTimeout(offer.timer);
  offer.timer = setTimeout(() => {
    endOffer(id, offer);
  }, STANDS_MS);
  offer.timer.unref();
}

/** Has the window take an offer off the screen, then lets it be over. */
function endOffer(id: string, offer: Offer): void {
  if (offers.get(id) !== offer || offer.isEnding || offer.isTaken) {
    return;
  }
  offer.isEnding = true;
  offer.wake?.();
  clearTimeout(offer.timer);
  offer.timer = setTimeout(() => {
    if (offers.get(id) === offer) {
      drop(id, offer);
      offer.onOver([...offer.chats]);
    }
  }, LAST_PRESS_MS);
  offer.timer.unref();
}

function drop(id: string, offer: Offer): void {
  clearTimeout(offer.timer);
  offers.delete(id);
  offer.wake?.();
}

// A chat that came back some other way, with a message typed on another
// computer, is nothing to undo, and an offer of nothing else is over.
onChatDeletion(({ chat, did }) => {
  if (did !== "back") {
    return;
  }
  for (const [id, offer] of offers) {
    if (offer.chats.delete(chat) && offer.chats.size === 0) {
      drop(id, offer);
    }
  }
});
