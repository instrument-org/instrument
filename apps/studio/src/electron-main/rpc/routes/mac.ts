import {
  dataAccess,
  notificationStatus,
  pickPhotos,
  requestNotifications,
} from "@/electron-main/lib/mac-native";
import { getMacAppIconUrl } from "@/electron-main/lib/file-open-target";
import { refreshNotificationsForSetup } from "@/electron-main/lib/setup-facts";
import { showTestNotification } from "@/electron-main/lib/test-notification";
import { base } from "@/electron-main/rpc/base";
import { appBundleId, getMimeType } from "@instrument-org/workspace/electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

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

/**
 * Apple's Photos picker (`pickPhotos`): the photos and videos the person
 * chose, as bytes a message or a draft takes the way it takes a paste, in
 * the order chosen. Empty when they cancel; null where there is no picker,
 * off macOS or in a build without the helper. The copies the picker wrote
 * go once read.
 */
const choosePhotos = base
  .input(z.object({ title: z.string().min(1) }))
  .output(
    z
      .array(
        z.object({
          content: z.string(),
          filename: z.string(),
          mimeType: z.string(),
          size: z.number(),
        }),
      )
      .nullable(),
  )
  .handler(async ({ input }) => {
    const folder = await fs.mkdtemp(
      path.join(os.tmpdir(), "instrument-photos-"),
    );
    try {
      const picked = await pickPhotos({ folder, title: input.title });
      if (picked === undefined) {
        return null;
      }
      return await Promise.all(
        picked.map(async (file) => {
          const bytes = await fs.readFile(file.path);
          return {
            content: bytes.toString("base64"),
            filename: file.name,
            mimeType: getMimeType(file.name),
            size: bytes.byteLength,
          };
        }),
      );
    } finally {
      await fs.rm(folder, { force: true, recursive: true });
    }
  });

export const mac = { access, appIcon, choosePhotos, notifications };
