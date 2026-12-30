import { z } from "zod";

/** A press of the main mouse button as macOS gave it to a window, before Chromium saw it. */
export const SystemPressSchema = z.object({
  /** When macOS gave it to the app, by the computer's clock. */
  at: z.number(),
  /** The window had the keyboard before the press. */
  isFront: z.boolean(),
  /** The class of the view under the press. */
  view: z.string().max(80),
  /** From the window's top left, in the window's own px. */
  x: z.number(),
  y: z.number(),
});

export type SystemPress = z.output<typeof SystemPressSchema>;

/** What turned presses off across the window; `leftover` is a modal layer's lock with no menu or dialog open. */
export const PressesOffBySchema = z.enum(["held", "leftover", "nothing"]);

export type PressesOffBy = z.output<typeof PressesOffBySchema>;
