/** How long a second Close Tab has to close a pinned tab group, as long as its toast shows. */
export const PINNED_GROUP_CLOSE_MS = 4000;

/**
 * Whether a Close Tab that would close a pinned tab group goes ahead, as a
 * browser's pinned tab asks: the first press only asks for a second, and a
 * second for the same group within `PINNED_GROUP_CLOSE_MS` closes it.
 */
export function pinnedGroupCloses() {
  let asked: undefined | { at: number; group: string };
  return (group: string, now: number): boolean => {
    const isSecond =
      asked?.group === group && now - asked.at <= PINNED_GROUP_CLOSE_MS;
    asked = isSecond ? undefined : { at: now, group };
    return isSecond;
  };
}
