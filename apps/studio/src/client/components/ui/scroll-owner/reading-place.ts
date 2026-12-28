import { scrollTopOf } from "./layout-top";

/**
 * Where a reader left a transcript, as what was at the top of the view rather
 * than as an offset: turns land above and below it, fold and load while the
 * transcript is not drawn.
 */
export interface ReadingPlace {
  /** The turn at the top of the view. */
  turn: string;
  /** The turn's row there (`rowKeyOf`). */
  row: string;
  /** The part of the row there, by its `data-transcript-row`, where it has one. */
  part?: string;
  /** How far below the top of that part, or of the row, the view starts. */
  below: number;
  /** How tall and wide the part or row was. */
  height: number;
  width: number;
}

/** Names a row of a turn: its message's, or the one that has the turn's reply. */
export function rowKeyOf(turn: string, messageId: string | undefined) {
  return `${turn}:${messageId ?? ""}`;
}

const TURN_ROW = ":scope > [data-turn-id]";

/** What stands at the top of the view; none in a transcript with no turns. */
export function readingPlaceIn(
  content: HTMLElement,
  viewport: HTMLElement,
): ReadingPlace | undefined {
  const from = viewport.scrollTop;
  const rows = [...content.querySelectorAll<HTMLElement>(TURN_ROW)];
  const row = lastAtOrAbove(rows, from, viewport) ?? rows[0];
  const turn = row?.dataset.turnId;
  if (!row || turn === undefined) {
    return undefined;
  }
  const parts = [...row.querySelectorAll<HTMLElement>("[data-transcript-row]")];
  const part = parts.findLast((each) => {
    const top = scrollTopOf(each, viewport);
    return top <= from && top + each.offsetHeight > from;
  });
  const at = part ?? row;
  return {
    below: from - scrollTopOf(at, viewport),
    height: at.offsetHeight,
    ...(part?.dataset.transcriptRow !== undefined && {
      part: part.dataset.transcriptRow,
    }),
    row: rowKeyOf(turn, row.dataset.messageId),
    turn,
    width: at.offsetWidth,
  };
}

/**
 * The scroll position that puts `place` back at the top of the view: `waiting`
 * while no turn is drawn yet, `gone` where its row is not among those that are.
 */
export function scrollTopOfPlace(
  place: ReadingPlace,
  content: HTMLElement,
  viewport: HTMLElement,
): number | "gone" | "waiting" {
  const rows = [...content.querySelectorAll<HTMLElement>(TURN_ROW)];
  if (rows.length === 0) {
    return "waiting";
  }
  const row = rows.find(
    ({ dataset }) =>
      dataset.turnId === place.turn &&
      rowKeyOf(place.turn, dataset.messageId) === place.row,
  );
  if (!row) {
    return "gone";
  }
  const part =
    place.part === undefined
      ? row
      : [...row.querySelectorAll<HTMLElement>("[data-transcript-row]")].find(
          ({ dataset }) => dataset.transcriptRow === place.part,
        );
  // A part folded away since leaves its row's top.
  if (!part) {
    return Math.max(0, scrollTopOf(row, viewport));
  }
  // At another width its words wrap onto more lines or fewer, so the same
  // words are the same share of the way down it.
  const below =
    place.below > 0 && place.height > 0 && part.offsetWidth !== place.width
      ? (place.below * part.offsetHeight) / place.height
      : place.below;
  return Math.max(0, scrollTopOf(part, viewport) + below);
}

/** The last of `rows`, in the column's order, whose top is at `from` or above it. */
function lastAtOrAbove(
  rows: readonly HTMLElement[],
  from: number,
  viewport: HTMLElement,
): HTMLElement | undefined {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const row = rows[middle];
    if (row && scrollTopOf(row, viewport) <= from) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return rows[low - 1];
}
