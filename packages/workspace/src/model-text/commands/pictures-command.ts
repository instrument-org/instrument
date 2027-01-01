import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line summary of the `instrument pictures` command, kept
 * apart from the command itself so prompt text can name it without importing
 * the workspace machinery the command runs against.
 */
export const PICTURES_COMMAND = {
  /** Told with the commands only this computer has, on a Mac. */
  computerLine: `\`${INSTRUMENT_COMMAND.name} pictures sort <folder>\` finds the blurry photos, the near copies and the best looking ones in a folder without opening each. Use it before looking at pictures yourself when there are more than a few to choose between or clear out. For the person's Photos library, use the Photos app's sort_photos.`,
  name: `${INSTRUMENT_COMMAND.name} pictures`,
  summary:
    "Sorts a folder of photos: the blurry ones, the near copies with the best of each, and the best looking.",
  word: "pictures",
} as const;
