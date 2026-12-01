import { type BrowserWindow, dialog, type WebContents } from "electron";

import { log } from "./log";
import { SAVE_FORMATS, saveName, saveTypeOf } from "./save-page-format";

/**
 * Asks where to save a guest's page, and in which format, over `parent`
 * when there is one, and saves it there.
 */
export async function savePageWithDialog(
  guest: WebContents,
  parent: BrowserWindow | null,
) {
  const options = {
    defaultPath: saveName({ title: guest.getTitle(), url: guest.getURL() }),
    filters: SAVE_FORMATS.map(({ extension, name }) => ({
      extensions: [extension],
      name,
    })),
  };
  const { canceled, filePath } = await (parent
    ? dialog.showSaveDialog(parent, options)
    : dialog.showSaveDialog(options));
  if (canceled || !filePath || guest.isDestroyed()) {
    return;
  }
  try {
    await guest.savePage(filePath, saveTypeOf(filePath));
  } catch (error) {
    log.warn(`savePage failed error=${String(error)}`);
  }
}
