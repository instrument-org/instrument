import { z } from "zod";

const Ms = z.number().int().nonnegative();

/** How many of a stretch's slowest interactions its line names. */
export const WORST_INTERACTIONS = 2;

/**
 * The clicks, presses and keys an app window was slow to show the result of
 * over one stretch, as the window hands them to main to log. A control is
 * described by its role or tag and the names of the attributes the app's own
 * code gives it, never by its label, its value or anything typed into it.
 */
export const SlowInteractionsSchema = z.object({
  /** The window's interactions from the first slow one to the line, slow or not, where Chromium counts them. */
  of: z.number().int().nonnegative().optional(),
  /** Interactions of 100 ms or longer. */
  over100: z.number().int().nonnegative(),
  maxMs: Ms,
  /** Interactions over their budget: 33 ms for a key in a text field, 50 ms for anything else. */
  slow: z.number().int().positive(),
  /** The slowest, longest first. */
  worst: z
    .array(
      z.object({
        /** From the input to the code that handled it starting. */
        delayMs: Ms,
        /**
         * The long frame the input was handled in, when it was 50 ms or
         * longer: its length, its style and layout, and the script that
         * took the most of it where Chromium names scripts.
         */
        frame: z
          .object({
            layoutMs: Ms,
            ms: Ms,
            script: z.string().max(80).optional(),
          })
          .optional(),
        /** The event, as `keydown` or `pointerdown`. */
        kind: z.string().max(24),
        ms: Ms,
        /** From the code that handled it ending to the frame that showed the result. */
        paintMs: Ms,
        /** The code that handled it. */
        runMs: Ms,
        target: z.string().max(48),
      }),
    )
    .max(WORST_INTERACTIONS),
});

export type SlowInteractions = z.output<typeof SlowInteractionsSchema>;

/** The log line for one stretch's slow interactions. */
export function slowInteractionsLine(slow: SlowInteractions) {
  const worst = slow.worst.map(
    ({ delayMs, frame, kind, ms, paintMs, runMs, target }) =>
      `${kind} ${target} ${ms}ms (delay=${delayMs} run=${runMs} paint=${paintMs}${frame ? `; frame ${frame.ms}ms layout=${frame.layoutMs}ms${frame.script ? ` ${frame.script}` : ""}` : ""})`,
  );
  return `Slow interactions: n=${slow.slow}${slow.of === undefined ? "" : ` of=${slow.of}`} over100=${slow.over100} max=${slow.maxMs}ms; worst: ${worst.join(", ")}`;
}
