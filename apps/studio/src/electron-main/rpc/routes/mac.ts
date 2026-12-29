import {
  dataAccess,
  notificationStatus,
  pickPhotos,
  requestNotifications,
} from "@/electron-main/lib/mac-native";
import { photoPicture as readPhotoPicture } from "@/electron-main/lib/photo-pictures";
import { getMacAppIconUrl } from "@/electron-main/lib/file-open-target";
import { refreshNotificationsForSetup } from "@/electron-main/lib/setup-facts";
import { showTestNotification } from "@/electron-main/lib/test-notification";
import { stageFilesIntoDraft } from "@/electron-main/drafts/serve-drafts";
import {
  askForLocalNetwork,
  localNetworkAccess,
  localNetworkRuleChanges,
} from "@/electron-main/lib/local-network";
import { base } from "@/electron-main/rpc/base";
import { getMimeType } from "@instrument-org/workspace/files";
import { appBundleId } from "@instrument-org/workspace/permissions";
import { distinct, liveRead } from "@instrument-org/workspace/rpc";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const execFileAsync = promisify(execFile);

/**
 * The Mac bridge (lib/mac-native.ts), for pages that ask the user for
 * something macOS guards before the first task needs it: setup's
 * notifications and Mac-data steps, and Settings showing where each stands.
 * Off macOS, every status is `unsupported`.
 */

const DataKindSchema = z.enum([
  "calendars",
  "contacts",
  "music",
  "photos",
  "reminders",
]);

const notifications = {
  /** Never asked, allowed, provisional, or denied; `unsupported` where it cannot be known. */
  status: base.handler(() => notificationStatus()),
  /** The system's prompt when nobody has answered it; the standing answer otherwise. */
  request: base.handler(async () => {
    const answer = await requestNotifications();
    void refreshNotificationsForSetup();
    return answer;
  }),
  /**
   * Setup's test notification: answers `clicked` when the person clicks it,
   * or `timed-out` after `timeoutMs`.
   */
  test: base
    .input(z.object({ timeoutMs: z.number().int().positive().max(600_000) }))
    .handler(({ input }) => showTestNotification(input)),
};

const access = {
  /** Where the user stands on Calendars, Reminders, or Contacts, without asking. */
  status: base
    .input(z.object({ kind: DataKindSchema }))
    .handler(({ input }) => dataAccess(input.kind)),
  /** The system's prompt for one kind when nobody has answered it. */
  request: base
    .input(z.object({ kind: DataKindSchema }))
    .handler(({ input }) => dataAccess(input.kind, { request: true })),
};

/**
 * A Mac app's own icon, by the name a permission card or Settings shows it
 * by, or by its bundle id: null off macOS, or where no app goes by it.
 */
const appIcon = base
  .input(z.object({ app: z.string() }))
  .output(z.object({ url: z.string().nullable() }))
  .handler(async ({ input }) => {
    const bundleId = await appBundleId(input.app);
    return {
      url:
        bundleId === undefined
          ? null
          : await getMacAppIconUrl(bundleId).catch(() => null),
    };
  });

/** Where the Photos picker's copies are written, a folder for each time it opens. */
const PICKED_PHOTOS = path.join(os.tmpdir(), "instrument-photos");

/** How long the picker's copies are kept for a card's message to copy them. */
const PICKED_PHOTOS_KEPT_MS = 60 * 60_000;

/** Takes away the picker's earlier copies once no message could still be copying them. */
async function clearOldPickedPhotos() {
  const entries = await fs.readdir(PICKED_PHOTOS).catch(() => []);
  await Promise.all(
    entries.map(async (entry) => {
      const at = path.join(PICKED_PHOTOS, entry);
      const stats = await fs.stat(at).catch(() => undefined);
      if (stats && Date.now() - stats.mtimeMs > PICKED_PHOTOS_KEPT_MS) {
        await fs.rm(at, { force: true, recursive: true });
      }
    }),
  );
}

