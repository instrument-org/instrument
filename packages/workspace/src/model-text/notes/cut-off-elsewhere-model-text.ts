import { CHECK_BEFORE_EFFECTS } from "./moved-from-model-text";
import { systemNote } from "./system-note";

/**
 * Tells the model that the work above it was another computer's, which went
 * to sleep partway: what it wrote reads as the model's own earlier steps,
 * and some of what it did may not have arrived.
 */
export function cutOffElsewhereNote(computer: string): string {
  return systemNote`
    The unfinished work above was being done on ${computer}, another of the user's computers, which went to sleep partway through. It has been asked to stop there, and you are on this computer now. What it did last may not be above. ${CHECK_BEFORE_EFFECTS}
  `.trim();
}
