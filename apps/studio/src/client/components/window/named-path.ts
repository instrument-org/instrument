import { toast } from "@/client/lib/toast";
import { fileHref, folderHref } from "@/shared/computer-href";
import { getFileType } from "@/shared/get-file-type";
import { isFolderPath, type TabFile } from "@instrument-org/workspace/client";

/**
 * Where a copy a chat kept of a file opens: the file, with the copy shown
 * over it, so the row names the file and Restore shows it without opening it
 * again. A page's file is drawn by a guest of its own, so its copy opens in
 * its place.
 */
export function versionHref(file: string, copy: string) {
  return getFileType({ filename: file }) === "html"
    ? fileHref(copy)
    : fileHref(file, { version: copy });
}

/** The address of the tab that shows what a path was found to be (`TabFile`). */
export function hrefOfFound({ isFolder, path, versionOf }: TabFile): string {
  if (isFolder) {
    return folderHref(path);
  }
  return versionOf === undefined
    ? fileHref(path)
    : versionHref(versionOf, path);
}

/** Says a path a reply or the conversation named is nothing this window can show. */
export function sayNothingAt(path: string) {
  toast.info("Nothing at that path", {
    description: isFolderPath(path)
      ? "Not a folder Instrument can reach."
      : "Not a file Instrument can reach.",
    line: path,
  });
}
