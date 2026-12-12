/**
 * Whether a window's close goes ahead without asking it: when it already
 * answered to close (`agreed`), or when `goesAheadAnyway` (a quit's close, a
 * spare, a window whose tabs all went elsewhere). Takes the window out of
 * `agreed` on every close, whichever reason lets it through, so an answer
 * covers only the close that follows it and a later close asks again.
 */
export function closesWithoutAsking<W>(
  window: W,
  agreed: Set<W>,
  goesAheadAnyway: boolean,
): boolean {
  const answered = agreed.delete(window);
  return answered || goesAheadAnyway;
}
