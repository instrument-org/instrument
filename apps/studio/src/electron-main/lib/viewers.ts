import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
} from "@/electron-main/stores/workspace/preferences";
import { extensionOf } from "@/shared/rendered-kinds";
import {
  shownViewer,
  viewerContentSecurityPolicy,
  VIEWER_ICON_PATH,
  VIEWER_ID_PATTERN,
  type ViewerInfo,
  ViewerManifestSchema,
  withViewerBridge,
} from "@/shared/viewers";
import fs from "node:fs/promises";
import path from "node:path";

import { createScopedLogger } from "./electron-logger";
import { getWorkspaceFolder } from "./get-workspace-folder";

const log = createScopedLogger("Viewers");

/**
 * Where viewers live: `Skills/<id>/viewer/`, beside the skill that knows the
 * format, holding `viewer.json`, `index.html` and the icon the manifest
 * names, if any. The one place that says so; moving viewers elsewhere is a
 * change here alone.
 */
const VIEWERS_PARENT = "Skills";
const VIEWER_FOLDER = "viewer";
const MANIFEST = "viewer.json";
const ENTRY = "index.html";

function viewerDir(id: string): string {
  return path.join(getWorkspaceFolder(), VIEWERS_PARENT, id, VIEWER_FOLDER);
}

/**
 * Where a file of a viewer's folder really is, or `undefined` where it is not
 * there or a link leads out of the folder. An agent writes the folder, so a
 * link in it must not have the app read a file the agent can't.
 */
async function ownFile(
  id: string,
  ...names: string[]
): Promise<string | undefined> {
  const real = (at: string) => fs.realpath(at).catch(() => undefined);
  const [skills, file] = await Promise.all([
    real(path.join(getWorkspaceFolder(), VIEWERS_PARENT)),
    real(path.join(viewerDir(id), ...names)),
  ]);
  return skills !== undefined &&
    file?.startsWith(path.join(skills, id, VIEWER_FOLDER) + path.sep)
    ? file
    : undefined;
}

/**
 * When the newest of the files a viewer loads was written: its HTML and the
 * scripts, styles and data beside it. `except` is left out: its manifest,
 * which is read afresh for every list, and its sample, which it may be
 * editing. So are hidden files and `node_modules`.
 */
async function newestWrite(dir: string, except: string[]): Promise<number> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => []);
  const times = await Promise.all(
    entries.map(async (entry) => {
      const at = path.join(dir, entry.name);
      if (
        entry.name.startsWith(".") ||
        entry.name === "node_modules" ||
        except.includes(at)
      ) {
        return 0;
      }
      if (entry.isDirectory()) {
        return newestWrite(at, except);
      }
      return entry.isFile()
        ? fs.stat(at).then(
            (stats) => stats.mtimeMs,
            () => 0,
          )
        : 0;
    }),
  );
  return Math.max(0, ...times);
}

/** A viewer as it is on disk, and where its HTML and its icon are. */
interface Viewer extends ViewerInfo {
  entry: string;
  icon?: string;
}

/**
 * Whether viewers run at all: the Developer flag Viewers. Off, the workspace
 * has no viewers as far as the app goes (none served, drawing pictures or
 * saving), while what the person picked in View With stays kept for when it is on.
 */
function viewersAllowed(): boolean {
  return getWorkspaceFeatures().viewers;
}

