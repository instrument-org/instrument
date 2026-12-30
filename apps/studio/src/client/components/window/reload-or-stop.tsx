import { cn } from "@/client/lib/utils";
import { ArrowClockwiseIcon } from "@phosphor-icons/react/ArrowClockwise";
import { XIcon } from "@phosphor-icons/react/X";
import { useEffect, useRef, useState } from "react";

/** How long a page loads before its Reload button turns into Stop. */
const STOP_DELAY_MS = 250;
/** The least time Stop is there once it has come. */
const STOP_MIN_MS = 400;

const ICON_CLASSNAME = "size-4 [grid-area:1/1] motion-reduce:transition-none";

/**
 * A page's one button for Reload and Stop. A press turns the arrow once, which
 * is how a reload that changes nothing on the page still shows it ran, and
 * Stop comes only for a page slow enough to be stopped, so a quick one never
 * puts it under a second press.
 */
export function useReloadOrStop({
  isLoading,
  onReload,
  onStop,
}: {
  isLoading: boolean;
  onReload: () => void;
  onStop: () => void;
}) {
  const isStop = useIsStop(isLoading);
  const [turns, setTurns] = useState(0);
  return {
    icon: (
      <span aria-hidden className="grid">
        <ArrowClockwiseIcon
          className={cn(
            ICON_CLASSNAME,
            "[transition:opacity_150ms_ease-out,rotate_560ms_cubic-bezier(0.4,0,0.2,1)]",
            isStop && "opacity-0",
          )}
          style={{ rotate: `${turns * 360}deg` }}
        />
        <XIcon
          className={cn(
            ICON_CLASSNAME,
            "transition-[opacity,scale] duration-150 ease-out",
            !isStop && "scale-60 opacity-0",
          )}
        />
      </span>
    ),
    isStop,
    press: () => {
      if (isStop) {
        onStop();
        return;
      }
      setTurns(turns + 1);
      onReload();
    },
  };
}

/** Whether the button is Stop, which comes late and stays a moment. */
function useIsStop(isLoading: boolean) {
  const [isStop, setIsStop] = useState(false);
  const cameAt = useRef(0);
  useEffect(() => {
    if (isLoading === isStop) {
      return;
    }
    const timeout = window.setTimeout(
      () => {
        cameAt.current = performance.now();
        setIsStop(isLoading);
      },
      isLoading
        ? STOP_DELAY_MS
        : Math.max(0, cameAt.current + STOP_MIN_MS - performance.now()),
    );
    return () => {
      window.clearTimeout(timeout);
    };
  }, [isLoading, isStop]);
  return isStop;
}
