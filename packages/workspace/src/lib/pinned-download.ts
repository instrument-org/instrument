import { RELEASES_BUCKET_URL } from "@instrument-org/shared";
import { createHash } from "node:crypto";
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
 */
export async function downloadPinned({
  file,
  onTenth = () => undefined,
  sha256,
  stallMs = STALL_MS,
  urls,
}: {
  file: string;
  /** Called as each further tenth of the download arrives, with the bytes so far. */
  onTenth?: (bytes: number) => void;
  sha256: string;
  stallMs?: number;
  urls: readonly string[];
}): Promise<void> {
  const failures: string[] = [];
  for (const url of urls) {
    const failure = await downloadOnce(url, file, sha256, stallMs, onTenth);
    if (failure === undefined) {
      return;
    }
    failures.push(`${new URL(url).host}: ${failure}`);
  }
  throw new Error(`the download failed (${failures.join("; ")})`);
}

/** Why `url` did not give the pinned bytes, or nothing when it did. */
async function downloadOnce(
  url: string,
  file: string,
  sha256: string,
  stallMs: number,
  onTenth: (bytes: number) => void,
): Promise<string | undefined> {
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
    const response = await withinStall(
      fetch(url, { signal: stalled.signal }),
    ).catch((error: unknown) => {
      throw new Error(`could not be reached (${reason(error)})`);
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return `HTTP ${response.status}`;
    }
    const total = Number(response.headers.get("content-length")) || 0;
    const hash = createHash("sha256");
    let received = 0;
    let tenth = 0;
    const reader = response.body.getReader();
    const handle = await fs.open(file, "w");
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
    return sum === sha256
      ? undefined
      : `the download's SHA-256 is ${sum}, not the pinned ${sha256}`;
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
