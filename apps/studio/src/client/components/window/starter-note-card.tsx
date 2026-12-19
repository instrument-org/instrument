import { XIcon } from "@phosphor-icons/react/X";
import { motion, useReducedMotion } from "motion/react";

/**
 * The starter note, in the Getting started project's well under its head:
 * a card saying what the project is for and that it can be deleted, with a
 * pointer up to the project's mark. It opens and shuts its own room, so the
 * rows under it follow. Its hairline and shadow are a group row's as it
 * stands up in a well, so the two read as one family, on a ground a step
 * brighter than that row's, so the note never reads as the group up: the
 * card's white in light, most of the project's tint in dark, whose fixed
 * lightness keeps the words readable whatever color the project is. The
 * ground shades very slightly toward the far corner, and the pointer, at
 * the corner it starts from, takes its first color and the same hairline.
 */
export function StarterNoteCard({
  onClose,
  onDelete,
}: {
  onClose: () => void;
  /** Asks to delete the project, as its menu's Delete Project… does. */
  onDelete: () => void;
}) {
  const isReduced = useReducedMotion() === true;
  return (
    <motion.div
      animate={{
        height: "auto",
        opacity: 1,
        transitionEnd: { overflow: "visible" },
      }}
      className="relative"
      exit={{ height: 0, opacity: 0, overflow: "hidden" }}
      initial={{ height: 0, opacity: 0, overflow: "hidden" }}
      transition={isReduced ? { duration: 0 } : { duration: 0.2 }}
    >
      {/* The room over the card is the pointer's. */}
      <div className="pt-2 pb-1.5">
        <div className="relative rounded-lg bg-linear-to-br from-(--note-ground) to-(--note-shade) p-3 shadow-xs ring-1 ring-black/[0.04] select-none [--note-ground:var(--card)] [--note-shade:color-mix(in_oklab,var(--project-tint-surface)_30%,var(--card))] dark:[--note-ground:color-mix(in_oklab,var(--project-tint-surface)_75%,var(--card))] dark:[--note-shade:color-mix(in_oklab,var(--note-ground)_86%,black)]">
          {/* Under the middle of the project's mark, clear of the card's
              corner, its point a round dome. Its line is drawn twice as
              wide and filled over, which leaves the outer half: a hairline
              outside the shape, as the card's ring is outside the card.
              Its foot covers the ring it stands on. */}
          <svg
            aria-hidden
            className="pointer-events-none absolute -top-1.75 left-2.5 h-1.75 w-3 fill-(--note-ground) stroke-black/[0.04] [paint-order:stroke]"
            viewBox="0 0 12 7"
          >
            <path
              d="M0 7 L3.9 3.1 C5.1 1.9 6.9 1.9 8.1 3.1 L12 7"
              strokeWidth="2"
            />
          </svg>
          <button
            aria-label="Close"
            className="absolute top-2 right-2 grid size-5 place-items-center rounded-md text-foreground/60 hover:bg-foreground/5 hover:text-foreground"
            onClick={onClose}
            type="button"
          >
            <XIcon className="size-3" />
          </button>
          <p className="pr-5 text-[13px]/[18px] font-semibold text-pretty">
            {/* copy: neil */}
            This is a starter project to teach you how Instrument works.
          </p>
          <p className="mt-1 text-xs/[17px] text-pretty text-foreground/70">
            {/* copy: neil */}
            Submit any of these chats to begin. You can{" "}
            <button
              className="underline decoration-foreground/30 underline-offset-2 hover:text-foreground hover:decoration-foreground/60"
              onClick={onDelete}
              type="button"
            >
              delete this project
            </button>{" "}
            whenever you want.
          </p>
        </div>
      </div>
    </motion.div>
  );
}
