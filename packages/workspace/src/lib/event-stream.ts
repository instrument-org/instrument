/**
 * Values pushed as they happen, read in order with `for await`: a read gets
 * each value pushed before it, then waits for the next. Reading ends after
 * `end`, once every value pushed before it is read, and at once when
 * `signal` aborts or the reader stops, dropping what was not read. Nothing
 * pushed is ever dropped for a reader that keeps reading.
 */
export function createEventStream<T>(signal: AbortSignal): {
  end: () => void;
  push: (value: T) => void;
  stream: AsyncIterableIterator<T>;
} {
  const queued: T[] = [];
  let ended = false;
  let waiting: ((result: IteratorResult<T>) => void) | undefined;

  const answer = (result: IteratorResult<T>) => {
    const reader = waiting;
    waiting = undefined;
    reader?.(result);
  };
  const stop = () => {
    ended = true;
    queued.length = 0;
    answer({ done: true, value: undefined });
  };
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) {
    stop();
  }

  const stream: AsyncIterableIterator<T> = {
    next: () => {
      if (queued.length > 0) {
        // Checked just above: the queue has a first value.
        return Promise.resolve({ done: false, value: queued.shift() as T });
      }
      if (ended) {
        return Promise.resolve({ done: true, value: undefined });
      }
      return new Promise((resolve) => {
        waiting = resolve;
      });
    },
    return: () => {
      stop();
      return Promise.resolve({ done: true, value: undefined });
    },
    [Symbol.asyncIterator]: () => stream,
  };

  return {
    end: () => {
      if (!ended) {
        ended = true;
        if (queued.length === 0) {
          answer({ done: true, value: undefined });
        }
      }
    },
    push: (value) => {
      if (ended) {
        return;
      }
      if (waiting) {
        answer({ done: false, value });
      } else {
        queued.push(value);
      }
    },
    stream,
  };
}
