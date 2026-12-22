/**
 * One thing the host tells main one way: the row it stands for, by its
 * dotted path (`browser.sleepGuest`, `captureException`), and the
 * arguments it was told with.
 */
export interface Notice {
  args: unknown[];
  row: string;
}

/**
 * The host's side of the notice lane: notices said in one tick go to main
 * as one batch, posted once the batch before it has been answered, so main
 * applies them in the order they were said. `say` returns at once, as the
 * synchronous function each notice stands for does, with a promise that
 * settles once main has applied the batch the notice went in, or once
 * posting it failed; it never rejects. A batch that fails to post goes to
 * `failed`, and the next batch still posts.
 */
export function noticeLane({
  failed,
  post,
}: {
  failed: (error: unknown) => void;
  post: (batch: Notice[]) => Promise<unknown>;
}): (notice: Notice) => Promise<void> {
  /** This tick's batch, until the tick ends. */
  let gathering: { applied: Promise<void>; notices: Notice[] } | undefined;
  let posting = Promise.resolve();
  return (notice) => {
    if (gathering) {
      gathering.notices.push(notice);
      return gathering.applied;
    }
    const notices = [notice];
    const gathered = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        gathering = undefined;
        resolve();
      });
    });
    const applied = Promise.all([posting, gathered]).then(async () => {
      try {
        await post(notices);
      } catch (error) {
        failed(error);
      }
    });
    gathering = { applied, notices };
    posting = applied;
    return applied;
  };
}

/**
 * Main's side of the notice lane: applies each notice of `batch` in order,
 * through the handler its row names. Each stands alone: one that throws,
 * or whose row has no handler, goes to `capture`, and the rest still apply.
 */
export function applyNotices(
  batch: readonly Notice[],
  handlers: ReadonlyMap<string, (...args: unknown[]) => unknown>,
  capture: (error: unknown, notice: Notice) => void,
): void {
  for (const notice of batch) {
    try {
      const apply = handlers.get(notice.row);
      if (!apply) {
        throw new Error(`Main has no notice "${notice.row}"`);
      }
      apply(...notice.args);
    } catch (error) {
      capture(error, notice);
    }
  }
}
