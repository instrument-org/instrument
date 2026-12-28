import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

const MutedTabsStoreSchema = z.object({
  /** The target of each tab the person muted, the one muted longest ago first. */
  targets: z.array(z.string()).catch([]),
});

/** The tabs a person muted in the in-app browser. */
export const getMutedTabsStore = defineStore(() => ({
  cwd: workspaceBrowserDir(),
  name: "muted-tabs",
  schema: MutedTabsStoreSchema,
}));
