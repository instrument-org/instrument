import { fileLine } from "@/client/components/toast-leads";
import { APP_PROTOCOL } from "@instrument-org/shared";
import { safe } from "@orpc/client";
import { toast } from "@/client/lib/toast";
import { type FileType, getFileType } from "@/shared/get-file-type";

import { type ViewerFile } from "../atoms/viewer-file";
import { rpcClient } from "../rpc/client";
import { KEPT_COPY, versionOfComputerFileUrl } from "./computer-file-url";
import { downloadBlob } from "./download-blob";
import { flushFileWrites } from "./file-flush";
import { unsavedCopyOf } from "./unsaved-copies";

/**
 * Copies a file as itself, as the file manager's Copy does, for a chat app,
 * mail or the file manager to paste. What an open editor has not written yet
 * is on disk first.
 */
export async function copyFile({
  filename,
  hostPath,
  url = "",
}: Partial<Pick<ViewerFile, "filename" | "url">> &
  Pick<ViewerFile, "hostPath">) {
  await flushFileWrites(hostPath);
  const [error] = await safe(
    rpcClient.files.copyToClipboard.call({
      paths: [hostPath],
      // An older version is on disk as `v3.pdf`.
      ...(filename !== undefined && versionOfComputerFileUrl(url) === KEPT_COPY
        ? { name: filename }
        : {}),
    }),
  );
  if (error) {
    toast.error("Couldn’t copy the file", {
      cause: error,
      line: fileLine({ path: hostPath }),
    });
    throw error;
  }
}

/** Copies a text file's text, for Copy Text. */
export async function copyFileText({ hostPath }: Pick<ViewerFile, "hostPath">) {
  await flushFileWrites(hostPath);
  const [error] = await safe(rpcClient.files.copyText.call({ path: hostPath }));
  if (error) {
    toast.error("Couldn’t copy the text", {
      cause: error,
      line: fileLine({ path: hostPath }),
    });
    throw error;
  }
}

/**
 * The kinds of file whose text a person pastes into a message or a document.
 * A notebook's and a drawing's text is the JSON they are stored as, which is
 * nobody's idea of what is in them.
 *
 * Exhaustive so a new `FileType` has to decide.
 */
const HAS_TEXT_TO_COPY: Record<FileType, boolean> = {
  archive: false,
  audio: false,
  code: true,
  csv: true,
  docx: false,
  excalidraw: false,
  html: true,
  image: false,
  iwork: false,
  jsonl: true,
  markdown: true,
  notebook: false,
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

export function hasTextToCopy(file: ViewerFile) {
  return HAS_TEXT_TO_COPY[getFileType(file)];
}

export async function downloadFile(file: ViewerFile) {
  try {
    const edited = await unsavedCopyOf(file.hostPath);
    const response = edited ? new Response(edited) : await fetch(file.url);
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
