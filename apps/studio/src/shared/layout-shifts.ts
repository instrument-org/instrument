import { z } from "zod";

const Count = z.number().int().nonnegative();

/** How many of a stretch's moved things its line names. */
export const MOST_MOVED = 3;

/**
 * The times an app window's contents moved with nobody touching it over one
 * stretch, as the window hands them to main to log. What moved is described
 * by its role or tag and the names of the attributes the app's own code gives
 * it, never by its text.
 */
export const LayoutShiftsSchema = z.object({
  /** Shifts in the window's first ten seconds. */
  atLaunch: Count,
  /** The farthest anything moved. */
  maxPx: Count,
  /** What moved, farthest first. */
  most: z
    .array(
      z.object({
        px: Count,
        /** How many shifts moved it. */
        shifts: z.number().int().positive(),
        /** When it first moved, from the window's start. */
        sinceStartMs: Count,
        target: z.string().max(48),
      }),
    )
    .max(MOST_MOVED),
  shifts: z.number().int().positive(),
});

export type LayoutShifts = z.output<typeof LayoutShiftsSchema>;

/** The log line for one stretch's shifts. */
export function layoutShiftsLine(moved: LayoutShifts) {
  const most = moved.most.map(
    ({ px, shifts, sinceStartMs, target }) =>
      `${target} ${px}px/${shifts} at ${sinceStartMs}ms`,
  );
  return `Layout shifts: n=${moved.shifts} atLaunch=${moved.atLaunch} max=${moved.maxPx}px; most: ${most.join(", ")}`;
}
