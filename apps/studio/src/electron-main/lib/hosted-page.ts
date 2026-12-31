import { APP_PROTOCOL, PAGES_DOMAIN } from "@instrument-org/shared";
import { guideDeclaredIn } from "@/shared/guides";
import { pageTitle } from "@instrument-org/workspace/page-title";
import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

import { cleanName } from "../browser-view/save-page-format";
import { markFromInternet } from "./download-mark";
import { logger } from "./electron-logger";

/**
 * A page hosted at `https://<id>.instrument.page/<token>/`, which a `page`
 * link from outside names by its id and link token: fetched from that host
 * and no other, kept as a copy in the person's Downloads folder, marked as a
 * browser marks what it saves, and opened from there. The copy is safe to open
 * straight from a link because a page in Downloads reaches only itself
 * (`local-file-policy.ts`). See `docs/architecture/deep-links.md`.
 */

/** How long the host has to send the whole page. */
const TIMEOUT_MS = 30_000;

/** The largest page kept: one self-contained file, pictures included. */
const MAX_BYTES = 16 * 1024 * 1024;

/** How many times the host may send the request on, each to itself. */
const MAX_REDIRECTS = 3;

/**
 * Names Windows keeps for devices, which a file cannot have whatever its
 * extension; a page titled so is kept under its id.
 */
const DEVICE_NAMES = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

const log = logger.scope("outside-link");

/** The one address a hosted page has: its host, then its link token. */
export function hostedPageUrl(id: string, token: string): string {
  return `https://${id}.${PAGES_DOMAIN}/${token}/`;
}

/** A page's host label: its id, after words of its title and a hyphen in links made before 2026-12-21. */
const HOST_LABEL = /^(?:[a-z0-9-]+-)?([a-z2-7]{12})$/;

/** A page's one path segment: its link token, before a hyphen and words of its title. */
const TOKEN_PATH = /^\/([a-z2-7]{16})(?:-[a-z0-9-]*)?\/?$/;

/**
 * Whether a link into the app (`instrument://page/<id>/<token>`) opens the
 * very hosted page it was followed on, as the button on a shared guide does.
 */
export function opensItsOwnPage(link: string, followedOn: string): boolean {
  const target = URL.parse(link);
  const page = URL.parse(followedOn);
  if (
    target?.protocol !== `${APP_PROTOCOL}:` ||
    target.hostname !== "page" ||
    page?.protocol !== "https:" ||
    !page.hostname.endsWith(`.${PAGES_DOMAIN}`)
  ) {
    return false;
  }
  const id = HOST_LABEL.exec(page.hostname.split(".")[0] ?? "")?.[1];
  return id !== undefined && target.pathname.split("/")[1] === id;
}

/**
 * The address of the hosted page a link opens, with only its id and link token
 * in it, or nothing for a link to anything else: a page's comments, the share
 * host, or an address that only resembles a page's.
 */
export function hostedPageOf(link: string): string | undefined {
  const url = URL.parse(link);
  if (
    url?.protocol !== "https:" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    !url.hostname.endsWith(`.${PAGES_DOMAIN}`)
  ) {
    return undefined;
  }
  const label = url.hostname.slice(0, -`.${PAGES_DOMAIN}`.length);
  const id = HOST_LABEL.exec(label)?.[1];
  const token = TOKEN_PATH.exec(url.pathname)?.[1];
  return id && token ? hostedPageUrl(id, token) : undefined;
}

/**
 * The page's bytes, from its own host only: a redirect to any other origin,
 * an answer other than 200, a page past `MAX_BYTES` or one slower than
 * `TIMEOUT_MS` is a failure, said in a few words for the log.
 */
