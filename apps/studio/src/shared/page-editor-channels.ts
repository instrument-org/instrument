/**
 * The IPC channels of the page editor that runs in a page tab's guest: the
 * one synchronous question its preload asks main at document start, and the
 * one it and the window talk on (see `page-editor-messages.ts`). Kept apart
 * from the messages' schema so the sandboxed preload can name them without
 * bundling a validator.
 */

/** The guest preload asks main whether this load is an edit, and gets the editor if it is. */
export const PAGE_EDITOR_BOOT_CHANNEL = "page-editor:boot";

/** Between the editor in the guest and the window that embeds it. */
export const PAGE_EDITOR_CHANNEL = "page-editor";

/**
 * A key a local page had no use for, from the guest to the window that
 * embeds it: `"up"` or `"down"`, an arrow the page neither answered nor had
 * anything left to scroll with, which a surface walking a folder beside the
 * page takes as a step to the file before or after; or `"escape"`, pressed
 * with nothing of the page's open, which hands the keyboard back to that
 * folder.
 */
export const PAGE_EDGE_CHANNEL = "page-edge";

/**
 * Whether a local page has something open over itself that Escape closes (a
 * modal dialog, full screen, a popover), from the guest to the window, sent
 * each time that changes.
 */
export const PAGE_LAYER_CHANNEL = "page-layer";

/**
 * The window driving a local page while the keyboard stays beside it, from
 * the window to the guest (`PageRemoteMessage`): a key handed to the page,
 * a scroll by a screen, or closing what the page has open.
 */
export const PAGE_REMOTE_CHANNEL = "page-remote";

export type PageRemoteMessage =
  | { key: "ArrowLeft" | "ArrowRight"; type: "key" }
  | { by: -1 | 1; type: "scroll" }
  | { type: "close-layer" };

/**
 * What a page is capturing, from the guest's preload to main: `"audio"`,
 * `"video"`, both joined by a comma, or `""` once it has let go of both.
 */
export const PAGE_CAPTURE_CHANNEL = "page-capture";

/**
 * A field of the page was changed by real input, from the guest's preload to
 * main, with nothing on it.
 */
export const PAGE_EDIT_CHANNEL = "page-edit";

/**
 * Whether a video of the page plays in its own floating window, from the
 * guest's preload to main, as `true` or `false` each time that changes.
 */
export const PAGE_PICTURE_IN_PICTURE_CHANNEL = "page-picture-in-picture";

/**
 * The size of a page's viewport, as width and height: from the guest
 * preload's main frame to main each time it changes, and from main on to
 * every other frame in the page, which reports it as its window's.
 */
export const PAGE_SIZE_CHANNEL = "page-size";

/** A frame's synchronous ask for its page's size before it has heard one; main answers with the last the page told, or `null`. */
export const PAGE_SIZE_ASK_CHANNEL = "page-size:ask";

/** From main to the guest's preload: end every track the page is capturing. */
export const PAGE_CAPTURE_STOP_CHANNEL = "page-capture:stop";

/** From main to the guest's preload: the devices picked for the site, as JSON of their names. */
export const PAGE_CAPTURE_DEVICES_CHANNEL = "page-capture:devices";

/** From main to the guest's preload: `true` to send silence and a black picture, `false` to resume. */
export const PAGE_CAPTURE_PAUSE_CHANNEL = "page-capture:pause";

/**
 * A page's `prompt`, asked synchronously by the guest preload's stand-in for
 * it, which main answers once the person or the agent has: the dialog's
 * kind, its message, and the default answer it offers.
 */
export const PAGE_DIALOG_CHANNEL = "page-dialog";

/**
 * Where a page is about to go, from the guest to main as the navigation
 * starts (the Navigation API's `navigate` event): its address, its kind
 * (`push`, `replace`, `reload` or `traverse`), and for a traverse how many
 * steps back or forward. Main reads it when the page's `beforeunload` holds
 * the navigation up, so a person who chooses to leave goes there.
 */
export const PAGE_LEAVING_CHANNEL = "page-leaving";
