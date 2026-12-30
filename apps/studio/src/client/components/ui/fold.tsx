import { cn } from "@/client/lib/utils";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode } from "react";

const SHUT = { height: 0, opacity: 0, overflowY: "clip" } as const;

/**
 * What a row or a heading opens and closes, under it: the height eases, so what
 * is below moves with it. Not drawn while closed, and open from the start it is
 * there at once. Clipped only as it moves, so what reaches past it at rest (a
 * focus ring, a shadow) is whole.
 */
export function Fold({
  children,
  isOpen,
}: {
  children: ReactNode;
  isOpen: boolean;
}) {
  const isReduced = useReducedMotion() === true;
  return (
    <AnimatePresence initial={false}>
      {isOpen && (
        <motion.div
          animate={{
            height: "auto",
            opacity: 1,
            transitionEnd: { overflowY: "visible" },
          }}
          // Its content's own margins count in the height it eases to.
          className="flow-root"
          exit={SHUT}
          initial={SHUT}
          transition={{ duration: isReduced ? 0 : 0.2, ease: "easeOut" }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The caret of a row that opens: to the right while closed, turned down while open. */
export function TurningCaret({
  className,
  isOpen,
}: {
  className?: string;
  isOpen: boolean;
}) {
  return (
    <CaretRightIcon
      className={cn(
        "transition-transform duration-200 ease-out motion-reduce:transition-none",
        isOpen && "rotate-90",
        className,
      )}
    />
  );
}
