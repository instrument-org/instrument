/**
 * When the line under a new tab's box shows and which services it names,
 * kept on this computer across launches.
 */
export interface SetUpLineTurns {
  /** How many times the person closed the line. */
  closes: number;
  /** The days it was on screen since it was last pressed, closed or put away. */
  daysShown: readonly string[];
  /** Until when it is hidden, in epoch milliseconds. */
  hiddenUntil: number;
  /** The services it has named this round, by slug, the longest ago first. */
  named: readonly string[];
}

export const NO_TURNS: SetUpLineTurns = {
  closes: 0,
  daysShown: [],
  hiddenUntil: 0,
  named: [],
};

const DAY_MS = 24 * 60 * 60 * 1000;
const HIDDEN_DAYS = 30;
const HIDDEN_DAYS_CLOSED_AGAIN = 90;
/** How many days the line is up with no press before it is put away. */
const DAYS_UNPRESSED = 5;
const NAMED_AT_ONCE = 2;

/**
 * What the line names as a tab with it comes on screen, and the record with
 * that counted. A tab keeps the services it already names (`held`) while any
 * is still ready; another gets the next ones, those not named yet first and
 * then those named longest ago. Up on enough days with every service named
 * and none pressed, the line is put away for a while instead.
 */
export function showSetUpLine(
  turns: SetUpLineTurns,
  {
    held,
    now,
    ready,
  }: { held: readonly string[]; now: number; ready: readonly string[] },
): { names: readonly string[]; turns: SetUpLineTurns } {
  if (ready.length === 0 || now < turns.hiddenUntil) {
    return { names: [], turns };
  }
  const today = new Date(now).toDateString();
  const isNewDay = !turns.daysShown.includes(today);
  if (
    isNewDay &&
    turns.daysShown.length >= DAYS_UNPRESSED &&
    ready.every((slug) => turns.named.includes(slug))
  ) {
    return {
      names: [],
      turns: {
        ...turns,
        daysShown: [],
        hiddenUntil: now + HIDDEN_DAYS * DAY_MS,
        named: [],
      },
    };
  }
  const daysShown = isNewDay ? [...turns.daysShown, today] : turns.daysShown;
  const stillReady = held.filter((slug) => ready.includes(slug));
  if (stillReady.length > 0) {
    return { names: stillReady, turns: { ...turns, daysShown } };
  }
  const names = [
    ...ready.filter((slug) => !turns.named.includes(slug)),
    ...turns.named.filter((slug) => ready.includes(slug)),
  ].slice(0, NAMED_AT_ONCE);
  return {
    names,
    turns: {
      ...turns,
      daysShown,
      named: [...turns.named.filter((slug) => !names.includes(slug)), ...names],
    },
  };
}

/** The record once the person closes the line: hidden for a month, and for three from the second time. */
export function closeSetUpLine(
  turns: SetUpLineTurns,
  now: number,
): SetUpLineTurns {
  const days = turns.closes === 0 ? HIDDEN_DAYS : HIDDEN_DAYS_CLOSED_AGAIN;
  return {
    ...turns,
    closes: turns.closes + 1,
    daysShown: [],
    hiddenUntil: now + days * DAY_MS,
  };
}

/** The record once the person presses the line, which starts its count of days again. */
export function pressSetUpLine(turns: SetUpLineTurns): SetUpLineTurns {
  return { ...turns, daysShown: [] };
}
