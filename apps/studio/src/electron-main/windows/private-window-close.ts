import { runningPrivateDownloadNames } from "@/electron-main/browser-view/download-list";
import { type BrowserWindow, dialog } from "electron";

/** Downloads named one per line before the rest are counted, as the quit alert names them. */
const NAMED_MAX = 5;

/**
 * The alert closing the last private window puts up, or nothing when its
 * close cancels nothing: only the private session's downloads still running
 * are asked about, as Chrome asks closing its last Incognito window.
 */
function privateClosePrompt(
  downloadNames: readonly string[],
): { detail: string; message: string } | undefined {
  if (downloadNames.length === 0) {
    return undefined;
  }
  const named = downloadNames.slice(0, NAMED_MAX);
  const rest = downloadNames.length - named.length;
  const lead =
    downloadNames.length === 1
      ? "Closing it cancels this download:"
      : "Closing it cancels these downloads:";
  return {
    detail: [lead, ...named, ...(rest > 0 ? [`and ${rest} more`] : [])].join(
      "\n",
    ),
    message: "Close the last private window?",
  };
}

/**
 * Asks before the last private window closes while its downloads run, on
 * that window. True when it closes: nothing was running, or the person
 * chose to close.
 */
export async function askBeforeClosingLastPrivateWindow(
  window: BrowserWindow,
): Promise<boolean> {
  const prompt = privateClosePrompt(runningPrivateDownloadNames());
  if (!prompt) {
    return true;
  }
  const { response } = await dialog.showMessageBox(window, {
    buttons: ["Cancel", "Close"],
    cancelId: 0,
    defaultId: 0,
    detail: prompt.detail,
    message: prompt.message,
    noLink: true,
    type: "warning",
  });
  return response === 1;
}
