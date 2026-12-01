import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

const SiteZoomsStoreSchema = z.object({
  /** The zoom factor a person set for each site other than 100%, by `siteZoomKey`. */
  zooms: z.record(z.string(), z.number().positive().catch(1)).catch({}),
});

type SiteZoomsStore = z.output<typeof SiteZoomsStoreSchema>;

let STORE: null | Store<SiteZoomsStore> = null;

/** The zoom a person set for each site in the in-app browser. */
export const getSiteZoomsStore = (): Store<SiteZoomsStore> => {
  if (STORE === null) {
    const defaults = SiteZoomsStoreSchema.parse({});
    STORE = new Store<SiteZoomsStore>({
      cwd: workspaceBrowserDir(),
      defaults,
      deserialize: (value) => {
        const parsed = SiteZoomsStoreSchema.safeParse(storeJson(value));
        if (parsed.success) {
          return parsed.data;
        }
        logger.error("Failed to parse site zooms", parsed.error);
        return defaults;
      },
      name: "site-zooms",
    });
  }
  return STORE;
};
