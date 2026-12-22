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
 * Whether `error` is a message refused before it was sent, for holding a
 * value no structured clone carries (a function, a class's instance of the
 * runtime's own): Node's port throws a `DataCloneError`, and V8's
 * serializer under Electron's an `Error` saying the same.
 */
function isCloneFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "DataCloneError" ||
      /could not be cloned/.test(error.message))
  );
}

/**
 * The host's side of the notice lane: notices said in one tick go to main
 * as one batch, posted once the batch before it has been answered, so main
 * applies them in the order they were said. `say` returns at once, as the
 * synchronous function each notice stands for does. A batch that fails to
 * post goes to `failed`, and the next batch still posts. A batch refused
 * for a notice no message can carry was never sent, so its notices are then
 * posted one at a time, in order, and only the ones refused alone go to
 * `failed`.
 */
export function noticeLane({
  failed,
  post,
}: {
  failed: (error: unknown) => void;
  post: (batch: Notice[]) => Promise<unknown>;
}): (notice: Notice) => void {
  const waiting: Notice[] = [];
  let flushQueued = false;
  let posting = Promise.resolve();
  return (notice) => {
    waiting.push(notice);
    if (flushQueued) {
      return;
    }
    flushQueued = true;
    queueMicrotask(() => {
      flushQueued = false;
      const batch = waiting.splice(0);
      posting = posting.then(async () => {
        try {
          await post(batch);
        } catch (error) {
          if (batch.length === 1 || !isCloneFailure(error)) {
            failed(error);
            return;
          }
          for (const notice of batch) {
            try {
              await post([notice]);
            } catch (alone) {
              failed(alone);
            }
          }
        }
      });
    });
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
