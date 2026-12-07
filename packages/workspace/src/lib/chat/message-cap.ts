import ms from "ms";

import { type StoreId } from "../../schemas/store-id";

/**
 * How many messages one session takes from another within
 * {@link MESSAGE_CAP_WINDOW_MS}. Each one costs the receiver a whole turn, so
 * real work stays well under it, and a chat and its task trading messages
 * with nobody watching stop within minutes rather than at dawn.
 */
export const MESSAGE_CAP = 30;

export const MESSAGE_CAP_WINDOW_MS = ms("5 minutes");

/** When each session was last sent a message, newest last, within the window. */
const sentAt = new Map<StoreId.Session, number[]>();

/**
 * Counts one message to `sessionId` at `now`, and says whether it fits under
 * {@link MESSAGE_CAP}: a message that doesn't is not counted, so the window
 * empties as the earlier ones age out.
 */
export function takeMessageSlot(
  sessionId: StoreId.Session,
  now = Date.now(),
): boolean {
  const recent = (sentAt.get(sessionId) ?? []).filter(
    (at) => at > now - MESSAGE_CAP_WINDOW_MS,
  );
  if (recent.length >= MESSAGE_CAP) {
    sentAt.set(sessionId, recent);
    return false;
  }
  recent.push(now);
  sentAt.set(sessionId, recent);
  return true;
}
