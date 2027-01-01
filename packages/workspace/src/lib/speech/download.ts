import type { SpeechVoiceId } from "@instrument-org/shared/speech";
import ms from "ms";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { downloadPinned, mirrorUrl } from "../pinned-download";
import { runtimeLayout } from "../runtime-dir";
import { speechModelDir } from "./files";
import { type SpeechFile, speechFiles } from "./release";

/** Room left on the disk past the download, so it never fills the last of it. */
const ROOM_TO_SPARE_BYTES = 200_000_000;
/** How long a host may send nothing before it is given up on. */
const STALL_MS = ms("30 seconds");
/** How many voices come at once, each 250 KB. */
const LANES = 4;
/** How often what has arrived is looked at, and a lock another process holds. */
const LOOK_EVERY_MS = 250;
/** How often a process downloading says it still is, and how many looks without that it is taken to have stopped after: 15 seconds. */
const BEAT_MS = ms("2 seconds");
const SILENT_LOOKS = 60;
const LOCK_FILE = "download.lock";

/** Instrument's mirror, then the file's maker. */
export function speechFileUrls({
  mirror,
  url,
}: Pick<SpeechFile, "mirror" | "url">): string[] {
  return [mirrorUrl(mirror.tool, mirror.version, mirror.file), url];
}

/** How much has arrived of what was asked for and not here, in bytes. */
export type SpeechDownloadProgress = { received: number; total: number };

/** Why the model and voices could not be had. `needsMb` is how much more room they take, where that is why. */
export class SpeechDownloadError extends Error {
  override name = "SpeechDownloadError";
  readonly needsMb: number | undefined;

  constructor(message: string, needsMb?: number) {
    super(message);
    this.needsMb = needsMb;
  }
}

type PinnedSpeechFile = Pick<
  SpeechFile,
  "bytes" | "path" | "sha256" | "voice"
> & { urls: readonly string[] };

type Options = {
  /** The folder the files go in, beside other versions of them. */
  dir: string;
  files?: readonly PinnedSpeechFile[];
  freeBytes?: (dir: string) => Promise<number>;
  lookEveryMs?: number;
  stallMs?: number;
};

/**
 * The speech model and voices on this computer. They are downloaded as one,
 * the model and the voices asked for ahead of the rest, and one process at a
 * time does it: another that wants them waits for the same files. Each is
 * kept beside its place as `<name>.part` while it arrives, across a quit
 * too, and takes its name once its SHA-256 is right, so a file under its own
 * name arrived whole. `get` takes it again the first time this process uses
 * a file, for one damaged since.
 */
export class SpeechDownload {
  readonly #options: Required<Options>;
  /** What goes ahead of the rest, by path. */
  readonly #wanted = new Set<string>();
  #running: Promise<void> | undefined;
  /** The look each file had for damage, by path: one in a process's life. */
  readonly #checks = new Map<string, Promise<void>>();

