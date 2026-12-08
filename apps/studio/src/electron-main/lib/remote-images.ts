import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { isIP } from "node:net";

import { isFromInternet } from "./download-mark";
import { createScopedLogger } from "./electron-logger";
import { isPrivateAddress } from "./private-address";

/**
 * Web images a file on this computer names, fetched here rather than by the
 * renderer, for a file the person keeps as their own: one without the download
 * mark (`isFromInternet`). The renderer asks for one on the file's own
 * channel URL (`computer-files.ts`, `?remote-image=<url>`), which carries the
 * per-launch token, so its `img-src` never has to name the web.
 *
 * Every request is the bare minimum a picture needs: https only, no cookies,
 * no referrer, a generic user agent, `image/*` answers only, capped in size
 * and time. Each hop's host is resolved and refused when any address it
 * stands for is private (`private-address.ts`), and the connection is made to
 * the address that was checked, so a name that resolves differently a moment
 * later reaches nothing new. Redirects are followed here, one hop at a time,
 * each judged the same way.
 */

const log = createScopedLogger("remote-images");

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;
/** How much the launch keeps of what it fetched, newest kept first. */
const CACHE_BYTES = 64 * 1024 * 1024;
/** How long a file's mark is taken as read, across the images of one open. */
const MARK_TTL_MS = 10_000;
const USER_AGENT = "Mozilla/5.0";
const ACCEPT = "image/avif,image/webp,image/apng,image/*;q=0.8";

interface RemoteImage {
  bytes: Buffer;
  type: string;
}

/** One answer to one request, before its body is read. */
export interface Hop {
  body: AsyncIterable<Uint8Array>;
  /** Stops the body that will not be read. */
  cancel: () => void;
  contentLength: number | undefined;
  contentType: string | undefined;
  location: string | undefined;
  status: number;
}

export interface RemoteImageDeps {
  /** One GET of `url`, connected to `address` and nowhere else. */
  get: (request: {
    address: string;
    signal: AbortSignal;
    url: URL;
  }) => Promise<Hop>;
  /** Every address a host name stands for. */
  resolve: (host: string) => Promise<string[]>;
}

export type RemoteImageResult =
  | { image: RemoteImage; ok: true }
  | { ok: false; reason: string };

const remoteImageDeps: RemoteImageDeps = {
  get: httpsGet,
  resolve: async (host) =>
    (await lookup(host, { all: true, verbatim: true })).map(
      ({ address }) => address,
    ),
};

/**
 * The image at `source`, by the rules above; a refusal or a failure says why,
 * for the log.
 */
export async function fetchRemoteImage(
  source: string,
  deps: RemoteImageDeps = remoteImageDeps,
  { signal = AbortSignal.timeout(TIMEOUT_MS) }: { signal?: AbortSignal } = {},
): Promise<RemoteImageResult> {
  let url = URL.parse(source);
  for (let hops = 0; url; hops++) {
    if (url.protocol !== "https:") {
      return { ok: false, reason: "not https" };
    }
    if (url.username || url.password) {
      return { ok: false, reason: "credentials in the URL" };
    }
    const address = await publicAddressOf(url.hostname, deps);
    if (!address) {
      return { ok: false, reason: `${url.hostname} is not a public address` };
    }
    let hop: Hop;
    try {
      hop = await deps.get({ address, signal, url });
    } catch (error) {
      return { ok: false, reason: String(error) };
    }
    if (hop.status >= 300 && hop.status < 400 && hop.location) {
      hop.cancel();
      if (hops >= MAX_REDIRECTS) {
        return { ok: false, reason: "too many redirects" };
      }
      url = URL.parse(hop.location, url);
      continue;
    }
    return readImage(hop, signal);
  }
  return { ok: false, reason: "not a URL" };
}

/**
 * The address to connect to for a host, or nothing when it is private or
 * stands for any private address: a name with one public and one private
 * answer is refused, so which one a connection would pick never matters.
 */
async function publicAddressOf(
  hostname: string,
  deps: RemoteImageDeps,
): Promise<string | undefined> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    return isPrivateAddress(host) ? undefined : host;
  }
  let addresses: string[];
  try {
    addresses = await deps.resolve(host);
  } catch {
    return undefined;
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    return undefined;
  }
  return addresses[0];
}

