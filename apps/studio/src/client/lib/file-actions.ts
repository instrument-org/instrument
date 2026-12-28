import { fileLine } from "@/client/components/toast-leads";
import { APP_PROTOCOL } from "@instrument-org/shared";
import { isDefinedError, safe } from "@orpc/client";
import { toast } from "@/client/lib/toast";
import { type FileType, getFileType } from "@/shared/get-file-type";

import { type ViewerFile } from "../atoms/viewer-file";
import { rpcClient } from "../rpc/client";
import { downloadBlob } from "./download-blob";

/**
 * Copies an image's pixels or a text file's text, or the file itself where it
 * has neither to give (an SVG, or a GIF, whose pixels the app can't read).
 */
export async function copyFileToClipboard({
  hostPath,
  isImage,
}: {
  hostPath: string;
  isImage: boolean;
}) {
  const [error] = await safe(
    rpcClient.utils.copyFileToClipboard.call({
      filePath: hostPath,
      isImage,
    }),
  );
  if (!error) {
    return;
  }
  if (isDefinedError(error) && error.code === "UNSUPPORTED_TYPE") {
    await copyFileItself(hostPath);
    return;
  }
  copyFailed(hostPath, error);
  throw error;
}

async function copyFileItself(hostPath: string) {
  const [error] = await safe(
    rpcClient.files.copyToClipboard.call({ paths: [hostPath] }),
  );
  if (error) {
    copyFailed(hostPath, error);
    throw error;
  }
}

function copyFailed(hostPath: string, error: unknown) {
  toast.error("Couldn’t copy the file", {
    cause: error,
    line: fileLine({ path: hostPath }),
  });
}

// Whether the file's bytes are text a user could paste somewhere, so Copy puts
// its text on the clipboard rather than the file itself.
//
// Exhaustive so a new `FileType` has to decide. The Office formats
// are zip containers, so their bytes are not paste-able even though the
// documents inside them are mostly text.
const IS_TEXT_LIKE: Record<FileType, boolean> = {
  archive: false,
  audio: false,
  code: true,
  csv: true,
  docx: false,
  excalidraw: true,
  html: true,
  image: false,
  iwork: false,
  jsonl: true,
  markdown: true,
  // A notebook is JSON on disk, so its bytes paste as text the same way an
  // HTML file's source does.
  notebook: true,
  parquet: false,
  pdf: false,
  photoshop: false,
  pptx: false,
  sqlite: false,
  text: true,
  unknown: false,
  video: false,
  xlsx: false,
};

/**
 * Copies a file the way a paste elsewhere can use it: an image's pixels and a
 * text file's text, and anything else as the file itself, as the file
 * manager's Copy leaves it, for a chat app, mail or the file manager to paste.
 * An image or text file whose contents can't be copied goes as the file too.
 */
export async function copyFile(file: ViewerFile) {
  const fileType = getFileType(file);
  const isImage = fileType === "image";
  if (isImage || IS_TEXT_LIKE[fileType]) {
    await copyFileToClipboard({ hostPath: file.hostPath, isImage });
    return;
  }
  await copyFileItself(file.hostPath);
}

export async function downloadFile(file: ViewerFile) {
  try {
    const response = await fetch(file.url);
    if (!response.ok) {
      throw new Error(`Failed to fetch file: ${response.statusText}`);
    }
    const blob = await response.blob();
    downloadBlob({
      ...file,
      blob,
    });
  } catch (error) {
    toast.error("Couldn’t save the file", {
      cause: error,
      line: fileLine({ path: file.filename }),
    });
    throw error;
  }
}

export function isFileDownloadable(url: string) {
  if (!url.trim()) {
    return false;
  }

  if (url.startsWith("data:")) {
    return true;
  }

  try {
    const urlObj = new URL(url);
    return (
      urlObj.protocol === `${APP_PROTOCOL}:` ||
      urlObj.hostname === "localhost" ||
      urlObj.hostname.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}
