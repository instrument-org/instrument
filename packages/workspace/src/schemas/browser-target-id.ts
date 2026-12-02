import { type z } from "zod";

import { StoreId } from "./store-id";

// The bridge routing key for one browser view: the id of the window tab it
// is drawn in. Branded apart from a tab id, since a tab showing a screen of
// the app has no browser view.
export const BrowserTargetIdSchema = StoreId.TabSchema.brand("BrowserTargetId");

export type BrowserTargetId = z.output<typeof BrowserTargetIdSchema>;
