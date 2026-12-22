import { type InboxHandlers } from "./handlers";

/** What main tells the host of the in-app browser: tabs the person used or a page opened, downloads, and refused pickers. */
export const browserInbox = {} satisfies InboxHandlers;
