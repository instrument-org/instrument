import { z } from "zod";

const Ms = z.number().int().nonnegative();

/**
 * The frames an app window took 50 ms or longer to draw over one stretch, as
 * the window hands them to main to log. Nothing in it says what was on screen:
 * a script is named by what ran it, its function and its file's own name.
 */
export const SlowFramesSchema = z.object({
  /** How much of the frames' time kept a click or key waiting. */
  blockingMs: Ms,
  frames: z.number().int().positive(),
  /** Style, layout and paint at the end of the frames. */
  layoutMs: Ms,
  maxMs: Ms,
  /**
   * Whether Chromium names this page's scripts. It does only for an http(s)
   * page: the dev server's, never the packaged app's own scheme.
   */
  namesScripts: z.boolean(),
  /** The frames' time in neither a named script nor style, layout and paint. */
  otherMs: Ms,
  /** Frames of 100 ms or longer. */
  over100: z.number().int().nonnegative(),
  /**
   * While the window profiles (`frame-profiler.ts`): the components and
   * hooks the frames' sampled time fell under, the most first.
   */
  sampled: z
    .array(z.object({ ms: Ms, name: z.string().max(200) }))
    .max(3)
    .optional(),
  scriptMs: Ms,
  /** The scripts that took the most time, longest first. */
  top: z
    .array(
      z.object({
        /** Style and layout the script made the window work out mid-run. */
        forcedLayoutMs: Ms,
        ms: Ms,
        name: z.string().max(200),
        runs: z.number().int().positive(),
      }),
    )
    .max(3),
  totalMs: Ms,
});

export type SlowFrames = z.output<typeof SlowFramesSchema>;
