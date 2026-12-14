import { type z } from "zod";

import { StoreId } from "./store-id";

// The bridge routing key for one browser view: the id of the window tab's
// visit that shows it (`VisitId`), or of a page no tab shows. Branded apart
// from a tab id, since a tab showing a screen of the app has no browser view.
export const BrowserTargetIdSchema = StoreId.TabSchema.brand("BrowserTargetId");

export type BrowserTargetId = z.output<typeof BrowserTargetIdSchema>;

declare const visitBrand: unique symbol;

// The id one of a window tab's visits goes by, which the page it shows opens
// under (studio's `visitIdOf`). A tab keeps its own id through every visit,
// so its id names its page's view only on its first; branded apart, so a tab
// id is not taken for one.
export type VisitId = string & { readonly [visitBrand]: true };
