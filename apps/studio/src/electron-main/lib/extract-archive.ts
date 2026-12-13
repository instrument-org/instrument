import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { renameExclusive } from "./exclusive-rename";
import { readZipDirectory, topOfMembers } from "./zip-directory";

/**
 * The extractor the computer ships, run with no window: how to call it and
 * which of its output lines says a file was written.
 */
export type Extractor = {
  args: (archive: string, into: string) => string[];
  command: string;
  /** Whether one line of its output says a file was written. */
  wroteFile: (line: string) => boolean;
  /** Whether it folds a Mac's `__MACOSX` resource forks back in, as Archive Utility does, rather than unpacking them as a folder. */
  foldsResourceForks: boolean;
};

/** ditto, the engine under Archive Utility. */
const DITTO: Extractor = {
  args: (archive, into) => ["-x", "-k", "-V", archive, into],
  command: "/usr/bin/ditto",
  foldsResourceForks: true,
  wroteFile: (line) => line.startsWith("copying file "),
};

/** A Linux's bsdtar, which reads zips. */
function bsdtar(command: string): Extractor {
  return {
    args: (archive, into) => ["-x", "-v", "-f", archive, "-C", into],
    command,
    foldsResourceForks: false,
    wroteFile: (line) => /^x .*[^/\\]$/.test(line),
  };
}

function unzip(command: string): Extractor {
  return {
    args: (archive, into) => ["-o", archive, "-d", into],
    command,
    foldsResourceForks: false,
    wroteFile: (line) => /^\s*(?:inflating|extracting):/.test(line),
  };
}

async function isProgram(at: string) {
  return fs.access(at, constants.X_OK).then(
    () => true,
    () => false,
  );
}

async function onPath(name: string, searchPath = process.env.PATH ?? "") {
  for (const dir of searchPath.split(path.delimiter)) {
    if (dir && (await isProgram(path.join(dir, name)))) {
      return path.join(dir, name);
    }
  }
  return null;
}

/**
 * The extractor this computer has. Null on Windows, whose `tar.exe` cannot
 * write a name outside the system code page and reads a zip's unflagged
 * UTF-8 names in it, and on a Linux with neither bsdtar nor unzip.
 */
export async function findExtractor(
  platform: NodeJS.Platform = process.platform,
): Promise<Extractor | null> {
  if (platform === "darwin") {
    return DITTO;
  }
  if (platform === "win32") {
    return null;
  }
  const bsdtarAt = await onPath("bsdtar");
  if (bsdtarAt) {
    return bsdtar(bsdtarAt);
  }
  const unzipAt = await onPath("unzip");
  return unzipAt ? unzip(unzipAt) : null;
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

/** Runs the extractor, counting the files it says it wrote. */
function runExtractor(
  extractor: Extractor,
  archive: string,
  into: string,
  { onFile, signal }: { onFile: () => void; signal: AbortSignal },
) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(failure("CANCELED", "Extraction canceled"));
      return;
    }
    const child = spawn(extractor.command, extractor.args(archive, into), {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const said: string[] = [];
    const read = (stream: NodeJS.ReadableStream) => {
      let partial = "";
      stream.setEncoding("utf8");
      stream.on("data", (chunk: string) => {
        const lines = (partial + chunk).split(/\r?\n/);
        partial = lines.pop() ?? "";
        for (const line of lines) {
          if (extractor.wroteFile(line)) {
            onFile();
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
      } else if (code === 0) {
        resolve();
      } else {
        reject(
          failure(
            "FAILED",
            said.at(-1) ?? `The extractor stopped (${String(code)})`,
          ),
        );
      }
    });
  });
}

/**
 * Unpacks a zip beside itself, the way Archive Utility does: its one item
 * comes out as itself, several come out in a folder named after the archive,
 * and a name that is taken is counted on (`name 2`). The extractor writes
 * into a hidden folder beside the archive, on the same disk, and the result
 * is renamed into place when it is whole, so nothing half-written is ever
 * listed. Canceling, or failing, deletes that folder. Resolves to the path of
 * what was made.
 */
export async function extractArchive({
  archive,
  extractor,
  onProgress,
  signal,
}: {
  archive: string;
  extractor: Extractor;
  onProgress?: (written: number) => void;
  signal: AbortSignal;
}): Promise<string> {
  const dir = path.dirname(archive);
  const temporary = await fs.mkdtemp(
    path.join(dir, `.${archiveStem(archive)}.extracting-`),
  );
  try {
    let written = 0;
    await runExtractor(extractor, archive, temporary, {
      onFile: () => {
        written += 1;
        onProgress?.(written);
      },
      signal,
    });
    if (!extractor.foldsResourceForks) {
      await fs.rm(path.join(temporary, "__MACOSX"), {
        force: true,
        recursive: true,
      });
    }
    const made = await fs.readdir(temporary);
    const [only] = made;
    const from =
      made.length === 1 && only ? path.join(temporary, only) : temporary;
    const name =
      from === temporary ? archiveStem(archive) : path.basename(from);
    const isFile = from !== temporary && (await fs.lstat(from)).isFile();
    if (from === temporary) {
      // Made private, as every temporary folder is; the folder of what the
      // archive held is as open as any other the person makes.
      await fs.chmod(temporary, 0o777 & ~process.umask());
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
    await fs.rm(temporary, { force: true, recursive: true });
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
  /** Files written so far, of `total`. */
  written: number;
  total: number;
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
    ({ archive, destination, isFolder, startedAt, total, written }) => ({
      archive,
      destination,
      isFolder,
      startedAt,
      total,
      written,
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
 * running, and resolves to what it made. Refuses an encrypted archive, which
 * the system extractors cannot ask a password for.
 */
export function startExtraction(
  archive: string,
  extractor: Extractor,
): Promise<{ done: Promise<string>; destination: string; isFolder: boolean }> {
  const running = jobs.get(archive) ?? starting.get(archive);
  if (running) {
    return Promise.resolve(running);
  }
  const started = beginExtraction(archive, extractor).finally(() => {
    starting.delete(archive);
  });
  starting.set(archive, started);
  return started;
}

async function beginExtraction(archive: string, extractor: Extractor) {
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
    startedAt: Date.now(),
    // The extractor counts the `__MACOSX` copies it writes, so they count here too.
    total: names.filter((name) => !name.endsWith("/")).length,
    written: 0,
  };
  job.done = extractArchive({
    archive,
    extractor,
    onProgress: (written) => {
      job.written = written;
      tell();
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
