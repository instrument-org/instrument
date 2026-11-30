/**
 * What a click on one row's box leaves checked in a list of boxes, the way a
 * mailbox's list does: a plain click sets that box alone, and a Shift-click
 * sets every box from the one clicked last through this one, all to the
 * state the clicked box takes.
 */
export function checkedAfterClick(
  checked: ReadonlySet<string>,
  {
    from,
    id,
    isRange,
    on,
    order,
  }: {
    /** The box clicked before this one. */
    from: string | undefined;
    id: string;
    isRange: boolean;
    on: boolean;
    /** Every row's id, in the order the list shows them. */
    order: readonly string[];
  },
): ReadonlySet<string> {
  const at = order.indexOf(id);
  const fromAt = from === undefined ? -1 : order.indexOf(from);
  const ids =
    isRange && at !== -1 && fromAt !== -1
      ? order.slice(Math.min(at, fromAt), Math.max(at, fromAt) + 1)
      : [id];
  const next = new Set(checked);
  for (const each of ids) {
    if (on) {
      next.add(each);
    } else {
      next.delete(each);
    }
  }
  return next;
}

/** Every row shown checked, and whatever was checked before kept. */
export function checkedWithAll(
  checked: ReadonlySet<string>,
  order: readonly string[],
): ReadonlySet<string> {
  return new Set([...checked, ...order]);
}
