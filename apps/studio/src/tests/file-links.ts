import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Whether a test can make a link to a file here. Windows makes one only in
 * Developer Mode or for an administrator. A link to a folder needs neither
 * there as a junction (`fs.symlink(target, link, "junction")`), which every
 * other system makes as the link it always does.
 */
export const LINKS_FILES = process.platform !== "win32" || linksFiles();

function linksFiles() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "file-links-"));
  try {
    fs.symlinkSync("target", path.join(folder, "link"), "file");
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(folder, { force: true, recursive: true });
  }
}
