import { createHash, type Hash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as setTimeoutPromise } from "node:timers/promises";

import { createDownloadRate } from "@/electron-main/lib/download-rate";
import { type DictationModelStatus } from "@/shared/dictation";
import {
  SPEECH_MODEL_IDS,
  SPEECH_MODELS,
  type SpeechModelId,
} from "@instrument-org/workspace/speech-model";
import { speechModelDownloadUrls } from "@instrument-org/workspace/speech-model-urls";
import ms from "ms";

/** A pinned speech model: only a file with this size and sum is ever used. */
type PinnedModel = {
  bytes: number;
  name: string;
  sha256: string;
  /** Tried in turn: Instrument's mirror, then the publisher. */
  urls: string[];
};

export function pinnedModel(id: SpeechModelId): PinnedModel {
  const { bytes, file, sha256 } = SPEECH_MODELS[id];
  return {
    bytes,
    // The sum is in the name, so a build that pins another file never takes
    // this one for its own, and removes it.
    name: file.replace(/(?=\.gguf$)/, `-${sha256.slice(0, 8)}`),
    sha256,
    urls: speechModelDownloadUrls(id),
  };
}

/** Deletes what is in `dir` and belongs to no model this build pins. */
export async function removeStrayModels(dir: string): Promise<void> {
  const pinned = SPEECH_MODEL_IDS.map((id) => pinnedModel(id).name);
  // oxlint-disable-next-line studio/no-read-error-as-missing -- a cleanup: models it can't list stay
  const names = await fs.readdir(dir).catch((): string[] => []);
  await Promise.all(
    names
      .filter((name) => !pinned.some((model) => name.startsWith(model)))
      .map((name) => fs.rm(path.join(dir, name), { force: true })),
  );
}

const MB = 1_000_000;
/** Room left on the disk past the download, so it never fills the last of it. */
const ROOM_TO_SPARE_BYTES = 200 * MB;
/** How long Remove waits for whatever reads the model, so one that never lets go holds up nothing after it. */
const RELEASE_WAIT_MS = ms("30 seconds");
/** How long a host may send nothing before it is given up on. */
const STALL_MS = ms("30 seconds");

type Options = {
  dir: string;
  freeBytes?: (dir: string) => Promise<number>;
  log: (line: string) => void;
  model: PinnedModel;
  onChange: () => void;
  releaseWaitMs?: number;
  stallMs?: number;
  /** How long nothing arrives before the download says it is waiting. */
  waitAfterMs?: number;
};

/**
 * One speech model's file on this computer: downloading it, picking a stopped
 * download up where it was, and removing it. What has arrived is kept beside
 * it as `<name>.part`, across a quit too, until Cancel.
 */
export class ModelDownload {
  #abort: AbortController | undefined;
  readonly #options: Required<Omit<Options, "waitAfterMs">> &
    Pick<Options, "waitAfterMs">;
  readonly #rate = createDownloadRate();
  #status: DictationModelStatus = { kind: "absent" };
  /** Settles once what an earlier run left has been looked at. */
  readonly #looked: Promise<void>;
  /** The last thing done to the files, which the next waits for. */
  #work: Promise<void>;

