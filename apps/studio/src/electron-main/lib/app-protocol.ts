import { capturePath, captureThumbnail } from "@/electron-main/lib/captures";
import { isDeveloperMode } from "@/electron-main/stores/workspace/preferences";
import { CAPTURE_NAME_PATTERN, CAPTURES_HOST } from "@/shared/captures";
import {
  ACCOUNT_PICTURE_HOST,
  DIRECTORY_ICON_HOST,
  MAC_APP_ICON_HOST,
  OWN_APP_ICON_HOST,
  PUBLIC_PICTURE_HOST,
} from "@instrument-org/shared/app-icon";
import {
  pictureBytes,
  TAB_PICTURE_HOST,
} from "@/electron-main/windows/tab-pictures";
import { READING_HOST } from "@/shared/listen";
import { LIVE_PAGE_HOST } from "@/shared/live-page";
import { APP_PROTOCOL } from "@instrument-org/shared";
import {
  app,
  type NativeImage,
  nativeImage,
  net,
  type Session,
} from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { handleLivePageRequest } from "./live-page-frame";
import { keepPageIcon, recordedPageIcon } from "./page-icons";
import { requestSignals } from "./request-signals";
import { getResourcePath } from "./resource-path";
import {
  type Deps as SiteIconDeps,
  pageIconFor,
  siteIconFor,
  siteMarkFor,
  siteServedIconFor,
} from "./site-icons";
import {
  RENDERER_DOCUMENT_POLICY,
  RENDERER_HOST,
  rendererDir,
} from "./renderer-host";

export const FILE_OPEN_ICON_HOST = "file-open-icon";
const PAGE_ICON_HOST = "page-icon";
export const SITE_ICON_HOST = "site-icon";
// The document viewers load their wasm engines from here rather than from the
// renderer's bundle (see `client/lib/document-viewers.ts`).
const VENDOR_HOST = "vendor";
const ICON_SIZE = 64;
const ICON_FILENAME_PATTERN = /^[a-f0-9]{64}\.(?:png|svg)$/;
// Deliberately narrow: these paths come from the renderer, and the only ones
// that need to work are the payloads copied in at build time. Every dot has to
// be followed by more of the segment, which is what makes `..` unspellable, so
// nothing here can climb out of the vendor directory.
const VENDOR_PATH_PATTERN = /^[\w-]+(?:\.[\w-]+)*(?:\/[\w-]+(?:\.[\w-]+)*)*$/;
// Doubles as the allowlist of servable kinds: a path whose extension is not
// here is a 404, so the license files sitting beside the binaries stay
// unreachable.
const VENDOR_CONTENT_TYPES: Record<string, string> = {
  ".wasm": "application/wasm",
};
// What the renderer build emits, typed: module scripts are refused without a
// JavaScript type. Doubles as the allowlist, as the vendor host's does.
const RENDERER_CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css",
  ".html": "text/html",
  ".js": "text/javascript",
  ".json": "application/json",
  ".map": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};
const IMMUTABLE_CACHE_SECONDS = 365 * 24 * 60 * 60;

/**
 * Serve `app:` on a session. The default session and the workspace's app
 * session each need it: protocol handlers belong to a session, not to the app.
 * The handlers that read the workspace (app icons, the person's files)
 * are imported on their first request, since the first window is made on the
 * app session before the workspace loads, and no page asks for either until
 * then.
 */