export async function fetchHostedPage(
  id: string,
  {
    fetch = globalThis.fetch,
    timeoutMs = TIMEOUT_MS,
    token,
  }: {
    fetch?: typeof globalThis.fetch;
    timeoutMs?: number;
    token: string;
  },
): Promise<{ body: Uint8Array } | { failed: string }> {
  let at = hostedPageUrl(id, token);
  const origin = new URL(at).origin;
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    let response: Response;
    for (let hop = 0; ; hop++) {
      response = await fetch(at, {
        headers: { accept: "text/html" },
        redirect: "manual",
        signal,
      });
      const location = response.headers.get("location");
      if (response.status < 300 || response.status >= 400 || !location) {
        break;
      }
      await response.body?.cancel();
      const next = URL.parse(location, at);
      if (hop >= MAX_REDIRECTS || !next || next.origin !== origin) {
        return { failed: "sent the request elsewhere" };
      }
      at = next.href;
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      return { failed: `answered ${response.status.toString()}` };
    }
    const length = Number(response.headers.get("content-length"));
    if (length > MAX_BYTES) {
      await response.body?.cancel();
      return { failed: "is too large" };
    }
    const body = response.body ? await readUpTo(response.body) : undefined;
    return body === undefined ? { failed: "is too large" } : { body };
  } catch (error) {
    return {
      failed: signal.aborted
        ? "did not answer in time"
        : `could not be reached: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/** The whole body, or nothing once it runs past `MAX_BYTES`. */
async function readUpTo(
  body: ReadableStream<Uint8Array>,
): Promise<undefined | Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        return undefined;
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}

/**
 * Keeps the page in the person's Downloads folder, where their browser would
 * put it, under its own title (`cleanName`), else its id, with `.html`, and
 * the ` (2)`, ` (3)` a browser adds when the name is taken. The folder is
 * where it really is, so the path kept is the one the folder rule judges.
 * Marked as downloaded from the internet the way the app's own downloads
 * are; a mark that cannot be written leaves the copy as it is. Rejects when
 * the folder takes no file.
 */
export async function keepHostedPage(
  id: string,
  body: Uint8Array,
  {
    downloads = () => app.getPath("downloads"),
    mark = markFromInternet,
  }: {
    downloads?: () => string;
    mark?: (file: string) => Promise<void>;
  } = {},
): Promise<string> {
  const dir = downloads();
  await fs.mkdir(dir, { recursive: true });
  const folder = await fs.realpath(dir);
  const file = await writeUnderFreeName(folder, hostedPageStem(id, body), body);
  try {
    await mark(file);
  } catch (error) {
    log.warn("Left a kept page without its download mark", error);
  }
  return file;
}

/**
 * A guide's bytes with the address it came from at the end, which its bar
 * offers to share once every step is done (the guide kit reads the last one).
 * Any other page as it is.
 */
export function withGuideAddress(
  body: Uint8Array,
  address: string,
): Uint8Array {
  if (guideDeclaredIn(new TextDecoder().decode(body)) === null) {
    return body;
  }
  return Buffer.concat([
    body,
    Buffer.from(
      `\n<meta name="instrument-page-address" content="${address}">\n`,
    ),
  ]);
}

/** The copy's name before its extension: the page's title as a file name, else its id. */
export function hostedPageStem(id: string, body: Uint8Array): string {
  const title = pageTitle(new TextDecoder().decode(body));
  const stem = title === undefined ? "" : cleanName(title);
  return stem === "" || DEVICE_NAMES.test(stem) ? id : stem;
}

/**
 * Writes the page under the first free name, which the write itself claims
 * (`wx`), so two links a moment apart never share one file.
 */
async function writeUnderFreeName(
  folder: string,
  stem: string,
  body: Uint8Array,
): Promise<string> {
  for (let copy = 1; ; copy++) {
    const file = path.join(
      folder,
      copy === 1 ? `${stem}.html` : `${stem} (${copy.toString()}).html`,
    );
    try {
      await fs.writeFile(file, body, { flag: "wx" });
      return file;
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "EEXIST")
      ) {
        throw error;
      }
    }
  }
}
