import { useEffect, useState } from "react";

/**
 * The longest content that is ready waits on the answer to be drawn with it.
 * About a tenth of a second is what one read takes beside another; past that,
 * waiting costs the reader more than the late row moving things would.
 */
const HOLD_MS = 150;

/**
 * Whether to hold back content that is ready for one more answer, so the two
 * are first drawn in the same frame rather than the second moving the first.
 *
 * Only ever before the first draw: once let go, by the answer, by the time
 * running out or by there being nothing to wait for (`applies`), it stays let
 * go, so what is on screen is never taken away again.
 */
export function useFirstDrawHold({
  applies,
  isAnswered,
  isReady,
}: {
  applies: boolean;
  isAnswered: boolean;
  isReady: boolean;
}) {
  const [isLetGo, setIsLetGo] = useState(false);
  if (!isLetGo && (!applies || (isReady && isAnswered))) {
    setIsLetGo(true);
  }
  const isHolding = isReady && !isLetGo;

  useEffect(() => {
    if (!isHolding) {
      return;
    }
    const timeout = window.setTimeout(() => {
      setIsLetGo(true);
    }, HOLD_MS);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [isHolding]);

  return isHolding;
}
