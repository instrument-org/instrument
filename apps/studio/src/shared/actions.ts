/**
 * The one-way IPC channel a window tells the main process on what the person
 * did that only the window sees, for the action log. Sent rather than over
 * oRPC, whose every call is also a breadcrumb. The main process checks each
 * one against the log's schema before recording it
 * (`electron-main/lib/actions.ts`).
 */
export const RECORD_ACTION_CHANNEL = "record-action";

/**
 * The kinds of action a window may report: the screen in front once it
 * settles, the errors it showed, and the bookmarks the person added or
 * removed in it, which main cannot tell from the ones the window changes on
 * its own. Every other kind is recorded where it happens, in the main
 * process, and one a window sends is ignored.
 */
export const WINDOW_ACTION_KINDS = [
  "change",
  "chat",
  "error",
  "folder",
  "screen",
] as const;

export { DEFAULT_MODEL_SETTING } from "@instrument-org/shared";

/** The name the action log keeps a change of the image model under. */
export const IMAGE_MODEL_SETTING = "Image model";

/** The name the action log keeps a change of the video model under. */
export const VIDEO_MODEL_SETTING = "Video model";

export type WindowActionKind = (typeof WINDOW_ACTION_KINDS)[number];
