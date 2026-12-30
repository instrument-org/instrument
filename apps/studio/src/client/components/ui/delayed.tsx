import { type ReactNode, useEffect, useState } from "react";

/**
 * How long a wait goes unmarked. Most of what the app waits on (a folder
 * listed from disk, a query already cached) answers well inside this, and a
 * loader drawn for those flashes up and away, which reads as a flicker rather
 * than as progress.
 */
export const LOADER_DELAY_MS = 300;

/**
 * Draws its children only once they have been wanted for a moment: mounted
 * while something is loading, a loader inside it appears only for a wait long
 * enough to need one, and a quicker wait shows nothing at all, or what
 * `placeholder` holds the place with.
 */
export function Delayed({
  children,
  ms = LOADER_DELAY_MS,
  placeholder = null,
}: {
  children: ReactNode;
  ms?: number;
  placeholder?: ReactNode;
}) {
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setIsShown(true);
    }, ms);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [ms]);
  return isShown ? children : placeholder;
}

/**
 * Whether a wait has gone on long enough to be marked: a control that is
 * waiting looks as it did until then, and one whose wait ends sooner never
 * looks any different.
 */
export function useIsLongWait(isWaiting: boolean, ms = LOADER_DELAY_MS) {
  const [isLong, setIsLong] = useState(false);
  if (!isWaiting && isLong) {
    setIsLong(false);
  }
  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    const timeout = window.setTimeout(() => {
      setIsLong(true);
    }, ms);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [isWaiting, ms]);
  return isWaiting && isLong;
}