/** Every viewer the workspace has; one that does not read is left out. */
export async function listViewers(): Promise<Viewer[]> {
  if (!viewersAllowed()) {
    return [];
  }
  const parent = path.join(getWorkspaceFolder(), VIEWERS_PARENT);
  const folders = await fs
    .readdir(parent, { withFileTypes: true })
    .catch(() => []);
  const read = await Promise.all(
    folders
      .filter(
        (folder) => folder.isDirectory() && VIEWER_ID_PATTERN.test(folder.name),
      )
      .map(async ({ name: id }): Promise<undefined | Viewer> => {
        const dir = viewerDir(id);
        const manifestFile = await ownFile(id, MANIFEST);
        const manifest =
          manifestFile === undefined
            ? undefined
            : await fs
                .readFile(manifestFile, "utf8")
                // oxlint-disable-next-line studio/no-read-error-as-missing -- a viewer whose manifest won't read is left out of the list; nothing is written back
                .catch(() => undefined);
        if (manifest === undefined) {
          return undefined;
        }
        let parsed;
        try {
          parsed = ViewerManifestSchema.safeParse(JSON.parse(manifest));
        } catch {
          parsed = undefined;
        }
        if (!parsed?.success) {
          log.warn(`${id}/${VIEWER_FOLDER}/${MANIFEST} does not read`);
          return undefined;
        }
        const entry = await ownFile(id, ENTRY);
        const stats =
          entry === undefined
            ? undefined
            : await fs.stat(entry).catch(() => undefined);
        if (entry === undefined || !stats?.isFile()) {
          return undefined;
        }
        const icon =
          parsed.data.icon === undefined
            ? undefined
            : await ownFile(id, parsed.data.icon);
        const iconStats =
          icon === undefined
            ? undefined
            : await fs.stat(icon).catch(() => undefined);
        const sample =
          parsed.data.sample === undefined
            ? undefined
            : path.join(dir, parsed.data.sample);
        const sampleStats =
          sample === undefined
            ? undefined
            : await fs.stat(sample).catch(() => undefined);
        return {
          ...(parsed.data.description === undefined
            ? {}
            : { description: parsed.data.description }),
          edits: parsed.data.edits === true,
          entry,
          extensions: parsed.data.extensions,
          folder: [VIEWERS_PARENT, id, VIEWER_FOLDER].join("/"),
          ...(icon !== undefined && iconStats?.isFile()
            ? { icon, iconVersion: iconStats.mtimeMs }
            : {}),
          id,
          name: parsed.data.name,
          ...(sample !== undefined && sampleStats?.isFile() ? { sample } : {}),
          version: await newestWrite(dir, [
            path.join(dir, MANIFEST),
            ...(sample === undefined ? [] : [sample]),
          ]),
        };
      }),
  );
  return read
    .filter((viewer) => viewer !== undefined)
    .toSorted((a, b) => a.id.localeCompare(b.id));
}

/** The viewer a file is shown with, if any: the type's pick in View With, or its first viewer. */
export async function viewerFor(hostPath: string): Promise<undefined | Viewer> {
  const extension = extensionOf(hostPath);
  return shownViewer(
    await listViewers(),
    extension,
    viewerChoices()[extension],
  );
}

/** What each type is shown with, where the person picked from View With, in this workspace on this computer. */
export function viewerChoices(): Record<string, string> {
  return getWorkspacePreferences().get("viewerChoices");
}

/** Shows every file of `extension` with `view`: a viewer's id, or `BUILT_IN_VIEW`. */
export function chooseViewer(extension: string, view: string): void {
  getWorkspacePreferences().set("viewerChoices", {
    ...viewerChoices(),
    [extension]: view,
  });
}

/** The viewer `id` where it may save `hostPath`: saying it edits, and opening its type. */
export async function viewerThatSaves(
  id: string,
  hostPath: string,
): Promise<undefined | Viewer> {
  const viewer = (await listViewers()).find((each) => each.id === id);
  return viewer?.edits && viewer.extensions.includes(extensionOf(hostPath))
    ? viewer
    : undefined;
}

/**
 * A viewer, served on the app scheme's viewer host under `/<id>/`: its HTML
 * with the bridge at its head at `/<id>/`, its icon at `/<id>/icon`, and
 * every other file of its folder, read-only, at its path in the folder.
 * Nothing is served while the Developer flag Viewers is off.
 */
