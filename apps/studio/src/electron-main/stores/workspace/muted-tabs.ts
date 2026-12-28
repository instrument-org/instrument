import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

const MutedTabsStoreSchema = z.object({
  /** The target of each tab the person muted, the one muted longest ago first. */
  targets: z.array(z.string()).catch([]),
});

type MutedTabsStore = z.output<typeof MutedTabsStoreSchema>;

let STORE: null | Store<MutedTabsStore> = null;

/** The tabs a person muted in the in-app browser. */
export const getMutedTabsStore = (): Store<MutedTabsStore> => {
  if (STORE === null) {
    const defaults = MutedTabsStoreSchema.parse({});
    STORE = new Store<MutedTabsStore>({
      cwd: workspaceBrowserDir(),
      defaults,
      deserialize: (value) => {
        const parsed = MutedTabsStoreSchema.safeParse(storeJson(value));
        if (parsed.success) {
          return parsed.data;
        }
        logger.error("Failed to parse muted tabs", parsed.error);
        return defaults;
      },
      name: "muted-tabs",
    });
  }
  return STORE;
};
