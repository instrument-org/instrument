import { useRef } from "react";

import { useDropToFit } from "../hooks/use-drop-to-fit";

/**
 * What the row drops as it narrows, first to last, each a `data-fold` on what
 * goes: a name leaves its icon behind. The model's account goes first, since it
 * can be a whole address and its tooltip has it. This computer is the usual
 * one, so its name goes next; another computer's stays longest, since it says
 * where the message will run.
 */
const DROP_ORDER = [
  '[data-fold="model-account"]',
  '[data-fold="computer"]',
  '[data-fold="project"]',
  '[data-fold="model-maker"]',
  '[data-fold="model-caret"]',
  '[data-fold="model-choice"]',
  '[data-fold="other-computer"]',
  '[data-fold="model-name"]',
];

/** The shortest a long model's name is cut to before its mark stands for it. */
const MODEL_NAME = { min: 72, selector: '[data-fold="model-name"]' };

/**
 * The composer's button row: `start` at its left, `end` at its right. Names in
 * it show whole or not at all, dropped one at a time by what fits.
 */
export function ComposerActions({
  end,
  start,
}: {
  end: React.ReactNode;
  start: React.ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const slot = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useDropToFit({
    content,
    dropOrder: DROP_ORDER,
    row,
    slot,
    squeeze: MODEL_NAME,
  });
  return (
    <div className="flex min-w-0 flex-1 items-end gap-2" ref={row}>
      <div className="relative flex shrink-0 items-center gap-1.5">{start}</div>
      <div className="relative flex min-w-0 flex-1 justify-end" ref={slot}>
        <div
          className="flex w-max shrink-0 items-center gap-4 @max-[16rem]/composer:gap-2"
          ref={content}
        >
          {end}
        </div>
      </div>
    </div>
  );
}
