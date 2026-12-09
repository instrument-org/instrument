import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  isUpdateAsker,
  noteUpdateAsker,
} from "@/electron-main/lib/update-asker";
import { type AppUpdaterStatus } from "@/electron-main/lib/update-status";

const live = {
  // Each status says whether this window started the check it belongs to.
  status: base.handler(async function* ({ context, signal }) {
    const forThisWindow = (status: AppUpdaterStatus | null) =>
      status && { ...status, askedHere: isUpdateAsker(context.webContentsId) };
    // Subscribed before the first answer, so a status that lands while it is
    // on its way is not lost.
    const statuses = publisher.subscribe("updates.status", { signal });
    yield forThisWindow(context.appUpdater.getStatus());

    for await (const payload of statuses) {
      yield forThisWindow(payload.status);
    }
  }),
};

export const updates = {
  // Fixed for the life of the process, by which updater the app runs.
  canCancelDownload: base.handler(
    ({ context }) => context.appUpdater.canCancelDownload,
  ),
  cancelDownload: base.handler(({ context }) => {
    context.appUpdater.cancelDownload();
  }),
  downloadUpdate: base.handler(async ({ context }) => {
    noteUpdateAsker(context.webContentsId);
    await context.appUpdater.downloadUpdate();
  }),
  // Fixed for the life of the process, by how the app was installed.
  installAsksForPassword: base.handler(
    ({ context }) => context.appUpdater.installAsksForPassword,
  ),
  installsUnattended: base.handler(
    ({ context }) => context.appUpdater.installsUnattended,
  ),
  live,
};
