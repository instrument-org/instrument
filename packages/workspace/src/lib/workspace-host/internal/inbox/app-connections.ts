import { applyServedAppCatalog } from "../../../apps/catalog";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of app connections and the app catalog it was served. */
export const appConnectionsInbox = {
  /**
   * The app directory our API served, which main used in its own copy
   * (`applyServedAppCatalog`): the host uses it in its copy too.
   */
  applyServedAppCatalog: (message: { document: unknown }) => {
    applyServedAppCatalog(message.document);
  },
} satisfies InboxHandlers;
