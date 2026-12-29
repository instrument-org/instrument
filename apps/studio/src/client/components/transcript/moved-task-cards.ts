import {
  type ChildTask,
  type StoreId,
  taskBoxesOf,
  type Turn,
} from "@instrument-org/workspace/client";

/** The turns drawn without the cards that moved, by the turn they were made from. */
export type MovedCardsCache = WeakMap<Turn, Turn>;

/**
 * The turns without the card of a task the chat sent more work mid-step: that
 * work goes on in the card of the send, which covers it from its start
 * (`TaskSlice.handedOn`). A card stays where no later one is drawn to take its
 * place, and where its box shows the task by its later card in the same spot.
 * A turn that loses nothing keeps its object, and one that does keeps the one
 * made for it while the same rows are left.
 */
export function withoutMovedCards(
  turns: Turn[],
  tasks: readonly ChildTask[] | undefined,
  cache: MovedCardsCache,
): Turn[] {
  const moving = tasks?.filter((task) =>
    task.slices.some((slice) => slice.handedOn),
  );
  if (!moving || moving.length === 0) {
    return turns;
  }
  const drawn = new Set(
    turns.flatMap((turn) =>
      turn.rows.flatMap((row) => (row.kind === "task" && row.from) || []),
    ),
  );
  const hasMoved = (
    sessionId: StoreId.Session | undefined,
    from: StoreId.Message | undefined,
  ) => {
    const slices = moving.find((task) => task.id === sessionId)?.slices ?? [];
    let index =
      from === undefined ? 0 : slices.findIndex((slice) => slice.from === from);
    while (slices[index]?.handedOn) {
      index += 1;
      const next = slices[index];
      if (next && drawn.has(next.from)) {
        return true;
      }
    }
    return false;
  };
  return turns.map((turn) => {
    const boxes = taskBoxesOf(turn.rows);
    const rows = turn.rows.filter(
      (row) =>
        row.kind !== "task" ||
        !hasMoved(row.sessionId, row.from) ||
        boxes.some(
          (box) =>
            box.rowIds.has(row.id) &&
            box.tasks.some(
              (each) => each.sessionId === row.sessionId && each.id !== row.id,
            ),
        ),
    );
    if (rows.length === turn.rows.length) {
      return turn;
    }
    const kept = cache.get(turn);
    if (
      kept?.rows.length === rows.length &&
      kept.rows.every((row, index) => row === rows[index])
    ) {
      return kept;
    }
    const next = { ...turn, rows };
    cache.set(turn, next);
    return next;
  });
}
