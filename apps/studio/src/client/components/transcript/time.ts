import { useEffect, useState } from "react";

/** The time now, ticking once a second while `active`. */
export function useTicking(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- reads the clock as ticking starts, which rendering can't
    setNow(Date.now());
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [active]);
  return now;
}

/** Whether `at` (in ms) has passed, turning true when it does. */
export function usePassed(at: number | undefined): boolean {
  const [passed, setPassed] = useState(
    () => at !== undefined && Date.now() >= at,
  );
  useEffect(() => {
    if (at === undefined) {
      // oxlint-disable-next-line react/set-state-in-effect -- set with the clock reads below, which rendering can't make
      setPassed(false);
      return;
    }
    const wait = at - Date.now();
    if (wait <= 0) {
      setPassed(true);
      return;
    }
    setPassed(false);
    const timeout = window.setTimeout(() => {
      setPassed(true);
    }, wait);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [at]);
  return passed;
}
