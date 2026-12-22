import { type InboxHandlers } from "./handlers";

/** What main tells the host of app connections and the app catalog it was served. */
export const appConnectionsInbox = {} satisfies InboxHandlers;
