import { SEVEN_ZIP_PATH } from "@instrument-org/workspace/electron";
import { execFile, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { renameExclusive } from "./exclusive-rename";
import { readZipDirectory, topOfMembers } from "./zip-directory";

const run = promisify(execFile);

/**
 * 7-Zip's arguments for extracting `archive` into `into`, set so it never
 * stops to ask: a member locked by a password fails at once, where without
 * `-p` 7-Zip waits for one on a terminal it does not have, and a name taken
 * in the folder (members differing only by case or Unicode normalization on
 * a disk that folds them together) is counted on (`A_1.txt`) rather than
 * replaced or asked about. A Mac's `__MACOSX` resource forks and its
 * `.DS_Store` files stay out, as Archive Utility leaves them. On Windows the
 * zip's Mark of the Web passes to what it holds. Progress comes as a
 * percentage on stdout.
 */
function sevenZipArgs(
  archive: string,
  into: string,
  platform: NodeJS.Platform = process.platform,
) {
  return [
    "x",
    "-p",
    "-aou",
    "-y",
    "-bsp1",
    "-x!__MACOSX",
    "-xr!.DS_Store",
    ...(platform === "win32" ? ["-snz"] : []),
    `-o${into}`,
    "--",
    archive,
  ];
}

/** Why an extraction stopped short, as `code` on the error it throws. */
type ExtractionFailure = "CANCELED" | "ENCRYPTED" | "FAILED";

function failure(code: ExtractionFailure, message: string) {
  return Object.assign(new Error(message), { code });
}

/** The archive's name without `.zip`, which a folder of its several items takes. */
function archiveStem(archive: string) {
  return path.basename(archive).replace(/\.zip$/i, "");
}

/** The name counted the way Archive Utility counts a taken one: `name 2`, `name 3.txt`. */
function countedName(name: string, n: number, isFile: boolean) {
  if (n === 1) {
    return name;
  }
  const extension = isFile ? path.extname(name) : "";
  return `${name.slice(0, name.length - extension.length)} ${n}${extension}`;
}

async function isFree(at: string) {
  return fs.lstat(at).then(
    () => false,
    () => true,
  );
}

/** The first free path for `name` in `dir`, counted as Archive Utility counts. */
async function freeName(dir: string, name: string, isFile: boolean) {
  for (let n = 1; n < 1000; n += 1) {
    const candidate = path.join(dir, countedName(name, n, isFile));
    if (await isFree(candidate)) {
      return candidate;
    }
  }
  throw failure("FAILED", `No free name for ${name}`);
}

/**
 * Where an archive is expected to unpack, before it has: its one item, or a
 * folder named after it, at the first free name beside it.
 */
async function expectedDestination(archive: string, names: string[]) {
  const top = topOfMembers(names);
  const isFolder = top ? top.folder : true;
  const destination = await freeName(
    path.dirname(archive),
    top ? top.name : archiveStem(archive),
    !isFolder,
  );
  return { destination, isFolder };
}

/** The last thing 7-Zip said about why it stopped, its `ERROR:` lines first. */
function complaint(said: string[], code: null | number) {
  return (
    said.findLast((line) => line.startsWith("ERROR:")) ??
    said.at(-1) ??
    `7-Zip stopped (${String(code)})`
  );
}

/** Runs 7-Zip, telling the percentage it has got to as it moves on. */
function runSevenZip(
  archive: string,
  into: string,
  {
    onPercent,
    signal,
  }: { onPercent: (percent: number) => void; signal: AbortSignal },
) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(failure("CANCELED", "Extraction canceled"));
      return;
    }
    const child = spawn(SEVEN_ZIP_PATH, sevenZipArgs(archive, into), {
      // A Linux with no locale set would have it read and write names in
      // ASCII; it changes nothing on a Mac, whose 7-Zip always uses UTF-8.
      env:
        process.platform === "win32"
          ? process.env
          : { ...process.env, LC_ALL: "C.UTF-8" },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const said: string[] = [];
    // 7-Zip says 0% as it starts, which is told too. Its first figure is
    // how far it read the archive's directory, which it follows with 0%
    // for the extracting itself, so each figure is told as it comes.
    let percent = -1;
    const read = (stream: NodeJS.ReadableStream) => {
      let partial = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        // The percentage is redrawn in place with backspaces.
        const lines = (partial + chunk).split(/[\r\n\b]+/);
        partial = lines.pop() ?? "";
        for (const line of lines) {
          const at = /^\s*(\d{1,3})%/.exec(line)?.[1];
          if (at !== undefined) {
            if (Number(at) !== percent) {
              percent = Number(at);
              onPercent(percent);
            }
          } else if (line.trim()) {
            said.push(line.trim());
          }
        }
      });
    };
    read(child.stdout);
    read(child.stderr);
    const cancel = () => {
      child.kill();
    };
    signal.addEventListener("abort", cancel, { once: true });
    child.on("error", (error) => {
      signal.removeEventListener("abort", cancel);
      reject(failure("FAILED", error.message));
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", cancel);
      if (signal.aborted) {
        reject(failure("CANCELED", "Extraction canceled"));
      } else if (code === 0 || code === 1) {
        // 1 is 7-Zip's warning, with every member written.
        resolve();
      } else if (said.some((line) => /\bWrong password\b/i.test(line))) {
        reject(failure("ENCRYPTED", "The archive is password-protected"));
      } else {
        reject(failure("FAILED", complaint(said, code)));
      }
    });
  });
}