  constructor(options: Options) {
    this.#options = {
      freeBytes: freeBytesAt,
      releaseWaitMs: RELEASE_WAIT_MS,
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
          : { kind: "stopped", reason: "interrupted" };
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
   * then, or for {@link RELEASE_WAIT_MS}, it is already gone as far as anything
   * asks, and a quit meanwhile leaves the rest to the next launch.
   */
  async remove(release: () => Promise<void>): Promise<void> {
    await this.#work;
    if (this.#status.kind !== "ready") {
      return;
    }
    await fs.writeFile(this.#removing, "");
    this.#work = Promise.race([
      release(),
      setTimeoutPromise(this.#options.releaseWaitMs, undefined, { ref: false }),
    ])
      .then(() => this.#deleteModel())
      .catch((error: unknown) => {
        this.#options.log(`Dictation not removed yet: ${messageOf(error)}`);
      });
    this.#set({ kind: "absent" });
    await this.#work;
  }

  /**
   * Checks the model's file again, which the engine could not load: one that
   * was deleted or damaged since it was downloaded is absent, so it is offered
   * again.
   */
  recheck(): Promise<void> {
    this.#work = this.#work
      .then(async () => {
        if (!this.#isReady() || (await this.#isIntact()) || !this.#isReady()) {
          return;
        }
        this.#options.log("Dictation: the model's file is missing or damaged");
        this.#set({ kind: "absent" });
        await this.#deleteModel();
      })
      .catch((error: unknown) => {
        this.#options.log(`Dictation model not checked: ${messageOf(error)}`);
      });
    return this.#work;
  }

  async #isIntact(): Promise<boolean> {
    const { model } = this.#options;
    if ((await sizeOf(this.path)) !== model.bytes) {
      return false;
    }
    const hash = createHash("sha256");
    await addFile(hash, this.path);
    return hash.digest("hex") === model.sha256;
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

  /** Finds what an earlier run left. */
  async #look(): Promise<void> {
    const { model } = this.#options;
    if ((await sizeOf(this.#removing)) !== undefined) {
      await this.#deleteModel().catch(() => undefined);
      return;
    }
    // Its sum was checked before it was given this name.
    if ((await sizeOf(this.path)) === model.bytes) {
      this.#status = { kind: "ready" };
      return;
    }
    if (((await sizeOf(this.#part)) ?? 0) > 0) {
      this.#status = { kind: "stopped", reason: "unfinished" };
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
    const part: Part = { hash: createHash("sha256"), received };
    if (received > 0) {
      await addFile(part.hash, this.#part, signal);
    }
    this.#set({ kind: "downloading", receivedMb: Math.floor(received / MB) });
    if (
      received < model.bytes ||
      !(await this.#isWhole(part, "an earlier download"))
    ) {
      await this.#receive(part, signal);
    }
    signal.throwIfAborted();
    // Left by a removal that couldn't finish, it would delete this file at the next launch.
    await fs.rm(this.#removing, { force: true });
    await fs.rename(this.#part, this.path);
    return { kind: "ready" };
  }

  /**
   * Gets the rest of the file from the first host that gives it. The next one
   * goes on from what the last left, since it is the same file at each.
   */
  async #receive(part: Part, signal: AbortSignal): Promise<void> {
    const hosts = [...this.#options.model.urls];
    for (let url = hosts.shift(); url !== undefined; url = hosts.shift()) {
      const { host } = new URL(url);
      const from = part.received;
      try {
        await this.#receiveFrom(url, part, signal);
        if (await this.#isWhole(part, host)) {
          return;
        }
        // The wrong bytes may be what was here before. The publisher, last,
        // gets to send the whole file before the download is given up on.
        if (from > 0 && hosts.length === 0) {
          hosts.push(url);
        }
      } catch (error) {
        if (signal.aborted || isOutOfSpace(error)) {
          throw error;
        }
        this.#options.log(
          `Dictation download: ${host} failed: ${messageOf(error)}`,
        );
      }
    }
    throw new Error("no host gave the model");
  }

  /** Whether the file is the pinned one; anything else is deleted, since picking it up again could never come right. */
  async #isWhole(part: Part, lastFrom: string): Promise<boolean> {
    const { sha256 } = this.#options.model;
    const sum = part.hash.digest("hex");
    if (sum === sha256) {
      return true;
    }
    this.#options.log(
      `Dictation download: ${lastFrom} left a file whose SHA-256 is ${sum}, not the pinned ${sha256}`,
    );
    await fs.rm(this.#part, { force: true });
    startOver(part);
    return false;
  }

  /** Adds the rest of the file from `url` to what is there. */
  async #receiveFrom(
    url: string,
    part: Part,
    signal: AbortSignal,
  ): Promise<void> {
    const { model, stallMs, waitAfterMs } = this.#options;
    const stalled = new AbortController();
    const timer = setTimeout(() => {
      stalled.abort(new Error(`nothing arrived for ${ms(stallMs)}`));
    }, stallMs);
    this.#rate.reset();
    let waitTimer: NodeJS.Timeout | undefined;
    try {
      const response = await fetch(url, {
        headers: part.received > 0 ? { Range: `bytes=${part.received}-` } : {},
        signal: AbortSignal.any([signal, stalled.signal]),
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status}`);
      }
      // A host that sends the whole file again starts it over.
      if (response.status !== 206) {
        startOver(part);
      }
      const file = await fs.open(this.#part, part.received > 0 ? "a" : "w");
      try {
        // `as`: the body's type comes from the DOM library, which gives it no
        // iterator; Node's has one.
        const body = response.body as unknown as AsyncIterable<Uint8Array>;
        for await (const chunk of body) {
          timer.refresh();
          if (part.received + chunk.length > model.bytes) {
            await file.truncate(0);
            startOver(part);
            throw new Error("it sent more than the model");
          }
          await file.writeFile(chunk);
          part.hash.update(chunk);
          part.received += chunk.length;
          const receivedMb = Math.floor(part.received / MB);
          if (
            this.#status.kind !== "downloading" ||
            this.#status.waiting ||
            this.#status.receivedMb !== receivedMb
          ) {
            this.#rate.add(performance.now(), part.received);
            const speed = this.#rate.bytesPerSecond();
            this.#set({
              kind: "downloading",
              receivedMb,
              ...(speed !== undefined && { speed }),
            });
            clearTimeout(waitTimer);
            waitTimer = setTimeout(() => {
              this.#set({ kind: "downloading", receivedMb, waiting: true });
            }, waitAfterMs ?? this.#rate.waitAfterMs());
          }
        }
      } finally {
        await file.close();
      }
      if (part.received < model.bytes) {
        throw new Error(`it ended at ${part.received} of ${model.bytes} bytes`);
      }
    } finally {
      clearTimeout(timer);
      clearTimeout(waitTimer);
    }
  }
}

/** What has arrived so far: how much, and its sum up to there. */
type Part = { hash: Hash; received: number };

function startOver(part: Part): void {
  part.hash = createHash("sha256");
  part.received = 0;
}

async function addFile(
  hash: Hash,
  file: string,
  signal?: AbortSignal,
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
