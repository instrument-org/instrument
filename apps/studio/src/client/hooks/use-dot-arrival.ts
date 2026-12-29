import { animate } from "motion/react";
import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * How long after a dot's owner mounts a dot showing up still counts as
 * already there: the live queries behind it answer in that time, and a dot
 * that was waiting at launch or in a new window has not just arrived.
 */
const SETTLE_MS = 1500;

/** The gap between dots that arrive together, so several read as a ripple. */
const STAGGER_S = 0.07;

/** The longest any one dot waits its turn, however many arrive at once. */
const MAX_DELAY_S = 0.28;

// A damped spring that overshoots to about 1.17 and settles in ~600 ms.
const SPRING = { damping: 20, stiffness: 420, type: "spring" } as const;

let nextSlotAt = 0;

function takeArrivalDelay() {
  const now = performance.now() / 1000;
  const at = Math.min(Math.max(now, nextSlotAt), now + MAX_DELAY_S);
  nextSlotAt = at + STAGGER_S;
  return at - now;
}

/**
 * Springs a dot in once when `shown` turns true while its owner is on
 * screen, with an optional faint ring spreading from it (`haloRef`). A dot
 * already showing when the owner mounts stays still, as every dot does when
 * the person asks for reduced motion. Attach `dotRef` to the dot and
 * `haloRef` to an empty ring drawn over it at `opacity-0`. A dot gone before
 * it has arrived, as when a reply is read the moment it ends, stops at the
 * size it reached, so it never flashes whole on its way out.
 */
export function useDotArrival(shown: boolean) {
  const dotRef = useRef<HTMLElement>(null);
  const haloRef = useRef<HTMLElement>(null);
  const wasShown = useRef(shown);
  const mountedAt = useRef(0);

  useEffect(() => {
    mountedAt.current = performance.now();
  }, []);

  // A layout effect, so the dot is scaled down before the frame it first
  // paints in.
  useLayoutEffect(() => {
    const arrived = shown && !wasShown.current;
    wasShown.current = shown;
    const dot = dotRef.current;
    if (!arrived || !dot) {
      return;
    }
    // One that left before it had arrived is still at the size it reached.
    dot.style.transform = "";
    if (
      performance.now() - mountedAt.current < SETTLE_MS ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const delay = takeArrivalDelay();
    dot.style.transform = "scale(0)";
    const controls = [animate(dot, { scale: [0, 1] }, { ...SPRING, delay })];
    const halo = haloRef.current;
    if (halo) {
      controls.push(
        animate(
          halo,
          { opacity: [0.35, 0], scale: [1, 2.1] },
          { delay: delay + 0.05, duration: 0.7, ease: [0.2, 0.7, 0.3, 1] },
        ),
      );
    }
    return () => {
      for (const control of controls) {
        control.stop();
      }
    };
  }, [shown]);

  return { dotRef, haloRef };
}
