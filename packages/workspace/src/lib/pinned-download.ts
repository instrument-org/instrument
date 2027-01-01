import { RELEASES_BUCKET_URL } from "@instrument-org/shared";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";

/**
 * Instrument's copies of the third-party builds the app downloads on first
 * use, each at `mirror/<tool>/<version>/<file>` in the release bucket. A path
 * there never changes once written, so a build that pins one can rely on it.
 */
export const DOWNLOAD_MIRROR_URL = `${RELEASES_BUCKET_URL}/mirror`;

/** Where the mirror keeps `file` of `tool`'s `version`. */
export function mirrorUrl(tool: string, version: string, file: string): string {
  return `${DOWNLOAD_MIRROR_URL}/${tool}/${version}/${encodeURIComponent(file)}`;
}

/** How long a host may send nothing before it is given up on. */
const STALL_MS = 60_000;

/**
 * Downloads a pinned artifact to `file` from the first of `urls` that serves
 * the bytes `sha256` names: the mirror first, then where it was published.
 * Any failure at one (unreachable, an HTTP error, a cut-off stream, other
 * bytes) moves on to the next, so a mirror without the file never fails a
 * download its publisher still serves. Throws, naming each host's failure,
 * when none does; `file` is then left with whatever the last one sent. A host
 * is given up on once it sends nothing for `stallMs`, never for how long the
 * whole takes, so a slow connection still finishes.
 *
 * With `resumes`, each host goes on from what `file` already has, sent by the
 * one before or left by an earlier call, since it is the same file at each.
 */
export async function downloadPinned({
  file,
  onTenth = () => undefined,
  resumes = false,
  sha256,
  stallMs = STALL_MS,
  urls,
}: {
  file: string;
  /** Called as each further tenth of the download arrives, with the bytes so far. */
  onTenth?: (bytes: number) => void;
  resumes?: boolean;
  sha256: string;
  stallMs?: number;
  urls: readonly string[];
}): Promise<void> {
  const failures: string[] = [];
  const hosts = [...urls];
  for (let url = hosts.shift(); url !== undefined; url = hosts.shift()) {
    const had = resumes ? await sizeOf(file) : 0;
    const failure = await downloadOnce({
      file,
      had,
      onTenth,
      resumes,
      sha256,
      stallMs,
      url,
    });
    if (failure === undefined) {
      return;
    }
    failures.push(`${new URL(url).host}: ${failure}`);
    // What was there before may be what was wrong, so the last host sends the
    // whole file once before the download is given up on.
    if (had > 0 && hosts.length === 0 && (await sizeOf(file)) === 0) {
      hosts.push(url);
    }
  }
  throw new Error(`the download failed (${failures.join("; ")})`);
}

async function sizeOf(file: string): Promise<number> {
  return (await fs.stat(file).catch(() => undefined))?.size ?? 0;
}

/**
 * Why `url` did not give the pinned bytes, or nothing when it did. `had` is
 * how much of `file` to go on from. Where the next try would go on from this
 * one's, a file that turns out wrong is deleted, as no more of it could come
 * right.
 */
async function downloadOnce({
  file,
  had,
  onTenth,
  resumes,
  sha256,
  stallMs,
  url,
}: {
  file: string;
  had: number;
  onTenth: (bytes: number) => void;
  resumes: boolean;
  sha256: string;
  stallMs: number;
  url: string;
}): Promise<string | undefined> {
  const stalled = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  /** `answer`, or a failure once the host has sent nothing for `stallMs`. */
  const withinStall = async <T>(answer: Promise<T>): Promise<T> => {
    timer = setTimeout(() => {
      stalled.abort(
        new Error(`nothing arrived for ${Math.round(stallMs / 1000)}s`),
      );
    }, stallMs);
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    let hash = createHash("sha256");
    let received = 0;
    if (had > 0) {
      for await (const chunk of createReadStream(file)) {
        // `as`: a stream with no encoding gives buffers.
        hash.update(chunk as Buffer);
      }
      if (hash.copy().digest("hex") === sha256) {
        return undefined;
      }
      received = had;
    }
    const response = await withinStall(
      fetch(url, {
        headers:
          had > 0
            ? { "Accept-Encoding": "identity", Range: `bytes=${had}-` }
            : {},
        signal: stalled.signal,
      }),
    ).catch((error: unknown) => {
      throw new Error(`could not be reached (${reason(error)})`);
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      // The host's file ends before what is here does.
      if (response.status === 416) {
        await fs.rm(file, { force: true });
      }
      return `HTTP ${response.status}`;
    }
    // A host that sends the whole file again starts it over.
    if (response.status !== 206) {
      hash = createHash("sha256");
      received = 0;
    }
    const length = Number(response.headers.get("content-length")) || 0;
    const total = length > 0 ? received + length : 0;
    let tenth = total > 0 ? Math.floor((received / total) * 10) : 0;
    const reader = response.body.getReader();
    const handle = await fs.open(file, received > 0 ? "a" : "w");
    try {
      for (;;) {
        const { done, value } = await withinStall(reader.read());
        if (done) {
          break;
        }
        hash.update(value);
        await handle.write(value);
        received += value.length;
        const now = total > 0 ? Math.floor((received / total) * 10) : 0;
        if (now > tenth && now < 10) {
          tenth = now;
          onTenth(received);
        }
      }
    } finally {
      await handle.close();
    }
    const sum = hash.digest("hex");
    if (sum === sha256) {
      return undefined;
    }
    if (resumes) {
      await fs.rm(file, { force: true });
    }
    return `the download's SHA-256 is ${sum}, not the pinned ${sha256}`;
  } catch (error) {
    return reason(error);
  }
}

function reason(error: unknown): string {
  return error instanceof Error
    ? error.cause instanceof Error
      ? error.cause.message
      : error.message
    : String(error);
}