/** The quarantine attribute a Mac's browser put on a download, or null for none. */
async function quarantineOf(archive: string) {
  try {
    const { stdout } = await run(
      "/usr/bin/xattr",
      ["-p", "com.apple.quarantine", archive],
      { timeout: 2000 },
    );
    return stdout.trim() || null;
  } catch {
    // A nonzero exit is no such attribute.
    return null;
  }
}

/**
 * Sets or clears the Hidden attribute of a folder on Windows, which keeps
 * the temporary folder out of File Explorer the way its leading dot keeps
 * it out of Files and the Finder. Best effort: a folder left showing is no
 * failure.
 */
async function setHidden(folder: string, hidden: boolean) {
  const attrib = path.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "System32",
    "attrib.exe",
  );
  await run(attrib, [hidden ? "+h" : "-h", folder], {
    timeout: 5000,
    windowsHide: true,
  }).catch(() => undefined);
}

/**
 * Unpacks a zip beside itself, the way Archive Utility does: its one item
 * comes out as itself, several come out in a folder named after the archive,
 * and a name that is taken is counted on (`name 2`). 7-Zip writes into a
 * hidden folder beside the archive, on the same disk, and the result is
 * renamed into place when it is whole, so nothing half-written is ever
 * listed. The result is named for what 7-Zip wrote, which on Windows may
 * differ from the archive's own spelling of a name the disk can't hold. A
 * Mac's quarantine on the zip goes onto everything in it, as Archive Utility
 * puts it there. Canceling, or failing, deletes the folder. Resolves to the
 * path of what was made.
 */
export async function extractArchive({
  archive,
  onPercent,
  signal,
}: {
  archive: string;
  onPercent?: (percent: number) => void;
  signal: AbortSignal;
}): Promise<string> {
  const dir = path.dirname(archive);
  const temporary = await fs.mkdtemp(
    path.join(dir, `.${archiveStem(archive)}.extracting-`),
  );
  const isWindows = process.platform === "win32";
  try {
    if (isWindows) {
      await setHidden(temporary, true);
    }
    await runSevenZip(archive, temporary, {
      onPercent: (percent) => {
        onPercent?.(percent);
      },
      signal,
    });
    if (process.platform === "darwin") {
      const quarantine = await quarantineOf(archive);
      if (quarantine) {
        // xattr goes on past an item it can't mark (one the archive made
        // read-only) and exits 1, which leaves the extraction standing.
        await run("/usr/bin/xattr", [
          "-w",
          "-r",
          "-s",
          "com.apple.quarantine",
          quarantine,
          temporary,
        ]).catch(() => undefined);
      }
    }
    const made = await fs.readdir(temporary);
    const [only] = made;
    const from =
      made.length === 1 && only ? path.join(temporary, only) : temporary;
    const name =
      from === temporary ? archiveStem(archive) : path.basename(from);
    const isFile = from !== temporary && (await fs.lstat(from)).isFile();
    if (from === temporary) {
      // Made private and hidden, as the temporary folder is; the folder of
      // what the archive held is as open as any other the person makes.
      await fs.chmod(temporary, 0o777 & ~process.umask());
      if (isWindows) {
        await setHidden(temporary, false);
      }
    }
    if (signal.aborted) {
      throw failure("CANCELED", "Extraction canceled");
    }
    // Counted again at the rename, which refuses a name taken meanwhile.
    for (let n = 1; n < 1000; n += 1) {
      const to = path.join(dir, countedName(name, n, isFile));
      try {
        await renameExclusive(from, to);
        return to;
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
          )
        ) {
          throw error;
        }
      }
    }
    throw failure("FAILED", `No free name for ${name}`);
  } finally {
    // Windows Defender can hold a file it is scanning for a moment after
    // 7-Zip is stopped, which fails a delete with EBUSY or EPERM.
    await fs.rm(temporary, {
      force: true,
      maxRetries: 10,
      recursive: true,
      retryDelay: 100,
    });
  }
}

