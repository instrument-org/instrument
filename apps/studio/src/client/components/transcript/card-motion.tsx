import { cn } from "@/client/lib/utils";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  usePresenceData,
  useReducedMotion,
} from "motion/react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** How a turn's rows close as its work folds, and how the live card opens and closes. */
export const FOLD_TRANSITION = {
  duration: 0.24,
  ease: [0.32, 0.72, 0, 1],
} as const;

/**
 * What a line opens onto, growing from it as it is pressed and closing back to
 * it, so what is under slides rather than jumping. A line drawn already open
 * shows it whole.
 */
export function OpenedUnder({ children }: { children: ReactNode }) {
  const isReduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {children && (
        <motion.div
          animate={{
            height: "auto",
            opacity: 1,
            transitionEnd: { overflow: "visible" },
          }}
          exit={{ height: 0, opacity: 0, overflow: "hidden" }}
          initial={{ height: 0, opacity: 0, overflow: "hidden" }}
          transition={isReduced ? { duration: 0 } : FOLD_TRANSITION}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Marks an element fading out where it stood, which its row does not count as in it. */
export const GOING = "data-going";

/**
 * An element leaving under `AnimatePresence`, taken out of the layout in the
 * frame it starts to go and pinned where it stood, so what comes in takes its
 * place at once while it fades out over it. Pinned against its offset parent,
 * the turn, in that parent's own lengths, so the UI zoom moves nothing. One that
 * comes back before it has faded goes back into the layout.
 */
export function usePinnedWhileGoing<T extends HTMLElement>(isPresent: boolean) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (isPresent || !element) {
      return;
    }
    const { offsetLeft, offsetTop, offsetWidth } = element;
    element.setAttribute(GOING, "");
    Object.assign(element.style, {
      left: `${String(offsetLeft)}px`,
      margin: "0",
      pointerEvents: "none",
      position: "absolute",
      top: `${String(offsetTop)}px`,
      width: `${String(offsetWidth)}px`,
    });
    return () => {
      element.removeAttribute(GOING);
      Object.assign(element.style, {
        left: "",
        margin: "",
        pointerEvents: "",
        position: "",
        top: "",
        width: "",
      });
    };
  }, [isPresent]);
  return ref;
}

/**
 * What stands at once and fades out over whatever takes its place, under an
 * `AnimatePresence`.
 */
export function FadesInPlace({ children }: { children: ReactNode }) {
  const isReduced = useReducedMotion();
  const pinned = usePinnedWhileGoing<HTMLDivElement>(useIsPresent());
  return (
    <motion.div
      exit={{ opacity: 0 }}
      ref={pinned}
      transition={isReduced ? { duration: 0 } : FOLD_TRANSITION}
    >
      {children}
    </motion.div>
  );
}

/**
 * How long after the card went a card coming back takes its place at once: a
 * card that flickers out and back for a render or two would otherwise open from
 * nothing again.
 */
const RETURN_WITHOUT_OPENING_MS = 1000;

/**
 * Whether a card coming up now opens into place: not on the first render, which
 * `AnimatePresence`'s `initial={false}` covers, and not when one went moments ago.
 */
export function useCardOpens(isShown: boolean): boolean {
  const [hasJustGone, setHasJustGone] = useState(false);
  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    if (isShown) {
      return;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- opens the window the timeout below closes, restarted each time the card goes
    setHasJustGone(true);
    const done = setTimeout(() => {
      setHasJustGone(false);
    }, RETURN_WITHOUT_OPENING_MS);
    return () => {
      clearTimeout(done);
    };
  }, [isShown]);
  return !hasJustGone;
}

/**
 * The live card's place, under an `AnimatePresence` whose `custom` says whether
 * a card leaving closes (true) or goes in the frame that took it away.
 *
 * A card opens from nothing to its height and fades in, so what is below moves
 * down with it rather than jumping. One that closes takes its height and the
 * gap it has inside it with it, on the fold's own curve, so a card going as its turn
 * folds closes with the rows around it. One that goes as words end it leaves
 * the layout in that frame, so the words start where it stood, and fades out
 * over them on the same curve (`usePinnedWhileGoing`).
 */
export function CardPresence({
  children,
  className,
  isAway,
  opens,
}: {
  children: ReactNode;
  /** The card's place in what opens and closes, its gap over it included. */
  className?: string;
  /** Closed in place, for as long as what it shows is in sight elsewhere. */
  isAway: boolean;
  /** Whether it opens into place when it comes, read when it mounts. */
  opens: boolean;
}) {
  const isPresent = useIsPresent();
  const closes: unknown = usePresenceData();
  const isReduced = useReducedMotion();
  const pinned = usePinnedWhileGoing<HTMLDivElement>(isPresent);
  // Drawn while it closes, and then not at all, so it takes no pictures.
  const [isClosed, setIsClosed] = useState(isAway);
  if (!isAway && isClosed) {
    setIsClosed(false);
  }
  const transition = isReduced ? { duration: 0 } : FOLD_TRANSITION;
  return (
    <motion.div
      animate={isAway ? "closed" : "open"}
      exit={closes === true ? "closed" : "fades"}
      inert={isAway}
      initial={opens || isAway ? "closed" : false}
      onAnimationComplete={(reached) => {
        setIsClosed(reached === "closed" && isAway);
      }}
      ref={pinned}
      variants={{
        closed: {
          height: 0,
          opacity: 0,
          overflow: "hidden",
          transition,
        },
        fades: { opacity: 0, transition },
        open: {
          height: "auto",
          opacity: 1,
          overflow: "hidden",
          transition,
          transitionEnd: { overflow: "visible" },
        },
      }}
    >
      <div className={cn("pt-2", className)}>
        {isAway && isClosed ? null : children}
      </div>
    </motion.div>
  );
}
