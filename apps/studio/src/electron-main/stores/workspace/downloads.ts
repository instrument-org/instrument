import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import Store from "@/electron-main/stores/store";
import { updateJsonRecordSync } from "@instrument-org/workspace/launch";
import path from "node:path";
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

type Downloads = z.output<typeof DownloadsSchema>;

/** What the list's file is called in the workspace's browser folder, without its `.json`. */
const DOWNLOADS_NAME = "downloads";

let STORE: null | Store<Downloads> = null;

/** The in-app browser's download list, newest first. */
export const getDownloadsStore = (): Store<Downloads> => {
  if (STORE === null) {
    const defaults = DownloadsSchema.parse({});
    STORE = new Store<Downloads>({
      cwd: workspaceBrowserDir(),
      defaults,
      deserialize: (value) => {
        const parsed = DownloadsSchema.safeParse(storeJson(value));
        if (parsed.success) {
          return parsed.data;
        }
        logger.error("Failed to parse browser downloads", parsed.error);
        return defaults;
      },
      name: DOWNLOADS_NAME,
    });
  }
  return STORE;
};

/**
 * Puts each download's file where `where` says it is now, in the file itself:
 * run by a move at launch, before anything opens the list.
 */
export function rewriteDownloads(
  browserDir: string,
  where: (hostPath: string) => string,
): string[] {
  const file = path.join(browserDir, `${DOWNLOADS_NAME}.json`);
  let moved = 0;
  // oxlint-disable-next-line studio/no-sync-content-read -- the machine folder is on local disk, and a move at launch is synchronous
  updateJsonRecordSync(file, ({ downloads }) => {
    if (!Array.isArray(downloads)) {
      return undefined;
    }
    const next = downloads.map((download: unknown): unknown => {
      const listed = z.looseObject({ path: z.string() }).safeParse(download);
      const at = listed.success ? where(listed.data.path) : undefined;
      if (!listed.success || at === listed.data.path) {
        return download;
      }
      moved += 1;
      return { ...listed.data, path: at };
    });
    return moved === 0 ? undefined : { downloads: next };
  });
  return moved === 0
    ? []
    : [`wrote ${moved.toString()} download(s) where they went in ${file}`];
}