export async function handleViewerRequest({
  request,
  url,
}: {
  request: Request;
  url: URL;
}): Promise<Response> {
  const [, id, rest] =
    /^\/([^/]+)\/(.*)$/.exec(url.pathname) ?? ([] as string[]);
  const decoded = id === undefined ? undefined : decodeURIComponent(id);
  if (
    request.method !== "GET" ||
    decoded === undefined ||
    !VIEWER_ID_PATTERN.test(decoded) ||
    rest === undefined ||
    !viewersAllowed()
  ) {
    return new Response(null, { status: 404 });
  }
  if (rest === VIEWER_ICON_PATH) {
    return viewerIcon(decoded);
  }
  if (rest !== "" && rest !== ENTRY) {
    return viewerFolderFile(decoded, rest, request);
  }
  const entry = await ownFile(decoded, ENTRY);
  const html =
    entry === undefined
      ? undefined
      : await fs
          .readFile(entry, "utf8")
          // oxlint-disable-next-line studio/no-read-error-as-missing -- served as a 404 to the frame; nothing is written back
          .catch(() => undefined);
  if (html === undefined) {
    return new Response(null, { status: 404 });
  }
  return new Response(withViewerBridge(html), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Security-Policy": viewerContentSecurityPolicy(decoded),
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}

/** The types the files a viewer loads from its folder are served as; anything else is bytes. */
const FOLDER_FILE_TYPES: Record<string, string> = {
  css: "text/css; charset=utf-8",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript; charset=utf-8",
  json: "application/json",
  mjs: "text/javascript; charset=utf-8",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain; charset=utf-8",
  wasm: "application/wasm",
  webp: "image/webp",
  woff2: "font/woff2",
};

/**
 * A file of a viewer's own folder, read-only, for its HTML to load: never
 * one above the folder, one a link leads out to, or a hidden one. The viewer's frame has an opaque
 * origin, which a request names as `null`, so its fetch of one is
 * cross-origin: that origin alone is let read it.
 */
async function viewerFolderFile(
  id: string,
  rest: string,
  request: Request,
): Promise<Response> {
  const names = rest.split("/").map((name) => decodeURIComponent(name));
  if (
    names.some(
      (name) =>
        name === "" ||
        name.startsWith(".") ||
        name.includes("/") ||
        name.includes("\\"),
    )
  ) {
    return new Response(null, { status: 404 });
  }
  const file = await ownFile(id, ...names);
  const bytes =
    file === undefined
      ? undefined
      : await fs
          .readFile(file)
          // oxlint-disable-next-line studio/no-read-error-as-missing -- served as a 404 to the viewer; nothing is written back
          .catch(() => undefined);
  if (file === undefined || bytes === undefined) {
    return new Response(null, { status: 404 });
  }
  return new Response(bytes, {
    headers: {
      ...(request.headers.get("Origin") === "null"
        ? { "Access-Control-Allow-Origin": "null" }
        : {}),
      "Cache-Control": "no-store",
      "Content-Security-Policy": viewerContentSecurityPolicy(id),
      "Content-Type":
        FOLDER_FILE_TYPES[extensionOf(file)] ?? "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** The icon a viewer's manifest names, as an SVG or PNG under the viewer's policy. */
async function viewerIcon(id: string): Promise<Response> {
  const icon = (await listViewers()).find((viewer) => viewer.id === id)?.icon;
  const bytes =
    icon === undefined
      ? undefined
      : await fs
          .readFile(icon)
          // oxlint-disable-next-line studio/no-read-error-as-missing -- served as a 404, so the file's own icon shows; nothing is written back
          .catch(() => undefined);
  if (icon === undefined || bytes === undefined) {
    return new Response(null, { status: 404 });
  }
  return new Response(bytes, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Security-Policy": viewerContentSecurityPolicy(id),
      "Content-Type": icon.toLowerCase().endsWith(".svg")
        ? "image/svg+xml"
        : "image/png",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
