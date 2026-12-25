// A Vitest global setup that gives a run a temp folder of its own and deletes
// it when the run ends, so what tests leave in `os.tmpdir()` goes with it. It
// is in each package's vitest.config.ts, so it applies however a run starts.
//
// Test workers, and the programs tests start, find the folder through the
// variables the system's temp folder is read from. A program that asks macOS
// itself (`getconf DARWIN_USER_TEMP_DIR`, Swift's `temporaryDirectory`) still
// gets the shared one.
//
// The folders are named by process id, so a run that was killed before it could
// delete its own is cleaned up after by the next run. The names are short since
// macOS allows a Unix socket's path 103 bytes, and its temp folder takes 57.
//
// TEST_KEEP_TEMP=1 leaves the run in the shared temp folder, where what its
// tests leave can be read.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Set once this run has a folder, for its other projects and any run inside it. */
const FOLDER = "TEST_TEMP_FOLDER";
const VARIABLES = ["TMPDIR", "TEMP", "TMP"];

export default function useTestTempFolder() {
  if (process.env[FOLDER] || process.env.TEST_KEEP_TEMP) {
    return;
  }
  const parent = path.join(os.tmpdir(), "vitest");
  const folder = path.join(parent, String(process.pid));
  fs.mkdirSync(parent, { recursive: true });
  for (const name of fs.readdirSync(parent)) {
    if (name === String(process.pid) || !isRunning(Number(name))) {
      remove(path.join(parent, name));
    }
  }
  fs.mkdirSync(folder, { recursive: true });

  const saved = VARIABLES.map((name) => [name, process.env[name]] as const);
  process.env[FOLDER] = folder;
  for (const name of VARIABLES) {
    process.env[name] = folder;
  }
  return () => {
    Reflect.deleteProperty(process.env, FOLDER);
    for (const [name, value] of saved) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, name);
      } else {
        process.env[name] = value;
      }
    }
    remove(folder);
  };
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: running, as another user.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Leftovers never fail a run: what can't be deleted waits for the next one. */
function remove(folder: string) {
  try {
    fs.rmSync(folder, { force: true, maxRetries: 3, recursive: true });
  } catch {
    // A program a test started may still be writing here.
  }
}