/**
 * Apple's Photos picker (`pickPhotos`): the photos and videos the person
 * chose, by path, in the order chosen, which a message takes as it takes
 * files from the open panel. Given a draft, they are moved into its own
 * folder, so they last as long as it does and go with its message; otherwise
 * they are left where the picker wrote them for an hour. Empty when the
 * person cancels; null where there is no picker, off macOS or in a build
 * without the helper.
 */
const choosePhotos = base
  .input(z.object({ draftId: z.string().optional(), title: z.string().min(1) }))
  .output(
    z
      .array(
        z.object({
          filename: z.string(),
          mimeType: z.string(),
          path: z.string(),
          size: z.number(),
        }),
      )
      .nullable(),
  )
  .handler(async ({ input }) => {
    await clearOldPickedPhotos();
    await fs.mkdir(PICKED_PHOTOS, { recursive: true });
    const folder = await fs.mkdtemp(path.join(PICKED_PHOTOS, "pick-"));
    const picked = await pickPhotos({ folder, title: input.title }).catch(
      async (error: unknown) => {
        await fs.rm(folder, { force: true, recursive: true });
        throw error;
      },
    );
    if (picked === undefined || picked.length === 0) {
      await fs.rm(folder, { force: true, recursive: true });
      return picked === undefined ? null : [];
    }
    if (input.draftId !== undefined) {
      try {
        const moved = await stageFilesIntoDraft(
          input.draftId,
          picked.map((file) => file.path),
        );
        return moved.map((file) => ({
          filename: path.basename(file.path),
          mimeType: getMimeType(file.path),
          path: file.path,
          size: file.size,
        }));
      } finally {
        await fs.rm(folder, { force: true, recursive: true });
      }
    }
    return Promise.all(
      picked.map(async (file) => ({
        filename: file.name,
        mimeType: getMimeType(file.name),
        path: file.path,
        size: (await fs.stat(file.path)).size,
      })),
    );
  });

/**
 * A photo in the person's library, by its PhotoKit id, for a reply that names
 * it (`lib/photo-pictures.ts`). A page cannot ask: only a window of the app's
 * own opens the RPC bridge.
 */
const photoPicture = base
  .input(
    z.object({
      download: z.boolean(),
      // Never a comma or a leading dash, which the helper reads as its own.
      id: z.string().regex(/^\w[\w-]*(?:\/\w+)*$/),
      longest: z.number().int().positive().max(4096),
    }),
  )
  .output(
    z.discriminatedUnion("status", [
      z.object({ jpeg: z.instanceof(Blob), status: z.literal("here") }),
      z.object({
        status: z.enum(["missing", "not-allowed", "undrawn", "unsupported"]),
      }),
    ]),
  )
  .handler(async ({ input }) => {
    const picture = await readPhotoPicture(input);
    return picture.status === "here"
      ? {
          jpeg: new Blob([picture.jpeg], { type: "image/jpeg" }),
          status: "here",
        }
      : picture;
  });

/** Opens one of the Mac's apps by its bundle id, as the Dock would. */
const openApp = base
  .input(z.object({ bundleId: z.string().regex(/^[\w.-]+$/) }))
  .handler(async ({ input }) => {
    await execFileAsync("/usr/bin/open", ["-b", input.bundleId]);
  });

/**
 * macOS's Local Network setting for the app: `ask` raises its dialog on
 * purpose, for a person who answers before anything reaches the network.
 */
const localNetwork = {
  ask: base.handler(() => askForLocalNetwork()),
};

const live = {
  /** The app's Local Network answer, sent again whenever macOS rewrites its rules. */
  localNetwork: base.handler(async function* ({ signal }) {
    yield* distinct(
      liveRead({
        changes: [
          localNetworkRuleChanges(signal ?? new AbortController().signal),
        ],
        read: localNetworkAccess,
      }),
    );
  }),
};

export const mac = {
  access,
  appIcon,
  choosePhotos,
  live,
  localNetwork,
  notifications,
  openApp,
  photoPicture,
};
