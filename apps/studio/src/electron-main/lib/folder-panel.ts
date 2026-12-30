import { type BrowserWindow, dialog } from "electron";

import { osConventionsFor } from "@/shared/os-conventions";

/**
 * The folder the person chooses in the system's own panel, or null when they
 * cancel.
 *
 * Pass the parent window so macOS presents a window-modal sheet, which keeps
 * the open-panel service warm across opens. Without a parent it falls back to
 * app-modal and cold-starts the panel every time (~2-3s). The window that
 * asked, so a panel opened from a second window opens on that window and
 * never on one that is not on screen: a dialog owned by a hidden window is a
 * question nobody can answer, and reads as the app having stopped.
 */
export async function chooseFolder(
  parentWindow: BrowserWindow | null,
  {
    buttonLabel,
    message,
    startingAt,
  }: {
    /** What the confirm button says; the system's own word when absent. */
    buttonLabel?: string;
    /**
     * A line the panel shows above the file list. The sheet covers the
     * window that asked, so a panel opened for a reason carries the reason
     * with it rather than leaving it behind under the sheet.
     */
    message?: string;
    /**
     * Where the panel opens. Choosing a folder in the system's own panel is
     * the person's intent, which the Mac honors without its own prompt, so a
     * panel opened at a folder it refused to read is the way to read it.
     */
    startingAt?: string;
  },
): Promise<null | string> {
  const title = message ?? osConventionsFor(process.platform).folderPickerTitle;
  const options = {
    ...(buttonLabel ? { buttonLabel } : {}),
    ...(startingAt ? { defaultPath: startingAt } : {}),
    ...(message ? { message } : {}),
    ...(title ? { title } : {}),
    properties: ["openDirectory", "createDirectory"] as const,
  } satisfies Electron.OpenDialogOptions;
  const result = await (parentWindow
    ? dialog.showOpenDialog(parentWindow, options)
    : dialog.showOpenDialog(options));
  return result.canceled ? null : (result.filePaths[0] ?? null);
}
