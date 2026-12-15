import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
} from "@/electron-main/stores/workspace/preferences";
import { extensionOf } from "@/shared/rendered-kinds";
import {
  VIEWER_CONTENT_SECURITY_POLICY,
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

/** A viewer as it is on disk, and where its HTML and its icon are. */
interface Viewer extends ViewerInfo {
  entry: string;
  icon?: string;
}

/**
 * Whether viewers run at all: the Developer flag Viewers. Off, the workspace
 * has no viewers as far as the app goes (none offered, served, drawing
 * pictures or saving), while who turned which on stays kept for when it is on.
 */
function viewersAllowed(): boolean {
  return getWorkspaceFeatures().viewers;
}

/** Every viewer the workspace has, turned on or not; one that does not read is left out. */
export async function listViewers(): Promise<Viewer[]> {
  if (!viewersAllowed()) {
    return [];
  }
  const parent = path.join(getWorkspaceFolder(), VIEWERS_PARENT);
  const folders = await fs
    .readdir(parent, { withFileTypes: true })
    .catch(() => []);
  const enabled = new Set(enabledViewerIds());
  const editing = new Set(getWorkspacePreferences().get("viewersThatEdit"));
  const read = await Promise.all(
    folders
      .filter(
        (folder) => folder.isDirectory() && VIEWER_ID_PATTERN.test(folder.name),
      )
      .map(async ({ name: id }): Promise<undefined | Viewer> => {
        const dir = viewerDir(id);
        const manifest = await fs
          .readFile(path.join(dir, MANIFEST), "utf8")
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
        const entry = path.join(dir, ENTRY);
        const stats = await fs.stat(entry).catch(() => undefined);
        if (!stats?.isFile()) {
          return undefined;
        }
        const icon =
          parsed.data.icon === undefined
            ? undefined
            : path.join(dir, parsed.data.icon);
        const iconStats =
          icon === undefined
            ? undefined
            : await fs.stat(icon).catch(() => undefined);
        const edits = parsed.data.edits === true;
        return {
          ...(parsed.data.description === undefined
            ? {}
            : { description: parsed.data.description }),
          edits,
          enabled: enabled.has(id) && (!edits || editing.has(id)),
          entry,
          extensions: parsed.data.extensions,
          folder: [VIEWERS_PARENT, id, VIEWER_FOLDER].join("/"),
          ...(icon !== undefined && iconStats?.isFile()
            ? { icon, iconVersion: iconStats.mtimeMs }
            : {}),
          id,
          name: parsed.data.name,
          version: stats.mtimeMs,
        };
      }),
  );
  return read
    .filter((viewer) => viewer !== undefined)
    .toSorted((a, b) => a.id.localeCompare(b.id));
}

/** The viewer turned on for a file's extension, if one is. The first by id wins. */
export async function enabledViewerFor(
  hostPath: string,
): Promise<undefined | Viewer> {
  const extension = extensionOf(hostPath);
  if (extension === "" || enabledViewerIds().length === 0) {
    return undefined;
  }
  const viewers = await listViewers();
  return viewers.find(
    (viewer) => viewer.enabled && viewer.extensions.includes(extension),
  );
}

/** The viewers the person turned on in this workspace, on this computer. */
function enabledViewerIds(): string[] {
  return getWorkspacePreferences().get("viewers");
}

/**
 * Turns a viewer on or off. `edits` is whether the person was told it
 * changes the files it opens: a viewer whose manifest says so is on only
 * when they were.
 */
export function setViewerEnabled(
  id: string,
  enabled: boolean,
  edits = false,
): void {
  const preferences = getWorkspacePreferences();
  const others = enabledViewerIds().filter((entry) => entry !== id);
  preferences.set("viewers", enabled ? [...others, id] : others);
  const editing = preferences
    .get("viewersThatEdit")
    .filter((entry) => entry !== id);
  preferences.set(
    "viewersThatEdit",
    enabled && edits ? [...editing, id] : editing,
  );
}

/** The viewer `id` where it may save `hostPath`: turned on, saying it edits, and opening its type. */
export async function viewerThatSaves(
  id: string,
  hostPath: string,
): Promise<undefined | Viewer> {
  const viewer = (await listViewers()).find((each) => each.id === id);
  return viewer?.enabled &&
    viewer.edits &&
    viewer.extensions.includes(extensionOf(hostPath))
    ? viewer
    : undefined;
}

/**
 * The viewer's HTML, with the bridge at its head, served on the app scheme's
 * viewer host at `/<id>/`, and its icon at `/<id>/icon`. Only a viewer the
 * person turned on is served, and only those two files: there is no path
 * into its folder.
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
    (rest !== "" && rest !== ENTRY && rest !== VIEWER_ICON_PATH) ||
    !viewersAllowed() ||
    !enabledViewerIds().includes(decoded)
  ) {
    return new Response(null, { status: 404 });
  }
  if (rest === VIEWER_ICON_PATH) {
    return viewerIcon(decoded);
  }
  const html = await fs
    .readFile(path.join(viewerDir(decoded), ENTRY), "utf8")
    // oxlint-disable-next-line studio/no-read-error-as-missing -- served as a 404 to the frame; nothing is written back
    .catch(() => undefined);
  if (html === undefined) {
    return new Response(null, { status: 404 });
  }
  return new Response(withViewerBridge(html), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Security-Policy": VIEWER_CONTENT_SECURITY_POLICY,
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}

/** The icon a turned-on viewer's manifest names, as an SVG or PNG under the viewer's policy. */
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
      "Content-Security-Policy": VIEWER_CONTENT_SECURITY_POLICY,
      "Content-Type": icon.toLowerCase().endsWith(".svg")
        ? "image/svg+xml"
        : "image/png",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
