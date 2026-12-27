import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

/** A download in the in-app browser, as its list keeps it. */
const BrowserDownloadSchema = z.object({
  // Set on one an agent saved in its work folder rather than the person's.
  agent: z.boolean().optional(),
  filename: z.string(),
  id: z.string(),
  // Where the file is saved; null when no folder would take it.
  path: z.string().nullable(),
  receivedBytes: z.number(),
  startedAt: z.number(),
  // When it finished, failed or was canceled; absent while it runs, and on a
  // download a build that kept no such time finished.
  endedAt: z.number().optional(),
  // `interrupted` is still running: the network dropped it, and Chromium
  // resumes it when it can or a person stops it.
  state: z.enum([
    "canceled",
    "completed",
    "failed",
    "interrupted",
    "progressing",
  ]),
  // Zero when the server did not say how large the file is.
  totalBytes: z.number(),
  url: z.string(),
});

export type BrowserDownload = z.output<typeof BrowserDownloadSchema>;

const DownloadsSchema = z.object({
  downloads: z.array(BrowserDownloadSchema).catch([]),
});

/** The in-app browser's download list, newest first. */
export const getDownloadsStore = defineStore(() => ({
  cwd: workspaceBrowserDir(),
  name: "downloads",
  schema: DownloadsSchema,
}));