export function registerAppProtocol(ses: Session) {
  const withSignal = requestSignals(ses, [`${APP_PROTOCOL}://*/*`]);
  ses.protocol.handle(APP_PROTOCOL, async (request) => {
    const url = new URL(request.url);
    switch (url.hostname) {
      case ACCOUNT_PICTURE_HOST:
      case MAC_APP_ICON_HOST:
      case OWN_APP_ICON_HOST:
      case PUBLIC_PICTURE_HOST: {
        return handleAppIconRequest({ request, url });
      }
      case CAPTURES_HOST: {
        return handleCaptureRequest({ request, url });
      }
      case DIRECTORY_ICON_HOST: {
        const { handleDirectoryIconRequest } =
          await import("./directory-icons");
        return handleDirectoryIconRequest({ request, url });
      }
      case RENDERER_HOST: {
        return handleRendererRequest({ request, url });
      }
      case FILE_OPEN_ICON_HOST: {
        return handleFileOpenIconRequest({ request, url });
      }
      case TAB_PICTURE_HOST: {
        return handleTabPictureRequest({ request, url });
      }
      case LIVE_PAGE_HOST: {
        return handleLivePageRequest({ request, url });
      }
      case PAGE_ICON_HOST: {
        return handlePageIconRequest({ request, url });
      }
      case READING_HOST: {
        const { serveReading } = await import("./listen");
        return serveReading({ request, url });
      }
      case SITE_ICON_HOST: {
        return handleSiteIconRequest({ request, url });
      }
      case VENDOR_HOST: {
        return handleVendorRequest({ request, url });
      }
      default: {
        // The person's file channel, whose host carries a per-launch token.
        return withSignal(request, async (signaled) => {
          const { handleComputerFileRequest, isComputerFileHost } =
            await import("./computer-files");
          return isComputerFileHost(url.hostname)
            ? handleComputerFileRequest(signaled)
            : new Response(null, { status: 404 });
        });
      }
    }
  });
}

/**
 * A developer capture's picture, for the window's thumbnails and editor:
 * only in developer mode, and only a name the captures folder holds. Readable
 * across origins so the editor's canvas can export what it drew from it.
 */
async function handleCaptureRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  const name = decodeURIComponent(url.pathname.slice(1));
  if (
    request.method !== "GET" ||
    !isDeveloperMode() ||
    !CAPTURE_NAME_PATTERN.test(name)
  ) {
    return new Response(null, { status: 404 });
  }
  try {
    const small = url.searchParams.get("size") === "thumb";
    return new Response(
      small
        ? new Uint8Array(await captureThumbnail(name))
        : await fs.readFile(capturePath(name)),
      {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
          "Content-Type": small ? "image/jpeg" : "image/png",
        },
      },
    );
  } catch {
    return new Response(null, { status: 404 });
  }
}

/**
 * A picture of a tab, its page or a group. Its name says when it was taken, and a
 * new picture is a new name, so one served never changes.
 */
async function handleTabPictureRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  const jpeg =
    request.method === "GET"
      ? await pictureBytes(url.pathname.slice(1))
      : undefined;
  return jpeg
    ? new Response(new Uint8Array(jpeg), {
        headers: {
          "Cache-Control": `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`,
          "Content-Type": "image/jpeg",
        },
      })
    : new Response(null, { status: 404 });
}

/** Where site icons are kept, and the network they are fetched over. */
export function siteIconDeps(): SiteIconDeps {
  return {
    dir: path.join(app.getPath("userData"), "site-icons"),
    fetch: (target, init) => net.fetch(target, init),
    now: Date.now,
    resolveHost: async (host) => {
      const { endpoints } = await net.resolveHost(host);
      return endpoints.map(({ address }) => address);
    },
  };
}

export async function storeFileOpenIcon(base64: string, size = ICON_SIZE) {
  if (!base64) {
    return null;
  }
  const image = nativeImage.createFromBuffer(Buffer.from(base64, "base64"));
  if (image.isEmpty()) {
    return null;
  }
  return storePng(image.resize({ height: size, width: size }).toPNG());
}

export async function storeFileOpenNativeImage(image: NativeImage) {
  if (image.isEmpty()) {
    return null;
  }
  return storePng(
    image.resize({ height: ICON_SIZE, width: ICON_SIZE }).toPNG(),
  );
}

/**
 * An app icon that exists only as SVG, which nativeImage cannot decode (most
 * GNOME apps ship no PNG). Kept as it is and served as SVG; the renderer only
 * ever draws it as an image, where an SVG's scripts do not run.
 */
export async function storeFileOpenSvgIcon(svg: Buffer) {
  return svg.length === 0 ? null : storeIcon(svg, "svg");
}

