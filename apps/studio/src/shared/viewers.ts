import { APP_PROTOCOL } from "@instrument-org/shared";
import { z } from "zod";

/**
 * Viewers an agent writes: one self-contained HTML file that draws a file
 * type the app has no view of, on unless the person turned it off, and
 * drawn in a file tab's viewer area (`extension-viewer.tsx`) and in the
 * pictures of the file's cards (`rendered-pictures.ts`).
 *
 * Each lives in a folder of its own beside a skill (`viewers.ts` in the
 * main process says where), as a `viewer.json` naming it and the extensions
 * it opens, an `index.html`, and the icon its files wear, where it names one.
 * The app serves those files and nothing else of the folder, on its own
 * scheme's viewer host, the HTML framed sandboxed with scripts alone, so its
 * origin is opaque and the policy it is served with keeps it off the network.
 * It reaches the file it draws only through the bridge below, and writes it
 * only where its manifest says it edits: through the bridge's save, which writes nothing but the file it was
 * handed, and only while that is still the version it was handed
 * (`viewer-saves.ts`).
 */

/** The manifest, `viewer.json`. Kept plain so it can follow a published shape later. */
export const ViewerManifestSchema = z.object({
  description: z.string().optional(),
  /** Whether it changes the files it opens, through the bridge's `save`. */
  edits: z.boolean().optional().catch(undefined),
  /** Extensions it opens, without the dot: `["px"]`. */
  extensions: z
    .array(
      z
        .string()
        .transform((extension) => extension.replace(/^\./, "").toLowerCase()),
    )
    .min(1),
  /**
   * An SVG or PNG in the viewer's folder that its files wear wherever the app
   * draws a file's type: `"icon.svg"`. One that names anything else is left out.
   */
  icon: z
    .string()
    .regex(/^[^./\\][^/\\]*\.(?:png|svg)$/i)
    .optional()
    .catch(undefined),
  name: z.string().min(1),
  /**
   * A file in the viewer's folder it opens, for the viewer's page to show
   * it at work: `"sample.px"`. One that names anything else is left out.
   */
  sample: z
    .string()
    .regex(/^[^./\\][^/\\]*$/)
    .optional()
    .catch(undefined),
});

/** A viewer the workspace has, as the window lists it. */
export interface ViewerInfo {
  description?: string;
  /** Whether its manifest says it changes the files it opens. */
  edits: boolean;
  extensions: string[];
  /** Its folder, from the workspace's top: `Skills/pixquare/viewer`. */
  folder: string;
  /** When its icon was last written, where its manifest names one that is there. */
  iconVersion?: number;
  /** Its skill's folder name, which is how it is named everywhere else. */
  id: string;
  name: string;
  /** Where its sample file is on this computer, where its manifest names one that is there. */
  sample?: string;
  /** When its HTML was last written, so a frame of an older one loads again. */
  version: number;
}

/** A type's pick in View With that shows its files without a viewer. */
export const BUILT_IN_VIEW = "built-in";

/**
 * The viewer a file of `extension` is shown with: the one picked for the
 * type in View With (`choice`, a viewer's id or {@link BUILT_IN_VIEW}), or
 * the first by id that opens it. The window and the main process both
 * pick with this, so a file's tab, icon and picture agree.
 */
export function shownViewer<V extends Pick<ViewerInfo, "extensions" | "id">>(
  viewers: readonly V[],
  extension: string,
  choice: string | undefined,
): undefined | V {
  if (extension === "" || choice === BUILT_IN_VIEW) {
    return undefined;
  }
  const on = viewers.filter((viewer) => viewer.extensions.includes(extension));
  return on.find((viewer) => viewer.id === choice) ?? on[0];
}

/** The host on the app's scheme a viewer's HTML is served from. */
export const VIEWER_HOST = "viewer";

/** A viewer's id: a folder name, never a path. */
export const VIEWER_ID_PATTERN = /^[^./\\][^/\\]*$/;

/** How long a viewer has to say it has drawn before the area goes back to the app. */
export const VIEWER_READY_MS = 3000;

/** Where a viewer's frame loads from. */
export function viewerFrameUrl({
  id,
  mode,
  theme,
  version,
}: {
  id: string;
  mode: ViewerMode;
  theme: "dark" | "light";
  version: number;
}) {
  return `${APP_PROTOCOL}://${VIEWER_HOST}/${encodeURIComponent(id)}/?mode=${mode}&theme=${theme}&v=${String(version)}`;
}

/** The path on the viewer host its icon is served at, whatever the file is named. */
export const VIEWER_ICON_PATH = "icon";

/** Where a viewer's icon loads from. */
export function viewerIconUrl({
  id,
  version,
}: {
  id: string;
  version: number;
}) {
  return `${APP_PROTOCOL}://${VIEWER_HOST}/${encodeURIComponent(id)}/${VIEWER_ICON_PATH}?v=${String(version)}`;
}

