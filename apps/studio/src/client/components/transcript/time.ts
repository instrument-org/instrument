import { clockSubscriber } from "@/client/lib/relative-time";
import { useEffect, useState } from "react";

const SECOND_MS = 1000;

/** The whole second the clock is in, which is the same wherever it is read during it. */
const thisSecond = () => Math.floor(Date.now() / SECOND_MS) * SECOND_MS;

/**
 * The time now, ticking once a second while `active` and still once it is not.
 * Every caller ticks at once, on the app's shared clock, and reads a whole
 * second, so two places timing the same thing always say the same.
 */
export function useTicking(active: boolean): number {
  const [now, setNow] = useState(thisSecond);
  useEffect(() => {
    if (!active) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- reads the clock as ticking starts, which rendering can't
    setNow(thisSecond());
    return clockSubscriber(SECOND_MS)(() => {
      setNow(thisSecond());
    });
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
