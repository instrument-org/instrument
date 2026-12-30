/** A wait `awakeTimeout` started, until it is cleared. */
export interface AwakeTimeout {
  clear(): void;
}

/**
 * Calls `expired` once `waitMs` have passed with the computer awake: a wait
 * the computer slept through (`sleeps`, how many times it has gone to sleep
 * so far, moved on) begins again as it ends, since Node's timers count the
 * time asleep and fire at wake, before whatever was waited for has had its
 * time. Its timer does not hold the process open.
 */
export function awakeTimeout(
  expired: () => void,
  waitMs: number,
  sleeps: () => number,
): AwakeTimeout {
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    const sleptBefore = sleeps();
    timer = setTimeout(() => {
      if (sleeps() === sleptBefore) {
        expired();
      } else {
        arm();
      }
    }, waitMs);
    timer.unref();
  };
  arm();
  return {
    clear: () => {
      clearTimeout(timer);
    },
  };
}