/** A stored app icon's bytes by its file name; undefined for a name no icon is stored under. */
export async function readFileOpenIcon(
  filename: string,
): Promise<Buffer | undefined> {
  if (!ICON_FILENAME_PATTERN.test(filename)) {
    return undefined;
  }
  return fs
    .readFile(path.join(iconDirectory(), filename))
    .catch(() => undefined);
}

/**
 * An app's icon or an account's picture by the address it is named by
 * (`drawnFrom`), served with the bytes it is drawn from now.
 */
async function handleAppIconRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  const { drawnFrom } = await import("./app-icons");
  const drawn =
    request.method === "GET" ? await drawnFrom(url.href) : undefined;
  if (drawn === undefined) {
    return new Response(null, { status: 404 });
  }
  const at = { request, url: new URL(drawn) };
  const { handleDirectoryIconRequest } = await import("./directory-icons");
  const response = await (at.url.hostname === DIRECTORY_ICON_HOST
    ? handleDirectoryIconRequest(at)
    : handleFileOpenIconRequest(at));
  // The same address may be drawn from other bytes later: a Mac app updated,
  // or one drawn as its stand-in until its own icon can be had.
  response.headers.set("Cache-Control", "no-cache");
  return response;
}

async function handleFileOpenIconRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  const filename = url.pathname.slice(1);
  if (request.method !== "GET" || !ICON_FILENAME_PATTERN.test(filename)) {
    return new Response(null, { status: 404 });
  }

  try {
    const icon = await fs.readFile(path.join(iconDirectory(), filename));
    return new Response(icon, {
      headers: {
        // The URL hashes the response bytes, so changed icons get a new URL.
        // This finite lifetime only bounds retention of unchanged content.
        "Cache-Control": `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`,
        ...(filename.endsWith(".svg")
          ? {
              "Content-Security-Policy":
                "default-src 'none'; style-src 'unsafe-inline'",
              "Content-Type": "image/svg+xml",
            }
          : { "Content-Type": "image/png" }),
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

/**
 * The icon a browser tab's page named for itself (`?icon=`), for the page it
 * is on (`?page=`), which the renderer's own `img-src` would refuse to load
 * from the web. A 404 is an icon that could not be had; the renderer draws
 * the site's icon then, and asks with `?again=` once the page loads again.
 */
async function handlePageIconRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  const iconUrl = url.searchParams.get("icon");
  const pageUrl = url.searchParams.get("page");
  const icon =
    request.method === "GET" && iconUrl && pageUrl
      ? await pageIconFor(
          { iconUrl, isAgain: url.searchParams.has("again"), pageUrl },
          siteIconDeps(),
        )
      : undefined;
  if (!icon || !iconUrl) {
    return new Response(null, { status: 404 });
  }
  keepPageIcon(iconUrl, icon, Date.now());
  return new Response(new Uint8Array(icon.bytes), {
    headers: {
      // The renderer compares an icon's pixels with another copy of it
      // (`sharper-icon.ts`), which a canvas allows only from an image
      // loaded with CORS.
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-cache",
      // An icon is a site's own file, and draws itself and nothing else.
      "Content-Security-Policy":
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
      "Content-Type": icon.type,
    },
  });
}

/**
 * A site's icon by host, from the copy kept on disk (see `site-icons.ts`). A
 * 404 is the site having none; a 503 is a request that could not
 * be made, which the renderer must not take as an answer about the site.
 * With `?page=`, the icon that page of the site named on its last visit here
 * comes first (`page-icons.ts`).
 */
async function handleSiteIconRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  if (request.method !== "GET") {
    return new Response(null, { status: 404 });
  }
  const host = decodeURIComponent(url.pathname.slice(1)).toLowerCase();
  const theme = url.searchParams.get("theme") === "dark" ? "dark" : "light";
  try {
    const variant = url.searchParams.get("variant");
    const pageUrl = url.searchParams.get("page");
    const icon =
      variant === "mark"
        ? await siteMarkFor(host, theme, siteIconDeps())
        : variant === "served"
          ? await siteServedIconFor(host, theme, siteIconDeps())
          : ((pageUrl
              ? await recordedPageIcon({ host, pageUrl }, siteIconDeps())
              : undefined) ?? (await siteIconFor(host, theme, siteIconDeps())));
    if (!icon) {
      return new Response(null, { status: 404 });
    }
    return new Response(new Uint8Array(icon.bytes), {
      // The disk copy is the cache; the page's own memory of an image covers a
      // row drawn twice, and a new launch reads the disk again.
      headers: {
        // As the page icon's: the renderer compares its pixels.
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-cache",
        // An icon is a site's own file, and draws itself and nothing else.
        "Content-Security-Policy":
          "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
        "Content-Type": icon.type,
      },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}

/**
 * The built renderer's own files, which makes `<scheme>://app` the origin the
 * app's windows load from. Chromium keeps V8's compiled code for a page's
 * scripts (the session's `Code Cache`) only for http(s) and the custom schemes
 * registered with `codeCache`, so a renderer loaded from `file://` parses and
 * compiles its whole bundle again on every launch.
 */
async function handleRendererRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  if (request.method !== "GET") {
    return new Response(null, { status: 404 });
  }
  const root = rendererDir();
  let file: string;
  try {
    file = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
  } catch {
    return new Response(null, { status: 404 });
  }
  if (!file.startsWith(`${root}${path.sep}`)) {
    return new Response(null, { status: 404 });
  }
  const contentType = RENDERER_CONTENT_TYPES[path.extname(file)];
  if (!contentType) {
    return new Response(null, { status: 404 });
  }
  try {
    return new Response(await fs.readFile(file), {
      headers: {
        "Content-Type": contentType,
        ...(contentType.startsWith("text/html") && RENDERER_DOCUMENT_POLICY),
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function handleVendorRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}) {
  const assetPath = url.pathname.slice(1);
  const contentType = VENDOR_CONTENT_TYPES[path.extname(assetPath)];
  if (
    request.method !== "GET" ||
    !VENDOR_PATH_PATTERN.test(assetPath) ||
    !contentType
  ) {
    return new Response(null, { status: 404 });
  }

  try {
    const asset = await fs.readFile(getResourcePath(VENDOR_HOST, assetPath));
    return new Response(asset, {
      headers: {
        // The renderer's own origin is another host of this scheme (or the dev
        // server), so every request here is cross-origin and `fetch()` would
        // fail CORS without this. The bytes ship with the app and the
        // scheme is only reachable from the app's own web contents.
        "Access-Control-Allow-Origin": "*",
        // These ship with the app build, so they only change when the app
        // itself is replaced and the renderer is reloaded from scratch.
        "Cache-Control": `public, max-age=${IMMUTABLE_CACHE_SECONDS}, immutable`,
        "Content-Type": contentType,
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

// Icons are content-addressed and tiny (one 64px PNG per distinct app icon on
// the machine), shared across every file type that resolves to that app, so the
// store stays small in practice and is intentionally never evicted.
function iconDirectory() {
  return path.join(app.getPath("userData"), "file-open-icons");
}

// Makes concurrent temp writes of the same icon collision-free within the
// process; a leftover `.tmp` from a crash is harmless and never served.
let tempFileCounter = 0;

async function storeIcon(png: Buffer, extension: "png" | "svg") {
  const digest = createHash("sha256").update(png).digest("hex");
  const filename = `${digest}.${extension}`;
  const iconPath = path.join(iconDirectory(), filename);
  try {
    // Content addressing means an existing file already holds these exact bytes.
    await fs.access(iconPath);
  } catch {
    try {
      await fs.mkdir(iconDirectory(), { recursive: true });
      // Write to a temp path then rename so a crash mid-write, or two writers
      // racing on the same icon, can't leave a torn file at the served path.
      // Rename is atomic within a directory.
      const tempPath = path.join(
        iconDirectory(),
        `${digest}.${tempFileCounter++}.tmp`,
      );
      await fs.writeFile(tempPath, png);
      await fs.rename(tempPath, iconPath);
    } catch {
      return null;
    }
  }
  return `${APP_PROTOCOL}://${FILE_OPEN_ICON_HOST}/${filename}`;
}

export async function storePng(png: Buffer) {
  return storeIcon(png, "png");
}
