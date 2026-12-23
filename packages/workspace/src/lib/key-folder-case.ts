import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { KEY_FOLDER_NAMES } from "../constants";

/**
 * Renames a folder at the workspace's top level that is one of the six a
 * person opens (`KEY_FOLDER_NAMES`) under another case, `skills/` for
 * `Skills/`, to the name the app gives it.
 *
 * Only where the file system reads both names as one folder, as macOS and
 * Windows do by default: there the app already reads and writes the folder
 * under the other case, and every step that looks for `Skills/` finds it
 * there and keeps its name, so nothing else ever corrects it. Where the two
 * names are two folders, the other one is the person's and is left alone.
 *
 * In two renames, through a free name beside it (`.Skills.<uuid>`), since a
 * rename that changes only the case is not one on every file system. A
 * launch cut off between the two leaves the folder under that hidden name,
 * which the next one gives its name, unless a folder of that name, in any
 * case, is there by then: then both are left as they are and reported.
 * Synchronous; a failure leaves the folder as it is and is reported, and the
 * next launch tries again.
 */
export function settleKeyFolderCase(rootDir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(rootDir);
  } catch {
    return [];
  }
  const done: string[] = [];
  for (const entry of names.toSorted()) {
    const name = KEY_FOLDER_NAMES.find((each) => halfwayName(each).test(entry));
    if (name === undefined || !isFolder(path.join(rootDir, entry))) {
      continue;
    }
    const to = path.join(rootDir, name);
    const taken = names.find(
      (each) => each.toLowerCase() === name.toLowerCase(),
    );
    if (taken !== undefined || fs.existsSync(to)) {
      done.push(
        `left ${entry}/ as it is, since ${taken ?? name}/ is already there`,
      );
      continue;
    }
    try {
      fs.renameSync(path.join(rootDir, entry), to);
      names.push(name);
      done.push(`renamed ${entry}/ to ${name}/`);
    } catch (error) {
      done.push(`could not rename ${entry}/ to ${name}/ (${String(error)})`);
    }
  }
  for (const name of KEY_FOLDER_NAMES) {
    if (names.includes(name)) {
      continue;
    }
    const other = names.find(
      (entry) => entry.toLowerCase() === name.toLowerCase(),
    );
    if (other === undefined) {
      continue;
    }
    const from = path.join(rootDir, other);
    const to = path.join(rootDir, name);
    if (!isSameFolder(from, to)) {
      continue;
    }
    const through = path.join(rootDir, `.${name}.${randomUUID()}`);
    try {
      fs.renameSync(from, through);
      fs.renameSync(through, to);
      done.push(`renamed ${other}/ to ${name}/`);
    } catch (error) {
      done.push(`could not rename ${other}/ to ${name}/ (${String(error)})`);
    }
  }
  return done;
}

/** The free name the two renames go through for `name`: `.Skills.<uuid>`. */
function halfwayName(name: string): RegExp {
  return new RegExp(
    `^\\.${name}\\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
  );
}

function isFolder(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Whether two paths reach one folder. The ids are read whole, since a number rounds an NTFS one. */
function isSameFolder(a: string, b: string) {
  try {
    const first = fs.statSync(a, { bigint: true });
    const second = fs.statSync(b, { bigint: true });
    return (
      first.isDirectory() &&
      first.ino === second.ino &&
      first.dev === second.dev
    );
  } catch {
    return false;
  }
}
