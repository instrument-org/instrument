import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";

import { type Random } from "../../records/seeded-random";

/**
 * `fs.promises` for programs run inside a test, where a seed decides what the
 * operating system would: which waiting operation runs next, and at which one
 * a process dies. Each operation is the real one, made synchronously on real
 * files, so nothing happens between two of them and the same seed replays the
 * same round on any computer, however busy.
 */

/** A program of a simulated computer, as far as its file operations go. */
export interface SimulatedProcess {
  alive: boolean;
  /** How many more changes to files it makes before it dies at the next; none when it is not to die. */
  changesLeft?: number;
  /** Whether its build holds the chats some computer purged (`held-chats.ts`); one that deletes by the Trash does not. */
  knowsPurges?: boolean;
  /** The files it holds open, closed as it dies. */
  openFiles: Set<number>;
  /** Refuses to read a file whose contents the cloud service has not brought down, as the copier's launcher has the system do. */
  refusesRead?: (file: string) => boolean;
}

interface Operation {
  /** Does the first `share` of a write, as a process killed in the middle of one leaves it. */
  cutShort?: (share: number) => void;
  /** Whether it changes a file, so the process can die at it. */
  isChange: boolean;
  process: SimulatedProcess;
  reject: (error: unknown) => void;
  resolve: (value: unknown) => void;
  run: () => unknown;
}

/** Far more operations than a round takes, so one that never settles ends and says so. */
const MOST_OPERATIONS = 20_000;

/** When the files say they were changed, a millisecond apart, so no two versions of one look the same. */
const FILES_START_MS = Date.parse("2026-12-01T00:00:00.000Z");

const running = new AsyncLocalStorage<SimulatedProcess>();

/** Runs `work`, and everything it goes on to do, as the process. */
export function runAs<T>(process: SimulatedProcess, work: () => T): T {
  return running.run(process, work);
}

/** Whether the process running now is of a build that knows of purges. */
export function knowsPurges(): boolean {
  return running.getStore()?.knowsPurges ?? true;
}

/** Ends a process at once: nothing it had waiting happens, and what it had open is closed. */
export function kill(process: SimulatedProcess): void {
  process.alive = false;
  for (const file of process.openFiles) {
    fs.closeSync(file);
  }
  process.openFiles.clear();
}

export class SimulatedFiles {
  #operations = 0;
  readonly #random: Random;
  #waiting: Operation[] = [];

  constructor(random: Random) {
    this.#random = random;
  }

  /** How many operations have run. */
  get operations(): number {
    return this.#operations;
  }

  /**
   * Puts the simulated operations in place of `fs.promises`' own, and answers
   * what puts those back. A function of its that is not simulated throws,
   * since its real one would run whenever the computer got to it.
   */
  install(): () => void {
    // `as`: replaced function by function, by name.
    const target = fs.promises as unknown as Record<string, unknown>;
    const replaced = { ...target };
    const simulated = this.#simulated();
    for (const [name, value] of Object.entries(replaced)) {
      if (typeof value === "function") {
        target[name] =
          simulated[name] ??
          (() => {
            throw new Error(`fs.promises.${name} is not simulated`);
          });
      }
    }
    return () => {
      Object.assign(target, replaced);
    };
  }

  /** Has `run` happen as one operation of the process, at a moment the seed picks: a message arriving. */
  later(process: SimulatedProcess, run: () => void): Promise<void> {
    // `as`: `run` answers nothing.
    return this.#wait({ isChange: false, process, run }) as Promise<void>;
  }

  /** Runs operations until `work` ends; answers false if it never can, since the process it ran in died. */
  async until(work: Promise<unknown>): Promise<boolean> {
    let ended = false;
    const end = () => {
      ended = true;
    };
    work.then(end, end);
    for (;;) {
      await everyCallback();
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by a callback
      if (ended) {
        return true;
      }
      if (!this.#runOne()) {
        return false;
      }
    }
  }

  /** Runs at most `count` operations, leaving the rest waiting. */
  async some(count: number): Promise<void> {
    for (let ran = 0; ran < count; ran++) {
      await everyCallback();
      if (!this.#runOne()) {
        return;
      }
    }
    await everyCallback();
  }

