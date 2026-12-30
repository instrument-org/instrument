import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

const SettingSchema = z.enum(["allow", "block"]).optional().catch(undefined);

/**
 * What a person told the in-app browser about one site's use of the
 * microphone, camera and location: always (`allow`) or never (`block`) for
 * each, ask when neither is set, and the device they picked for the first
 * two, by its name, since a device's id differs from one site to another.
 */
const SiteCaptureSchema = z.object({
  audio: SettingSchema,
  audioDevice: z.string().optional().catch(undefined),
  location: SettingSchema,
  video: SettingSchema,
  videoDevice: z.string().optional().catch(undefined),
});

const SiteCaptureStoreSchema = z.object({
  sites: z.record(z.string(), SiteCaptureSchema).catch({}),
});

export type SiteCapture = z.output<typeof SiteCaptureSchema>;

/** Each site's answers about the microphone, camera and location, by its origin. */
export const getSiteCaptureStore = defineStore(() => ({
  cwd: workspaceBrowserDir(),
  name: "site-capture",
  schema: SiteCaptureStoreSchema,
}));