/** Whether the viewer is drawing a file tab or a card's picture. */
type ViewerMode = "tab" | "thumbnail";

/** The theme a viewer is drawn in: the app's tokens, under their own names. */
export const VIEWER_THEME_TOKENS = {
  "--accent": "--accent",
  "--accent-foreground": "--accent-foreground",
  "--background": "--background",
  "--border": "--border",
  "--card": "--card",
  "--card-foreground": "--card-foreground",
  "--destructive": "--destructive",
  "--font-mono": "--font-mono",
  "--font-sans": "--font-sans",
  "--foreground": "--foreground",
  "--muted": "--muted",
  "--muted-foreground": "--muted-foreground",
  "--primary": "--primary",
  "--primary-foreground": "--primary-foreground",
  "--ring": "--ring",
} as const;

/** What the host tells a viewer about where it is drawn. */
export interface ViewerHostContext {
  displayMode: ViewerMode;
  styles: { variables: Record<string, string> };
  theme: "dark" | "light";
}

/**
 * The file a viewer draws: its name, its bytes, when it was written, and
 * the SHA-256 of its bytes in hex, which a save names as the version it
 * changes.
 */
export interface ViewerFilePayload {
  bytes: Uint8Array;
  hash: string;
  modified?: number;
  name: string;
}

/** What a viewer's save wrote: the new version's hash and when it was written. */
export interface ViewerSaveResult {
  hash: string;
  modified: number;
}

/** Why a save was refused, on the error the bridge's `save` rejects with as `reason`. */
export type ViewerSaveRefusalReason = "changed" | "failed" | "not-allowed";

/**
 * The bridge's script, put at the head of every viewer's HTML. It gives the
 * viewer `window.instrument`:
 *
 * - `file()`: the file, `{ name, bytes, modified, hash }`.
 * - `ready()`: it has drawn; the app stops waiting.
 * - `on("file", fn)`: the file was written; `fn` gets it again.
 * - `on("theme", fn)`: the app's theme changed; the tokens are already set.
 * - `mode`: `"tab"` or `"thumbnail"`.
 * - `canSave`: whether `save` may write, known once `file()` resolves: a
 *   viewer whose manifest says it edits, drawn in a tab.
 * - `save(bytes, file)`: writes `bytes` over the file, where `file` is the
 *   one the edit started from (or its `hash`). Resolves `{ hash, modified }`,
 *   the version now on disk, which the next save names; rejects with an
 *   error whose `reason` is `"changed"` when the file was written since,
 *   so the viewer can offer to open it again.
 * - `bar.set(controls)`: the viewer's controls in the app's bar over it
 *   (`viewer-bar.ts`), replacing the last set. Resolves `{ refused }`, each
 *   control or key the bar left out and why. A control's `key` works while
 *   the viewer has the keyboard; a key with no modifier is left to a field
 *   that has the caret.
 * - `ask(text, { quote })`: types `text` into the chat box beside the
 *   file, after `quote` as a quotation where one is given (a selection, a
 *   layer's name), for the person to send. Nothing is sent.
 * - `worker(path, options)`: a `Worker` running a script in the viewer's
 *   folder (`"decode.js"`), by way of a `blob:` URL, since a frame with an
 *   opaque origin can't start one from its folder's URL. Its own imports
 *   go by full URL (`instrument.folder + "lib.js"`).
 * - `folder`: the URL of the viewer's folder, which its files load from.
 * - `on("bar", fn)`: a control was pressed, or its key: `fn` gets
 *   `{ id, value }`, `value` a toggle's new state or the segment picked.
 *   The bar draws what the last `bar.set` said, so the viewer sets it again
 *   to show the change.
 *
 * Underneath it speaks JSON-RPC 2.0 the way an MCP Apps view does: it asks
 * `ui/initialize` and sets the `hostContext`'s style variables on its root,
 * hears `ui/notifications/host-context-changed`, and sends
 * `ui/notifications/initialized` for `ready()`. The file is this app's
 * addition: `ui/file` asks for it and `ui/notifications/file` brings a new
 * version, `ui/save` writes it (`{ bytes, base }`, `base` the hash it
 * changes; offered as `hostCapabilities.save`), `ui/ask` types into the
 * chat box beside (`{ text, quote }`), `ui/bar` sets the bar
 * (`{ controls }`, answered `{ keys, refused }`) and
 * `ui/notifications/bar` brings a press, and `ui/notifications/error`
 * reports an error the viewer threw.
 *
 * In a tab it talks over a port the window hands it once it loads. In the
 * window that photographs cards there is no window around it, so that
 * window sets `__instrumentViewerHost` (the context and the file) before the
 * HTML is written and reads `__instrumentViewerResult` back.
 */