  /** Runs operations until none waits. */
  async untilQuiet(): Promise<void> {
    do {
      await everyCallback();
    } while (this.#runOne());
  }

  /** Runs one waiting operation the seed picks; answers false when none waits. */
  #runOne(): boolean {
    this.#waiting = this.#waiting.filter(({ process }) => process.alive);
    const [operation] = this.#waiting.splice(
      this.#random.int(0, Math.max(0, this.#waiting.length - 1)),
      1,
    );
    if (operation === undefined) {
      return false;
    }
    this.#operations += 1;
    if (this.#operations > MOST_OPERATIONS) {
      throw new Error(
        `The round had not settled after ${MOST_OPERATIONS} file operations`,
      );
    }
    const { process } = operation;
    if (operation.isChange && process.changesLeft !== undefined) {
      process.changesLeft -= 1;
      if (process.changesLeft < 0) {
        this.#dieAt(operation);
        return true;
      }
    }
    try {
      operation.resolve(runAs(process, operation.run));
    } catch (error) {
      operation.reject(error);
    }
    return true;
  }

  /** The process ends before the change, after it, or in the middle of a write. */
  #dieAt({ cutShort, process, run }: Operation): void {
    const moment = this.#random.pick(["before", "during", "after"]);
    const share = this.#random.int(0, 100) / 100;
    try {
      if (moment === "after") {
        run();
      } else if (moment === "during") {
        cutShort?.(share);
      }
    } catch {
      // The change failed, and the process ended all the same.
    }
    kill(process);
  }

  #wait(
    operation: Omit<Operation, "process" | "reject" | "resolve"> & {
      process?: SimulatedProcess;
    },
  ): Promise<unknown> {
    const process = operation.process ?? running.getStore();
    if (process === undefined) {
      throw new Error("A file operation was made outside every process");
    }
    // Never settled for a process that has ended.
    return new Promise((resolve, reject) => {
      if (process.alive) {
        this.#waiting.push({ ...operation, process, reject, resolve });
      }
    });
  }

  #read(run: () => unknown): Promise<unknown> {
    return this.#wait({ isChange: false, run });
  }

  #change(run: () => unknown): Promise<unknown> {
    return this.#wait({ isChange: true, run });
  }

  /** A write of `contents`, `put` putting some of it in the file. */
  #write(
    contents: Uint8Array | string,
    put: (bytes: Uint8Array) => unknown,
  ): Promise<unknown> {
    const bytes = Buffer.from(contents);
    return this.#wait({
      cutShort: (share) => {
        put(bytes.subarray(0, Math.floor(bytes.length * share)));
      },
      isChange: true,
      run: () => put(bytes),
    });
  }

  /** Says a file was changed at this operation. */
  #stamp(file: number | string): void {
    const at = (FILES_START_MS + this.#operations) / 1000;
    if (typeof file === "number") {
      fs.futimesSync(file, at, at);
    } else {
      fs.utimesSync(file, at, at);
    }
  }

  #simulated(): Record<string, (...args: never[]) => unknown> {
    const writeTo =
      (put: typeof fs.appendFileSync | typeof fs.writeFileSync) =>
      (file: string, contents: Uint8Array | string) =>
        this.#write(contents, (bytes) => {
          put(file, bytes);
          this.#stamp(file);
        });
    return {
      access: (file: string) => this.#read(() => fs.accessSync(file)),
      appendFile: writeTo(fs.appendFileSync),
      chmod: (file: string, mode: number) =>
        this.#change(() => fs.chmodSync(file, mode)),
      copyFile: (from: string, to: string, mode?: number) =>
        this.#change(() => {
          refuseRead(from);
          fs.copyFileSync(from, to, mode);
          this.#stamp(to);
        }),
      link: (from: string, to: string) =>
        this.#change(() => fs.linkSync(from, to)),
      lstat: (file: string) => this.#read(() => fs.lstatSync(file)),
      mkdir: (dir: string, options?: fs.MakeDirectoryOptions) =>
        this.#change(() => fs.mkdirSync(dir, options)),
      open: (file: string, flags = "r") => this.#open(file, flags),
      opendir: (dir: string, options?: { recursive?: boolean }) =>
        this.#read(() => listed(dir, { ...options, withFileTypes: true })),
      readFile: (file: string, encoding?: BufferEncoding) =>
        this.#read(() => {
          refuseRead(file);
          return fs.readFileSync(file, { encoding });
        }),
      readdir: (
        dir: string,
        options?: { recursive?: boolean; withFileTypes?: boolean },
      ) => this.#read(() => listed(dir, options)),
      readlink: (file: string) => this.#read(() => fs.readlinkSync(file)),
      realpath: (file: string) => this.#read(() => fs.realpathSync(file)),
      rename: (from: string, to: string) =>
        this.#change(() => fs.renameSync(from, to)),
      rm: (file: string, options?: fs.RmOptions) =>
        // oxlint-disable-next-line studio/no-junction-following-fs -- a round makes no links, and this is the call the code under test made
        this.#change(() => fs.rmSync(file, options)),
      rmdir: (dir: string) => this.#change(() => fs.rmdirSync(dir)),
      stat: (file: string) => this.#read(() => fs.statSync(file)),
      symlink: (target: string, file: string) =>
        this.#change(() => fs.symlinkSync(target, file)),
      truncate: (file: string, length: number) =>
        this.#change(() => {
          fs.truncateSync(file, length);
          this.#stamp(file);
        }),
      unlink: (file: string) => this.#change(() => fs.unlinkSync(file)),
      utimes: (file: string, accessed: Date, modified: Date) =>
        this.#change(() => fs.utimesSync(file, accessed, modified)),
      writeFile: writeTo(fs.writeFileSync),
    };
  }

  /** The part of a file handle the records and the copier use. */
  async #open(file: string, flags: string) {
    const process = running.getStore();
    // `as`: what `openSync` answers.
    const opened = (await this.#wait({
      isChange: flags !== "r",
      run: () => {
        refuseRead(file);
        const at = fs.openSync(file, flags);
        process?.openFiles.add(at);
        return at;
      },
    })) as number;
    const write = (contents: Uint8Array | string) =>
      this.#write(contents, (bytes) => {
        const bytesWritten = fs.writeSync(opened, bytes);
        this.#stamp(opened);
        return { bytesWritten };
      });
    return {
      close: () => {
        if (process?.openFiles.delete(opened)) {
          fs.closeSync(opened);
        }
        return Promise.resolve();
      },
      datasync: () => this.#read(() => undefined),
      read: (bytes: Uint8Array, offset: number, length: number, at: number) =>
        this.#read(() => ({
          buffer: bytes,
          bytesRead: fs.readSync(opened, bytes, offset, length, at),
        })),
      readFile: () => this.#read(() => fs.readFileSync(opened)),
      stat: () => this.#read(() => fs.fstatSync(opened)),
      sync: () => this.#read(() => undefined),
      truncate: (length: number) =>
        this.#change(() => {
          fs.ftruncateSync(opened, length);
          this.#stamp(opened);
        }),
      write,
      writeFile: write,
    };
  }
}

/** Fails as the system does for a file kept by name only, where the process has it refuse. */
function refuseRead(file: string): void {
  if (running.getStore()?.refusesRead?.(file)) {
    throw Object.assign(new Error("Resource deadlock avoided"), {
      code: "EDEADLK",
      path: file,
    });
  }
}

/** A folder's listing in one order, whatever order the disk keeps it in. */
function listed(
  dir: string,
  {
    recursive = false,
    withFileTypes = false,
  }: { recursive?: boolean; withFileTypes?: boolean } = {},
): fs.Dirent[] | string[] {
  if (!withFileTypes) {
    return fs.readdirSync(dir, { encoding: "utf8", recursive }).toSorted();
  }
  const pathOf = (entry: fs.Dirent) =>
    path.join(entry.parentPath, entry.name).replaceAll(path.sep, "/");
  return fs
    .readdirSync(dir, { recursive, withFileTypes: true })
    .toSorted((one, other) => (pathOf(one) < pathOf(other) ? -1 : 1));
}

/** Resolves once every callback and message ready to run has, so what waits is the round's whole choice. */
function everyCallback(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}
