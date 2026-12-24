import { createHash, type Hash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { type DictationModelStatus } from "@/shared/dictation";
import ms from "ms";

/** The speech model, pinned: only a file with this size and sum is ever used. */
const MODEL = {
  bytes: 731_357_568,
  // The sum is in the name, so a build that pins another file never takes
  // this one for its own, and removes it.
  name: "parakeet-unified-en-0.6b-Q8_0-4b50b6dd.gguf",
  sha256: "4b50b6dd862bf6e346929aaf4f5eaacec003bfa3f56462d6c874b41ef2f38795",
  url: "https://huggingface.co/handy-computer/parakeet-unified-en-0.6b-gguf/resolve/843b1b175ace04f5a89d379c79e2518c0d065b25/parakeet-unified-en-0.6b-Q8_0.gguf",
};

const MB = 1_000_000;
/** Room left on the disk past the download, so it never fills the last of it. */
const ROOM_TO_SPARE_BYTES = 200 * MB;
/** How long the host may send nothing before the download counts as stopped. */
const STALL_MS = ms("30 seconds");

type Options = {
  dir: string;
  freeBytes?: (dir: string) => Promise<number>;
  log: (line: string) => void;
  model?: typeof MODEL;
  onChange: () => void;
  stallMs?: number;
};

/**
 * The speech model's file on this computer: downloading it, picking a stopped
 * download up where it was, and removing it. What has arrived is kept beside
 * it as `<name>.part`, across a quit too, until Cancel.
 */
export class ModelDownload {
  #abort: AbortController | undefined;
  readonly #options: Required<Options>;
  #status: DictationModelStatus = { kind: "absent" };
  /** Settles once what an earlier run left has been looked at. */
  readonly #looked: Promise<void>;
  /** The last thing done to the files, which the next waits for. */
  #work: Promise<void>;

  constructor(options: Options) {
    this.#options = {
      freeBytes: freeBytesAt,
      model: MODEL,
      stallMs: STALL_MS,
      ...options,
    };
    this.#looked = this.#look();
    this.#work = this.#looked;
  }

  get path(): string {
    return path.join(this.#options.dir, this.#options.model.name);
  }

  get #part(): string {
    return `${this.path}.part`;
  }

  /** Written while a removal waits for the engine to let the file go. */
  get #removing(): string {
    return `${this.path}.removing`;
  }

  async status(): Promise<DictationModelStatus> {
    await this.#looked;
    return this.#status;
  }

  /** Downloads the model, or what is left of it; true once it is here. */
  async download(): Promise<boolean> {
    if (this.#abort) {
      return false;
    }
    // Before the wait, so a Cancel that comes during it still counts.
    const abort = new AbortController();
    this.#abort = abort;
    await this.#work;
    if (this.#isReady()) {
      this.#abort = undefined;
      return true;
    }
    // Shown at once; the bytes a stopped download left are counted next.
    this.#set({ kind: "downloading", receivedMb: 0 });
    const work = this.#fetch(abort.signal)
      .catch((error: unknown): DictationModelStatus => {
        this.#options.log(`Dictation download stopped: ${messageOf(error)}`);
        return isOutOfSpace(error)
          ? { kind: "stopped", needsMb: 100, reason: "space" }
          : { kind: "stopped", reason: "connection" };
      })
      .then(async (status) => {
        if (abort.signal.aborted) {
          await fs.rm(this.#part, { force: true });
          status = { kind: "absent" };
        }
        this.#abort = undefined;
        this.#set(status);
      });
    this.#work = work;
    await work;
    return this.#isReady();
  }

  /** Stops the download, or forgets one that stopped, and deletes what arrived. */
  async cancel(): Promise<void> {
    if (this.#abort) {
      this.#abort.abort();
      await this.#work;
      return;
    }
    if (this.#status.kind === "stopped") {
      await fs.rm(this.#part, { force: true });
      this.#set({ kind: "absent" });
    }
  }

  /**
   * Removes the model once `release` says nothing reads it any longer; until
   * then it is already gone as far as anything asks, and a quit meanwhile
   * leaves the rest to the next launch.
   */
  async remove(release: () => Promise<void>): Promise<void> {
    await this.#work;
    if (this.#status.kind !== "ready") {
      return;
    }
    await fs.writeFile(this.#removing, "");
    this.#work = release()
      .then(() => this.#deleteModel())
      .catch((error: unknown) => {
        this.#options.log(`Dictation not removed yet: ${messageOf(error)}`);
      });
    this.#set({ kind: "absent" });
    await this.#work;
  }

  async #deleteModel(): Promise<void> {
    // The engine's process has only just ended, and Windows lets go of its
    // files a moment later.
    await fs.rm(this.path, { force: true, maxRetries: 10, retryDelay: 200 });
    await fs.rm(this.#removing, { force: true });
  }

  #isReady(): boolean {
    return this.#status.kind === "ready";
  }

  #set(status: DictationModelStatus): void {
    this.#status = status;
    this.#options.onChange();
  }

  /** Finds what an earlier run left, and deletes what is not this model's. */
  async #look(): Promise<void> {
    const { dir, model } = this.#options;
    const names = await fs.readdir(dir).catch((): string[] => []);
    await Promise.all(
      names
        .filter((name) => !name.startsWith(model.name))
        .map((name) => fs.rm(path.join(dir, name), { force: true })),
    );
    if (names.includes(path.basename(this.#removing))) {
      await this.#deleteModel().catch(() => undefined);
      return;
    }
    // Its sum was checked before it was given this name.
    if ((await sizeOf(this.path)) === model.bytes) {
      this.#status = { kind: "ready" };
    }
  }

  async #fetch(signal: AbortSignal): Promise<DictationModelStatus> {
    const { dir, freeBytes, model } = this.#options;
    await fs.mkdir(dir, { recursive: true });
    let received = (await sizeOf(this.#part)) ?? 0;
    if (received > model.bytes) {
      await fs.rm(this.#part, { force: true });
      received = 0;
    }
    const missing =
      model.bytes - received + ROOM_TO_SPARE_BYTES - (await freeBytes(dir));
    if (missing > 0) {
      return {
        kind: "stopped",
        needsMb: Math.ceil(missing / MB / 100) * 100,
        reason: "space",
      };
    }
    let hash = createHash("sha256");
    if (received > 0) {
      await addFile(hash, this.#part, signal);
    }
    if (received < model.bytes) {
      this.#set({
        kind: "downloading",
        receivedMb: Math.floor(received / MB),
      });
      hash = await this.#receive(hash, received, signal);
    }
    const sum = hash.digest("hex");
    if (sum !== model.sha256) {
      // Picking these up again could never come right.
      await fs.rm(this.#part, { force: true });
      throw new Error(`its SHA-256 is ${sum}, not the pinned ${model.sha256}`);
    }
    signal.throwIfAborted();
    await fs.rename(this.#part, this.path);
    return { kind: "ready" };
  }

  /** Adds the rest of the file to what is there, and gives the sum of the whole. */
  async #receive(
    soFar: Hash,
    from: number,
    signal: AbortSignal,
  ): Promise<Hash> {
    const { model, stallMs } = this.#options;
    const stalled = new AbortController();
    const timer = setTimeout(() => {
      stalled.abort(new Error(`nothing arrived for ${ms(stallMs)}`));
    }, stallMs);
    try {
      const response = await fetch(model.url, {
        headers: from > 0 ? { Range: `bytes=${from}-` } : {},
        signal: AbortSignal.any([signal, stalled.signal]),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      // A host that sends the whole file again starts it over.
      const continues = from > 0 && response.status === 206;
      const hash = continues ? soFar : createHash("sha256");
      let received = continues ? from : 0;
      const file = await fs.open(this.#part, continues ? "a" : "w");
      try {
        // `as`: the body's type comes from the DOM library, which gives it no
        // iterator; Node's has one.
        const body = response.body as unknown as AsyncIterable<Uint8Array>;
        for await (const chunk of body) {
          timer.refresh();
          received += chunk.length;
          if (received > model.bytes) {
            await file.truncate(0);
            throw new Error("the host sent more than the model");
          }
          await file.writeFile(chunk);
          hash.update(chunk);
          const receivedMb = Math.floor(received / MB);
          if (
            this.#status.kind !== "downloading" ||
            this.#status.receivedMb !== receivedMb
          ) {
            this.#set({ kind: "downloading", receivedMb });
          }
        }
      } finally {
        await file.close();
      }
      if (received < model.bytes) {
        throw new Error(`the host sent ${received} of ${model.bytes} bytes`);
      }
      return hash;
    } finally {
      clearTimeout(timer);
    }
  }
}

async function addFile(
  hash: Hash,
  file: string,
  signal: AbortSignal,
): Promise<void> {
  for await (const chunk of createReadStream(file, { signal })) {
    // `as`: a stream with no encoding gives buffers.
    hash.update(chunk as Buffer);
  }
}

async function sizeOf(file: string): Promise<number | undefined> {
  return (await fs.stat(file).catch(() => undefined))?.size;
}

async function freeBytesAt(dir: string): Promise<number> {
  const { bavail, bsize } = await fs.statfs(dir);
  return bavail * bsize;
}

function isOutOfSpace(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOSPC";
}

function messageOf(error: unknown): string {
  return error instanceof Error
    ? error.cause instanceof Error
      ? error.cause.message
      : error.message
    : String(error);
}
