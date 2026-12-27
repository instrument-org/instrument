import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

/**
 * A site a person told the in-app browser may always hand one kind of link
 * to another app: `https://app.slack.com` and `slack:`.
 */
const AllowedLinkSchema = z.object({
  origin: z.string(),
  scheme: z.string(),
});

const ExternalAppLinksSchema = z.object({
  allowed: z.array(AllowedLinkSchema).catch([]),
});

/** The sites that open another app's links without asking first. */
export const getExternalAppLinksStore = defineStore(() => ({
  cwd: workspaceBrowserDir(),
  name: "external-app-links",
  schema: ExternalAppLinksSchema,
}));
