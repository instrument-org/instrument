import { fileLine } from "@/client/components/toast-leads";
import { APP_PROTOCOL } from "@instrument-org/shared";
import { isDefinedError, safe } from "@orpc/client";
import { toast } from "@/client/lib/toast";
import { type FileType, getFileType } from "@/shared/get-file-type";

import { type ViewerFile } from "../atoms/viewer-file";
import { rpcClient } from "../rpc/client";
import { downloadBlob } from "./download-blob";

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
 * A file whose bytes turn out not to be text goes as the file too.
 */
export async function copyFile(file: ViewerFile) {
  const fileType = getFileType(file);
  if (fileType === "image" || IS_TEXT_LIKE[fileType]) {
    const [error] = await safe(
      rpcClient.utils.copyFileToClipboard.call({
        filePath: file.hostPath,
        isImage: fileType === "image",
      }),
    );
    if (!error) {
      return;
    }
    if (!(isDefinedError(error) && error.code === "UNSUPPORTED_TYPE")) {
      copyFailed(file.hostPath, error);
      throw error;
    }
  }
  const [error] = await safe(
    rpcClient.files.copyToClipboard.call({ paths: [file.hostPath] }),
  );
  if (error) {
    copyFailed(file.hostPath, error);
    throw error;
  }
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
