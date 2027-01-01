// What setting up a checkout downloads and compiles, kept in the user's cache
// directory so the next checkout on the same Mac copies it instead: agents
// working in worktrees make new checkouts daily. install-electron.ts keeps
// Electron's own the same way.
//
// Only on macOS, and not in CI, whose caches are its own
// (.github/actions/setup-binary-caches). Anywhere else nothing is kept, and
// every caller does the work itself.

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

// A copy no checkout has taken for this long goes.
const COPY_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function copyPath(name: string) {
  return process.platform === "darwin" && !process.env.CI
    ? path.join(homedir(), "Library/Caches/instrument-build", name)
    : undefined;
}

/** The copy kept under this name, where there is one. */
export function sharedCopy(name: string) {
  const copy = copyPath(name);
  if (!copy || !existsSync(copy)) {
    return undefined;
  }
  try {
    utimesSync(copy, new Date(), new Date());
  } catch {
    // Another checkout dropped it, or the cache is read-only: the caller's own
    // read says which.
  }
  return copy;
}

/**
 * Keeps what `write` puts at the path it is given under this name. It is
 * written aside and moved into place, so no checkout takes a half-written
 * copy. Not being able to keep one never fails the caller.
 */
export function keepSharedCopy(name: string, write: (to: string) => void) {
  const copy = copyPath(name);
  if (!copy) {
    return;
  }
  const writing = `${copy}.${process.pid}`;
  try {
    mkdirSync(path.dirname(copy), { recursive: true });
    write(writing);
    renameSync(writing, copy);
    dropOldCopies(path.dirname(copy));
  } catch (error) {
    rmSync(writing, { force: true, recursive: true });
    if (!existsSync(copy)) {
      console.warn(
        `Could not keep ${name} for other checkouts: ${String(error)}`,
      );
    }
  }
}

function dropOldCopies(dir: string) {
  for (const name of readdirSync(dir)) {
    const copy = path.join(dir, name);
    const age =
      Date.now() -
      (statSync(copy, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
    if (age > COPY_MAX_AGE_MS) {
      rmSync(copy, { force: true, recursive: true });
    }
  }
}

/**
 * The file at `url`, whose hash has to be the one pinned: the shared copy when
 * its bytes still match, or a download, which leaves one.
 */
export async function fetchPinned(
  url: string,
  hash: string,
  algorithm: "sha256" | "sha3-256" = "sha256",
): Promise<Buffer> {
  const hashOf = (bytes: Buffer) =>
    createHash(algorithm).update(bytes).digest("hex");
  const asset = path.posix.basename(url);
  const name = `downloads/${hash}`;
  const copy = sharedCopy(name);
  if (copy) {
    try {
      const bytes = readFileSync(copy);
      if (hashOf(bytes) === hash) {
        console.log(`Using this Mac's copy of ${asset}`);
        return bytes;
      }
    } catch {
      // Unreadable is as good as missing.
    }
  }
  console.log(`Downloading ${asset}...`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download ${url}: ${response.status} ${response.statusText}`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = hashOf(bytes);
  if (actual !== hash) {
    throw new Error(
      `Checksum mismatch for ${asset}: expected ${hash}, got ${actual}`,
    );
  }
  keepSharedCopy(name, (to) => {
    writeFileSync(to, bytes);
  });
  return bytes;
}