  constructor(options: Options) {
    this.#options = {
      files: speechFiles().map((file) => ({
        ...file,
        urls: speechFileUrls(file),
      })),
      freeBytes: freeBytesAt,
      lookEveryMs: LOOK_EVERY_MS,
      stallMs: STALL_MS,
      ...options,
    };
  }

  /**
   * Resolves once the model and `voices` are here, downloading them if they
   * aren't. Leaving with `signal` leaves the download going, since the app
   * gets these files whether or not anyone waits for them.
   */
  async get(
    voices: readonly SpeechVoiceId[],
    {
      onProgress = () => undefined,
      signal,
    }: {
      /** Called now and then while there is something to wait for, and never when there isn't. */
      onProgress?: (progress: SpeechDownloadProgress) => void;
      signal?: AbortSignal | undefined;
    } = {},
  ): Promise<void> {
    const asked = this.#options.files.filter(
      ({ voice }) => voice === undefined || voices.includes(voice),
    );
    await this.#deleteDamaged(asked);
    const needed = await this.#missingOf(asked);
    const total = needed.reduce((sum, { bytes }) => sum + bytes, 0);
    const look = async () => {
      const sizes = await Promise.all(needed.map((file) => this.#here(file)));
      if (sizes.every(({ isWhole }) => isWhole)) {
        return true;
      }
      onProgress({
        received: sizes.reduce((sum, { bytes }) => sum + bytes, 0),
        total,
      });
      return false;
    };
    if (await look()) {
      return;
    }
    signal?.throwIfAborted();
    const isOver = this.#download(needed).then(() => true);
    // Told through the race below while anyone waits, and to no one after.
    isOver.catch(() => undefined);
    for (;;) {
      const wasOver = await Promise.race([
        isOver,
        sleep(this.#options.lookEveryMs, false, { signal }),
      ]);
      if (await look()) {
        return;
      }
      if (wasOver) {
        throw new SpeechDownloadError("the files were removed");
      }
    }
  }

  /** Resolves once every file is here, the model and `voice` first. */
  async getAll(voice: SpeechVoiceId): Promise<void> {
    const missing = await this.#missingOf(this.#options.files);
    if (missing.length > 0) {
      await this.#download(
        missing.filter(
          (file) => file.voice === undefined || file.voice === voice,
        ),
      );
    }
  }

  /**
   * Deletes the files among `files` that were damaged since they arrived.
   * The engine makes noise or silence with most of those and no error.
   */
  async #deleteDamaged(files: readonly PinnedSpeechFile[]): Promise<void> {
    await Promise.all(
      files.map((file) => {
        const check = this.#checks.get(file.path) ?? this.#checkFile(file);
        this.#checks.set(file.path, check);
        // One that could not be read is looked at again the next time.
        check.catch(() => this.#checks.delete(file.path));
        return check;
      }),
    );
  }

  async #checkFile(file: PinnedSpeechFile): Promise<void> {
    const at = path.join(this.#options.dir, file.path);
    if (
      (await this.#here(file)).isWhole &&
      (await sha256Of(at)) !== file.sha256
    ) {
      await fs.rm(at, { force: true });
    }
  }

  /** The download under way, or a new one, with `first` ahead of the rest. */
  #download(first: readonly PinnedSpeechFile[]): Promise<void> {
    for (const file of first) {
      this.#wanted.add(file.path);
    }
    this.#running ??= this.#asOnlyProcess(() => this.#fetchMissing()).finally(
      () => {
        this.#running = undefined;
        this.#wanted.clear();
      },
    );
    return this.#running;
  }

  async #fetchMissing(): Promise<void> {
    const { dir, files } = this.#options;
    const missing = await this.#missingOf(files);
    if (missing.length === 0) {
      return;
    }
    await fs.mkdir(path.join(dir, "voices"), { recursive: true });
    await this.#checkRoom();
    while (missing.length > 0) {
      const wanted = missing.filter(({ path: at }) => this.#wanted.has(at));
      const next = (wanted.length > 0 ? wanted : missing).slice(0, LANES);
      for (const file of next) {
        missing.splice(missing.indexOf(file), 1);
      }
      // Each to its end, since the next process to download writes the same files.
      for (const fetched of await Promise.allSettled(
        next.map((file) => this.#fetchFile(file)),
      )) {
        if (fetched.status === "rejected") {
          // A disk that filled up meanwhile fails at each host like a lost connection.
          await this.#checkRoom();
          throw fetched.reason;
        }
      }
    }
  }

  /** Fails where the disk has no room for what is left to download. */
  async #checkRoom() {
    const { dir, files, freeBytes } = this.#options;
    const here = await Promise.all(files.map((file) => this.#here(file)));
    const bytesLeft = files.reduce(
      (sum, { bytes }, index) => sum + bytes - (here[index]?.bytes ?? 0),
      0,
    );
    const over = bytesLeft + ROOM_TO_SPARE_BYTES - (await freeBytes(dir));
    if (over > 0) {
      throw new SpeechDownloadError(
        "there is not enough room on the disk",
        Math.ceil(over / 1e8) * 100,
      );
    }
  }

  async #fetchFile({ path: name, sha256, urls }: PinnedSpeechFile) {
    const file = path.join(this.#options.dir, name);
    const part = partOf(file);
    await downloadPinned({
      file: part,
      resumes: true,
      sha256,
      stallMs: this.#options.stallMs,
      urls,
    }).catch((error: unknown) => {
      throw new SpeechDownloadError(
        error instanceof Error ? error.message : String(error),
      );
    });
    await fs.rename(part, file);
  }

  async #missingOf(files: readonly PinnedSpeechFile[]) {
    const here = await Promise.all(files.map((file) => this.#here(file)));
    return files.filter((_file, index) => here[index]?.isWhole !== true);
  }

  /** Whether a file is here, and how much of it. */
  async #here({ bytes, path: name }: PinnedSpeechFile) {
    const file = path.join(this.#options.dir, name);
    return (await sizeOf(file)) === bytes
      ? { bytes, isWhole: true }
      : {
          bytes: Math.min((await sizeOf(partOf(file))) ?? 0, bytes),
          isWhole: false,
        };
  }

  /**
   * Runs `run` while this is the one process on the computer downloading,
   * waiting for another that is. The lock is touched as long as its holder
   * is at it, so one left by a process that ended is taken over. Looks are
   * counted rather than time, so a computer that slept is not a process that
   * ended.
   */
  async #asOnlyProcess(run: () => Promise<void>): Promise<void> {
    const root = path.dirname(this.#options.dir);
    await fs.mkdir(root, { recursive: true });
    const lock = path.join(root, LOCK_FILE);
    let beat: number | undefined;
    let silentLooks = 0;
    for (;;) {
      try {
        await fs.writeFile(lock, "", { flag: "wx" });
        break;
      } catch (error) {
        if (
          !(error instanceof Error && "code" in error) ||
          error.code !== "EEXIST"
        ) {
          throw error;
        }
      }
      const last = (await fs.stat(lock).catch(() => undefined))?.mtimeMs;
      silentLooks = last === beat ? silentLooks + 1 : 0;
      beat = last;
      if (silentLooks >= SILENT_LOOKS) {
        await fs.rm(lock, { force: true });
        continue;
      }
      await sleep(this.#options.lookEveryMs);
    }
    const beating = setInterval(() => {
      const now = new Date();
      fs.utimes(lock, now, now).catch(() => undefined);
    }, BEAT_MS);
    try {
      await run();
    } finally {
      clearInterval(beating);
      await fs.rm(lock, { force: true });
    }
  }
}

const downloads = new Map<string, SpeechDownload>();

/** This process's download of the model and voices, into where the engine reads them from. */
export function speechDownload(runtimeDir: string): SpeechDownload {
  const dir = speechModelDir(runtimeDir);
  const known = downloads.get(dir);
  if (known) {
    return known;
  }
  const download = new SpeechDownload({ dir });
  downloads.set(dir, download);
  return download;
}

/** Deletes the models and voices of other versions of the app. */
export async function removeOtherSpeechVersions(
  runtimeDir: string,
): Promise<void> {
  const root = runtimeLayout(runtimeDir).speech;
  const kept = [LOCK_FILE, path.basename(speechModelDir(runtimeDir))];
  // oxlint-disable-next-line studio/no-read-error-as-missing -- a cleanup, which the next launch does again
  const names = await fs.readdir(root).catch((): string[] => []);
  await Promise.all(
    names
      .filter((name) => !kept.includes(name))
      .map((name) =>
        fs.rm(path.join(root, name), { force: true, recursive: true }),
      ),
  );
}

const partOf = (file: string) => `${file}.part`;

async function sizeOf(file: string): Promise<number | undefined> {
  return (await fs.stat(file).catch(() => undefined))?.size;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    // `as`: a stream with no encoding gives buffers.
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
}

async function freeBytesAt(dir: string): Promise<number> {
  const { bavail, bsize } = await fs.statfs(dir);
  return bavail * bsize;
}
