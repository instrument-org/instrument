/** When each notice over a new tab's box may next show, by its id. */
export type NoticeRests = Readonly<
  Record<string, { closes: number; hiddenUntil: number }>
>;

const DAY_MS = 24 * 60 * 60 * 1000;
const HIDDEN_DAYS = 30;
const HIDDEN_DAYS_CLOSED_AGAIN = 90;

/**
 * The record once the person deals with these notices: hidden for a month by
 * a press of their button, or by the ×, which hides them for three from the
 * second time. One not hidden for a year is forgotten.
 */
export function restNotices(
  rests: NoticeRests,
  ids: readonly string[],
  { isClosed, now }: { isClosed: boolean; now: number },
): NoticeRests {
  const kept = Object.entries(rests).filter(
    ([, { hiddenUntil }]) => now - hiddenUntil < 365 * DAY_MS,
  );
  const rested = ids.map((id) => {
    const closes = rests[id]?.closes ?? 0;
    const days =
      isClosed && closes > 0 ? HIDDEN_DAYS_CLOSED_AGAIN : HIDDEN_DAYS;
    return [
      id,
      {
        closes: closes + (isClosed ? 1 : 0),
        hiddenUntil: now + days * DAY_MS,
      },
    ] as const;
  });
  return Object.fromEntries([...kept, ...rested]);
}