async function readImage(
  hop: Hop,
  signal: AbortSignal,
): Promise<RemoteImageResult> {
  const type = hop.contentType?.split(";")[0]?.trim().toLowerCase();
  if (hop.status !== 200 || !type?.startsWith("image/")) {
    hop.cancel();
    return { ok: false, reason: `answered ${hop.status} ${type ?? ""}` };
  }
  if (hop.contentLength !== undefined && hop.contentLength > MAX_BYTES) {
    hop.cancel();
    return { ok: false, reason: "too large" };
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of hop.body) {
      size += chunk.byteLength;
      if (size > MAX_BYTES || signal.aborted) {
        hop.cancel();
        return {
          ok: false,
          reason: signal.aborted ? "timed out" : "too large",
        };
      }
      chunks.push(chunk);
    }
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
  return size === 0
    ? { ok: false, reason: "empty" }
    : { image: { bytes: Buffer.concat(chunks), type }, ok: true };
}

/**
 * A GET over Node's own https, connected to `address` with the URL's host
 * name sent as SNI and `Host` and checked against the certificate. Node keeps
 * no cookies and sends no referrer, and no agent is shared, so nothing of one
 * request reaches another.
 */
function httpsGet({
  address,
  signal,
  url,
}: {
  address: string;
  signal: AbortSignal;
  url: URL;
}): Promise<Hop> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        agent: false,
        headers: {
          Accept: ACCEPT,
          "Accept-Encoding": "identity",
          Host: url.host,
          "User-Agent": USER_AGENT,
        },
        host: address,
        method: "GET",
        path: `${url.pathname}${url.search}`,
        port: url.port || 443,
        // SNI takes a name and never an address.
        servername: isIP(hostname) ? undefined : hostname,
        signal,
      },
      (response: IncomingMessage) => {
        const length = Number(response.headers["content-length"]);
        resolve({
          body: response,
          cancel: () => response.destroy(),
          contentLength: Number.isFinite(length) ? length : undefined,
          contentType: response.headers["content-type"],
          location: response.headers.location,
          status: response.statusCode ?? 0,
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}

const kept = new Map<string, RemoteImage>();
let keptBytes = 0;
const inFlight = new Map<string, Promise<RemoteImageResult>>();

/** {@link fetchRemoteImage}, answered from this launch's memory when it can be. */
async function cachedRemoteImage(
  source: string,
  deps: RemoteImageDeps = remoteImageDeps,
): Promise<RemoteImageResult> {
  const hit = kept.get(source);
  if (hit) {
    kept.delete(source);
    kept.set(source, hit);
    return { image: hit, ok: true };
  }
  let pending = inFlight.get(source);
  if (!pending) {
    pending = fetchRemoteImage(source, deps).finally(() => {
      inFlight.delete(source);
    });
    inFlight.set(source, pending);
  }
  const result = await pending;
  if (result.ok && !kept.has(source)) {
    keep(source, result.image);
  }
  return result;
}

function keep(source: string, image: RemoteImage) {
  kept.set(source, image);
  keptBytes += image.bytes.byteLength;
  for (const [oldest, { bytes }] of kept) {
    if (keptBytes <= CACHE_BYTES) {
      break;
    }
    kept.delete(oldest);
    keptBytes -= bytes.byteLength;
  }
}

const marks = new Map<string, { at: number; marked: Promise<boolean> }>();

/**
 * Whether a file carries the download mark, read once for the images of one
 * open rather than once per image.
 */
function isMarked(hostPath: string, isDownloaded = isFromInternet) {
  const now = Date.now();
  const known = marks.get(hostPath);
  if (known && now - known.at < MARK_TTL_MS) {
    return known.marked;
  }
  const marked = isDownloaded(hostPath).catch(() => true);
  marks.set(hostPath, { at: now, marked });
  return marked;
}

/**
 * The answer to `?remote-image=<url>` on a file's channel URL: the picture,
 * for a file without the download mark; 403 for a marked one, which the
 * renderer never asks for; 404 for an image that could not be had.
 */
export async function remoteImageResponse(
  hostPath: string,
  source: string,
  {
    deps = remoteImageDeps,
    isDownloaded = isFromInternet,
  }: {
    deps?: RemoteImageDeps;
    isDownloaded?: (hostPath: string) => Promise<boolean>;
  } = {},
): Promise<Response> {
  if (await isMarked(hostPath, isDownloaded)) {
    return new Response(null, { status: 403 });
  }
  const result = await cachedRemoteImage(source, deps);
  if (!result.ok) {
    log.info(`Did not load an image: ${result.reason}`);
    return new Response(null, { status: 404 });
  }
  return new Response(new Uint8Array(result.image.bytes), {
    headers: {
      "Access-Control-Allow-Origin": "*",
      // The launch's own memory is the cache.
      "Cache-Control": "no-store",
      // An SVG is drawn only as an image, where it runs nothing; this keeps
      // it inert if it is ever opened as a document.
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'",
      "Content-Type": result.image.type,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Forgets what this launch fetched and read, for tests. */
export function forgetRemoteImages() {
  kept.clear();
  keptBytes = 0;
  inFlight.clear();
  marks.clear();
}
