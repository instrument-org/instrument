import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { safeName } from "../folder-name";
import { copyNamed, keepQuarantine } from "./copy-out";

export { checkCopiesFolder } from "./copy-out";

/** What a copy is called where the attachment's own name leaves nothing to call it. */
const UNNAMED = "attachment";

/** Words made only of what `safeName` takes out. */
// oxlint-disable-next-line no-control-regex -- the characters a name may not hold
const NOTHING_KEPT = /^["$*<>?|\s.\u0000-\u001F]*$/;

/** An extension a name keeps when the words before it are cut: letters and digits, up to 16. */
const EXTENSION = /\.[\p{L}\p{N}]{1,16}$/u;

/**
 * An attachment's name as a file's. The sender chose it, so it can be a path,
 * a hidden file's name or thousands of characters long: separators become
 * spaces, leading dots go, and the words are cut to fit with the extension
 * kept.
 */
export function attachmentFileName(name: string): {
  base: string;
  extension: string;
} {
  const plain = name
    .replaceAll(/[/:\\]/g, " ")
    .replace(/^[\s.]+/, "")
    .trimEnd();
  const extension = EXTENSION.exec(plain)?.[0] ?? "";
  const words = plain.slice(0, plain.length - extension.length);
  return {
    base: NOTHING_KEPT.test(words) ? UNNAMED : safeName(words),
    extension,
  };
}

/** An empty folder only this person can open, for `use` to have Mail save into, deleted after it. */
export async function withSavingFolder<T>(
  use: (folder: string) => Promise<T>,
): Promise<T> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "mail-attachments-"));
  try {
    return await use(folder);
  } finally {
    await fs.rm(folder, { force: true, recursive: true });
  }
}

/**
 * Copies what Mail saved at `file` into `to` under the attachment's name, a
 * number added where that is taken, and answers with the copy's path. The
 * saved file is renamed to end as the attachment does.
 */
export async function copyAttachment(
  file: string,
  name: string,
  to: string,
): Promise<string> {
  const { base, extension } = attachmentFileName(name);
  const saved = `${file}${extension}`;
  await fs.rename(file, saved);
  const copy = await copyNamed(saved, base, to);
  await keepQuarantine(saved, copy);
  return copy;
}
