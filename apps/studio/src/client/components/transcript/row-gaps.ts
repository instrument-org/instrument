/**
 * What a row of the transcript looks like at an edge, which is all the gap
 * beside it depends on:
 *
 * - `message`: something the person sent, or a run sent for them.
 * - `words`: what the agent says.
 * - `line`: a step, a small note, Thinking, what still runs.
 * - `worked`: the foot of the line a finished turn's work folds to.
 * - `box`: a task, a file, a card, anything drawn in a box.
 * - `foot`: the row under a reply.
 * - `divider`: a centered note across the column.
 */
export type RowKind =
  | "box"
  | "divider"
  | "foot"
  | "line"
  | "message"
  | "words"
  | "worked";

/** What a row is at its top and at its bottom, or nothing when it draws nothing. */
export type RowEdges = "nothing" | { bottom: RowKind; top: RowKind };

/** The space between two things in a chat, which grows as they are less related. */
export function gapBetween(above: RowKind, below: RowKind): number {
  if (below === "message") {
    return 36;
  }
  if (above === "message") {
    return 24;
  }
  // As much under the Worked row as it has over it after words.
  if (above === "worked") {
    return 14;
  }
  if (above === "foot") {
    return 8;
  }
  if (above === "divider" || below === "divider") {
    return 8;
  }
  if (below === "foot") {
    return 10;
  }
  if (above === "box" || below === "box") {
    return above === below ? 8 : 18;
  }
  if (above === "words" || below === "words") {
    return above === below ? 12 : 14;
  }
  return 0;
}

/**
 * The gap between a chat's rows: what is under a message. A row that follows
 * anything else sets the rest itself, and one that runs on from the row above
 * takes it all back (`marginTop: -TURN_GAP`), with its gap in that row.
 */
export const TURN_GAP = gapBetween("message", "words");

/** The space between two things in a turn's opened work, which sits closer. */
export function openedGapBetween(above: RowKind, below: RowKind): number {
  if (above === "box" && below === "box") {
    return 6;
  }
  return above === "line" && below === "line" ? 0 : 10;
}

/**
 * The gap over each of `rows`, in order, and what the last of them is at its
 * bottom. The first has none, and one that draws nothing is passed over, so
 * the rows either side of it are as far apart as if it weren't there. It still
 * gets the gap it would have, for the moment it draws something.
 */
export function rowGaps(
  rows: readonly {
    /** What it draws, or drew when last looked at. */
    edges: RowEdges;
    /** What it is expected to draw, for one drawing nothing. */
    expected: Exclude<RowEdges, "nothing">;
  }[],
  between: (above: RowKind, below: RowKind) => number,
): { gaps: number[]; last: RowKind | undefined } {
  let last: RowKind | undefined;
  const gaps = rows.map(({ edges, expected }) => {
    const { top } = edges === "nothing" ? expected : edges;
    const gap = last === undefined ? 0 : between(last, top);
    if (edges !== "nothing") {
      last = edges.bottom;
    }
    return gap;
  });
  return { gaps, last };
}