const VIEWER_BRIDGE_SCRIPT = String.raw`(() => {
  const root = document.documentElement;
  const local = window.__instrumentViewerHost;
  const query = new URLSearchParams(location.search);
  const mode = local ? "thumbnail" : query.get("mode") === "thumbnail" ? "thumbnail" : "tab";
  const firstTheme = local ? local.context.theme : query.get("theme") === "dark" ? "dark" : "light";
  const listeners = { bar: [], file: [], theme: [] };
  const isMac = /Mac/.test(navigator.platform);
  let barControls = [];
  let barKeys = [];
  const pending = new Map();
  const queue = [];
  let port;
  let nextId = 1;
  let isReady = false;
  let context = local ? local.context : undefined;
  let capabilities = {};
  const applyContext = (next) => {
    context = next;
    root.style.colorScheme = next.theme;
    root.dataset.theme = next.theme;
    for (const [name, value] of Object.entries(next.styles.variables)) {
      root.style.setProperty(name, value);
    }
  };
  root.style.colorScheme = firstTheme;
  root.dataset.theme = firstTheme;
  if (local) applyContext(local.context);
  const settle = (result) => {
    if (local && !window.__instrumentViewerResult) window.__instrumentViewerResult = result;
  };
  const send = (message) => {
    if (local) return;
    if (port) port.postMessage(message);
    else queue.push(message);
  };
  const notify = (method, params) => send({ jsonrpc: "2.0", method, params });
  const request = (method, params) => {
    if (local) {
      if (method === "ui/file") return Promise.resolve(local.file);
      if (method === "ui/initialize") return Promise.resolve({ hostContext: local.context });
      return Promise.reject(new Error("Unknown method " + method));
    }
    return new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { reject, resolve });
      send({ id, jsonrpc: "2.0", method, params });
    });
  };
  const emit = (name, value) => {
    for (const listener of listeners[name]) {
      try { listener(value); } catch (error) { reportError(error); }
    }
  };
  const reportError = (error) => {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error && error.stack ? error.stack : undefined;
    if (local) settle({ error: message });
    else notify("ui/notifications/error", { message, stack });
  };
  addEventListener("error", (event) => {
    reportError(event.error ?? event.message);
  });
  addEventListener("unhandledrejection", (event) => {
    reportError(event.reason);
  });
  if (!local) {
    addEventListener("message", function take(event) {
      if (port || event.source !== parent || !event.ports[0]) return;
      removeEventListener("message", take);
      port = event.ports[0];
      port.onmessage = ({ data }) => {
        if (!data || data.jsonrpc !== "2.0") return;
        if (data.id !== undefined && pending.has(data.id)) {
          const { reject, resolve } = pending.get(data.id);
          pending.delete(data.id);
          if (data.error) {
            const error = new Error(data.error.message);
            if (data.error.data && data.error.data.reason) error.reason = data.error.data.reason;
            reject(error);
          } else resolve(data.result);
          return;
        }
        if (data.method === "ui/notifications/host-context-changed") {
          applyContext(data.params);
          emit("theme", data.params);
        } else if (data.method === "ui/notifications/file") {
          emit("file", data.params);
        } else if (data.method === "ui/notifications/bar") {
          emit("bar", data.params);
        }
      };
      for (const message of queue.splice(0)) port.postMessage(message);
    });
  }
  const KEY_NAMES = { " ": "space", arrowdown: "down", arrowleft: "left", arrowright: "right", arrowup: "up", esc: "escape" };
  const chordOf = (event) => {
    const code = event.code || "";
    const lower = event.key.toLowerCase();
    const name = /^Key[A-Z]$/.test(code) ? code.slice(3).toLowerCase() : /^Digit\d$/.test(code) ? code.slice(5) : KEY_NAMES[lower] || lower;
    const parts = [];
    if (event.altKey) parts.push("alt");
    if (isMac && event.ctrlKey) parts.push("ctrl");
    if (isMac ? event.metaKey : event.ctrlKey) parts.push("mod");
    if (event.shiftKey) parts.push("shift");
    parts.push(name);
    return parts.join("+");
  };
  const isField = (target) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName));
  addEventListener("keydown", (event) => {
    if (!barKeys.length || event.repeat) return;
    const chord = chordOf(event);
    const bound = barKeys.find((each) => each.chord === chord);
    if (!bound) return;
    if (!chord.includes("+") && isField(event.target)) return;
    const control = barControls.find((each) => each.id === bound.id);
    if (!control || control.disabled) return;
    event.preventDefault();
    const value = control.kind === "toggle" ? !control.pressed : bound.value;
    emit("bar", value === undefined ? { id: control.id } : { id: control.id, value });
  }, true);
  const initialized = request("ui/initialize", {
    appCapabilities: {},
    appInfo: { name: document.title || "viewer" },
    protocolVersion: "2026-01-26",
  }).then((result) => {
    if (result && result.hostContext) applyContext(result.hostContext);
    if (result && result.hostCapabilities) capabilities = result.hostCapabilities;
  });
  window.instrument = Object.freeze({
    file: () => initialized.then(() => request("ui/file", {})),
    mode,
    on: (name, listener) => {
      if (listeners[name]) listeners[name].push(listener);
    },
    ready: () => {
      if (isReady) return;
      isReady = true;
      if (local) settle({ ready: true });
      else notify("ui/notifications/initialized", {});
    },
    get theme() {
      return context ? context.theme : firstTheme;
    },
    ask: (text, options) => {
      const quote = options && typeof options.quote === "string" ? options.quote : undefined;
      if (typeof text !== "string") return Promise.reject(new TypeError("ask(text) takes a string"));
      if (local) return Promise.reject(new Error("A thumbnail can't ask"));
      return initialized.then(() => request("ui/ask", quote === undefined ? { text } : { quote, text })).then(() => undefined);
    },
    folder: local ? undefined : new URL(".", location.href).href,
    worker: (relative, options) => {
      if (local) return Promise.reject(new Error("A thumbnail can't start a worker"));
      return fetch(new URL(relative, location.href)).then((response) => {
        if (!response.ok) throw new Error("No " + relative + " in the viewer's folder");
        return response.blob();
      }).then((blob) => new Worker(URL.createObjectURL(new Blob([blob], { type: "text/javascript" })), options));
    },
    bar: Object.freeze({
      set: (controls) => {
        if (local) return Promise.resolve({ refused: [] });
        return initialized.then(() => request("ui/bar", { controls })).then((answer) => {
          barControls = Array.isArray(controls) ? controls : [];
          barKeys = answer.keys;
          return { refused: answer.refused };
        });
      },
    }),
    get canSave() {
      return !local && Boolean(capabilities.save);
    },
    save: (bytes, file) => {
      const base = file && typeof file === "object" ? file.hash : file;
      if (!(bytes instanceof Uint8Array) || typeof base !== "string") {
        return Promise.reject(new TypeError("save(bytes, file) takes a Uint8Array and the file the edit started from"));
      }
      if (local) return Promise.reject(new Error("A thumbnail can't save"));
      return initialized.then(() => request("ui/save", { base, bytes }));
    },
  });
})();`;