/** One archive being extracted, as every window is told of it. */
type Extraction = {
  archive: string;
  /** Where it is expected to land, which its row stands at while it runs. */
  destination: string;
  isFolder: boolean;
  /** When it started, in ms since the epoch. */
  startedAt: number;
  /** How far 7-Zip has got, 0 to 100. */
  percent: number;
};

type Job = Extraction & {
  controller: AbortController;
  done: Promise<string>;
};

const jobs = new Map<string, Job>();
/** Extractions asked for whose zip is still being read, so a second ask joins the first. */
const starting = new Map<
  string,
  Promise<{ done: Promise<string>; destination: string; isFolder: boolean }>
>();
const changes = new EventEmitter();

/** Every extraction running now. */
export function runningExtractions(): Extraction[] {
  return [...jobs.values()].map(
    ({ archive, destination, isFolder, percent, startedAt }) => ({
      archive,
      destination,
      isFolder,
      percent,
      startedAt,
    }),
  );
}

/** Calls `listener` as extractions start, move on and end, at most every 100 ms for progress. */
export function onExtractionsChange(listener: () => void) {
  changes.on("change", listener);
  return () => {
    changes.off("change", listener);
  };
}

let tellTimer: NodeJS.Timeout | undefined;
function tell({ now = false } = {}) {
  if (now) {
    clearTimeout(tellTimer);
    tellTimer = undefined;
    changes.emit("change");
    return;
  }
  tellTimer ??= setTimeout(() => {
    tellTimer = undefined;
    changes.emit("change");
  }, 100);
}

/**
 * Starts extracting an archive, or joins the extraction of it already
 * running, and resolves to what it made. Refuses an encrypted archive, since
 * extracting one would need a password the app does not ask for.
 */
export function startExtraction(
  archive: string,
): Promise<{ done: Promise<string>; destination: string; isFolder: boolean }> {
  const running = jobs.get(archive) ?? starting.get(archive);
  if (running) {
    return Promise.resolve(running);
  }
  const started = beginExtraction(archive).finally(() => {
    starting.delete(archive);
  });
  starting.set(archive, started);
  return started;
}

async function beginExtraction(archive: string) {
  const { encrypted, names } = await readZipDirectory(archive).catch(
    (error: unknown) => {
      throw failure(
        "FAILED",
        error instanceof Error ? error.message : "Not a zip archive",
      );
    },
  );
  if (encrypted) {
    throw failure("ENCRYPTED", "The archive is password-protected");
  }
  const { destination, isFolder } = await expectedDestination(archive, names);
  const controller = new AbortController();
  const job: Job = {
    archive,
    controller,
    destination,
    done: Promise.resolve(""),
    isFolder,
    percent: 0,
    startedAt: Date.now(),
  };
  job.done = extractArchive({
    archive,
    // The ring only moves forward: 7-Zip's first figure is its reading of
    // the archive's directory, and the extracting starts again from 0%.
    onPercent: (percent) => {
      if (percent > job.percent) {
        job.percent = percent;
        tell();
      }
    },
    signal: controller.signal,
  }).finally(() => {
    jobs.delete(archive);
    tell({ now: true });
  });
  jobs.set(archive, job);
  tell({ now: true });
  return job;
}

/** Stops extracting an archive; its unfinished folder is deleted. */
export function cancelExtraction(archive: string) {
  jobs.get(archive)?.controller.abort();
}
