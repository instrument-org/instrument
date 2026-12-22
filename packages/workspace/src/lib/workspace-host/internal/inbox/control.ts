import { type InboxHandlers } from "./handlers";

/** What main tells the host of the app itself: which workspace is in front, and when to look again at the Mac apps. */
export const controlInbox = {} satisfies InboxHandlers;