/**
 * Puts the bridge at the head of a viewer's HTML, ahead of any script of its
 * own, after `before` where there is one (a policy written into the page).
 * The bridge goes in on one line, so the line numbers in an error the viewer
 * throws are its own file's.
 */
export function withViewerBridge(html: string, before = ""): string {
  const tag = `${before}<script>${VIEWER_BRIDGE_SCRIPT.replaceAll(/\n\s*/g, " ")}</script>`;
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) {
    return doctype[0] + tag + html.slice(doctype[0].length);
  }
  return tag + html;
}

/** Where a viewer's folder is served, which its HTML may load from. */
function viewerFolderUrl(id: string) {
  return `${APP_PROTOCOL}://${VIEWER_HOST}/${encodeURIComponent(id)}/`;
}

/**
 * What a viewer's HTML may do: its own inline scripts and styles, pictures
 * and media it makes itself, and nothing from anywhere, no frames or forms.
 * Served, it may also load the files of its own folder (scripts, styles,
 * WASM, data) and run a worker from one, made into a `blob:` URL since its
 * origin is opaque (`instrument.worker`); nothing else is reachable.
 */
const VIEWER_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
];

/**
 * The policy a viewer's files are served with: {@link VIEWER_POLICY} with
 * its own folder added where it loads from. `sandbox` makes its origin
 * opaque even loaded on its own, outside the window's frame.
 */
export function viewerContentSecurityPolicy(id: string): string {
  const own = viewerFolderUrl(id);
  const loads = new Set([
    "connect-src",
    "font-src",
    "img-src",
    "media-src",
    "script-src",
    "style-src",
  ]);
  return [
    ...VIEWER_POLICY.map((directive) => {
      const [name = ""] = directive.split(" ");
      if (name === "worker-src") {
        return "worker-src blob:";
      }
      if (!loads.has(name)) {
        return directive;
      }
      return directive.endsWith("'none'")
        ? `${name} ${own}`
        : `${directive} ${own}`;
    }),
    "sandbox allow-scripts",
  ].join("; ");
}

/**
 * The same policy written into the page, for the window that photographs
 * cards, which writes the HTML rather than loading it. A page cannot sandbox
 * itself, so that window's own session keeps it off the network as well.
 */
export const VIEWER_META_POLICY = `<meta http-equiv="Content-Security-Policy" content="${VIEWER_POLICY.join("; ")}">`;
