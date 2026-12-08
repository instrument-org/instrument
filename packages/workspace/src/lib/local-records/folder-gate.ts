import { realClearTimeout, realSetTimeout } from "./real-timers";

/**
 * Every operation the local copy makes on the workspace folder goes through
 * one gate, which gives each a time limit. One that outlives it throws
 * {@link FolderHeldUpError} and is left to end on its own: until it does,
 * its path is passed over (every operation on it throws at once, so no
 * second read of a file the service holds up is started). While
 * {@link STUCK_LIMIT} operations are past their time, the gate is shut and
 * every operation throws at once, so a service that holds up everything
 * holds up two operations and no more. Once one ends, whoever listens is
 * told, to look at the folder again.
 */

/** How many operations past their time shut the gate. */
const STUCK_LIMIT = 2;

/** An operation on the workspace folder that outlived its time, or one not started while the gate is shut. */
export class FolderHeldUpError extends Error {
  constructor(key: string) {
    super(`${key} in the workspace folder is held up`);
  }
}

const LATE = Symbol("late");

export class FolderGate {
  readonly #listeners = new Set<() => void>();
  /** Operations past their time, by the folder path they work on. */
  readonly #underWay = new Map<string, Promise<unknown>>();

  /** How many operations are past their time. */
  get heldUp(): number {
    return this.#underWay.size;
  }

  /** Whether the gate is shut: enough operations past their time that no other starts. */
  get isShut(): boolean {
    return this.#underWay.size >= STUCK_LIMIT;
  }

  /** Hears of an operation past its time ending; answers the stop. */
  onEnded(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Runs an operation on a path in the workspace folder for at most `waitMs`. */
  async run<T>(
    key: string,
    operation: () => Promise<T>,
    waitMs: number,
  ): Promise<T> {
    if (this.#underWay.has(key) || this.isShut) {
      throw new FolderHeldUpError(key);
    }
    const running = operation();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<typeof LATE>((resolve) => {
      timer = realSetTimeout(() => resolve(LATE), waitMs);
    });
    try {
      const first = await Promise.race([running, late]);
      if (first === LATE) {
        this.#underWay.set(key, running);
        void running
          .catch(() => undefined)
          .finally(() => {
            this.#underWay.delete(key);
            for (const listener of this.#listeners) {
              listener();
            }
          });
        throw new FolderHeldUpError(key);
      }
      return first;
    } finally {
      realClearTimeout(timer);
    }
  }
}
