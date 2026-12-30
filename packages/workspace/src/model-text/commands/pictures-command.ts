import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line summary of the `instrument pictures` command, kept
 * apart from the command itself so prompt text can name it without importing
 * the workspace machinery the command runs against.
 */
export const PICTURES_COMMAND = {
  /** Told with the commands only this computer has, on a Mac. */
  computerLine: `\`${INSTRUMENT_COMMAND.name} pictures sort <folder>\` sorts a folder of photos, a camera card's hundreds included, without opening each one: which are blurry, which are near copies of a better one, and which look best. Use it before looking at pictures yourself when there are more than a few to choose between or clear out. The person's Photos library is the Photos app's sort_photos.`,
  name: `${INSTRUMENT_COMMAND.name} pictures`,
  summary:
    "Sorts a folder of photos: the blurry ones, the near copies with the best of each, and the best looking.",
  word: "pictures",
} as const;
