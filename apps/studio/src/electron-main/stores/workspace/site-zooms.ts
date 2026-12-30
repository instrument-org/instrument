import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

const SiteZoomsStoreSchema = z.object({
  /** The zoom factor a person set for each site other than 100%, by `siteZoomKey`. */
  zooms: z.record(z.string(), z.number().positive().catch(1)).catch({}),
});

/** The zoom a person set for each site in the in-app browser. */
export const getSiteZoomsStore = defineStore(() => ({
  cwd: workspaceBrowserDir(),
  name: "site-zooms",
  schema: SiteZoomsStoreSchema,
}));
