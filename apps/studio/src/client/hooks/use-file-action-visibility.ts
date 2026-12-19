import { type ViewerFile } from "@/client/atoms/viewer-file";
import { isFileDownloadable } from "@/client/lib/file-actions";

// Which actions a file's menu offers. Answered from the file's URL, not from
// whether it is on disk: an action that turns out to have no file behind it
// says so when it runs, which is both accurate and later than any
// check made while drawing the menu could be.
export function useFileActionVisibility(file: ViewerFile) {
  const isDownloadable = isFileDownloadable(file.url);

  return {
    // Every file on this computer copies: see `copyFile`.
    showCopy: isDownloadable,
    showDownload: isDownloadable,
    showOpen: true,
    showReveal: true,
  };
}
