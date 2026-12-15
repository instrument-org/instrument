import CODE_COLORS from "@/client/styles/code-colors.css?raw";
import { frontMatterTitle, isMapping } from "@/shared/front-matter";
import { highlightLines } from "@/shared/syntax-highlight";
import { textToShow } from "@/shared/text-encoding";
import { splitFrontMatter } from "@instrument-org/shared";
import {
  BrowserWindow,
  type CallbackResponse,
  nativeImage,
  type NativeImage,
  type OnBeforeRequestListenerDetails,
  session,
  type WebContents,
} from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sleep } from "radashi";
import { parse } from "yaml";

import { captureFrame } from "../browser-view/capture-frame";
import { guests } from "../browser-view/guest-registry";
import { confineLocalPagesToTheirFolder } from "../browser-view/local-file-policy";
import { createScopedLogger } from "./electron-logger";
import { FIT_TABLE_SCRIPT } from "./table-fit";
import { type HeadCell, readWorkbookHead } from "./workbook-head";
import { PAGE_HOSTS } from "@instrument-org/shared/page-hosts";
import {
  extensionOf,
  type RenderedKind,
  renderedKindOf,
} from "@/shared/rendered-kinds";
import {
  VIEWER_META_POLICY,
  VIEWER_READY_MS,
  VIEWER_THEME_TOKENS,
  type ViewerHostContext,
  withViewerBridge,
} from "@/shared/viewers";

const log = createScopedLogger("RenderedPictures");

/**
 * A file drawn by the app's own engine rather than the system's: a page's
 * file as a browser draws it, scripts and all, and a Markdown or code file as
 * the document it reads as, typeset and highlighted. The system's thumbnailer
 * runs no script, so a page that draws itself is a blank to it, and it has
 * nothing for Markdown or code on Windows and nothing at all on Linux; this
 * draws them the same way everywhere.
 *
 * A file is loaded into a window nobody sees and photographed. A page is
 * loaded where a browser guest loads one, at its `file://` address in a
 * session of its own under the guests' rule (a local page reads only its own
 * folder), with no input, popups, navigation or sound, and only the hosts a
 * page from the page skill draws its type and styles from. A document is
 * written out here as HTML whose policy lets nothing run and nothing load.
 * What comes out is a picture, which the page cannot use to reach anything.
 *
 * Drawn in the app's theme: a page that follows the reader's draws dark in a
 * dark app, as it will when opened there, and a document is set on a sheet of
 * the theme's own colors. Each theme's picture is kept apart.
 */

/** A page laid out at a laptop's width, in a page's shape. */
const PAGE_VIEWPORT = { height: 1312, width: 1024 };
/** A document set as a sheet of paper, in the same shape. */
const DOCUMENT_VIEWPORT = { height: 1026, width: 800 };
/** The longer side of what comes out, in px: the largest size a thumbnail is asked for. */
const PICTURE_HEIGHT = 1024;
/** The largest SVG drawn here; a larger one is left to the system rather than copied whole into a window. */
const PICTURE_BYTES_MAX = 1024 * 1024;
/** Windows drawn in at once; each holds one file. */
const WINDOWS = 2;
const LOAD_TIMEOUT_MS = 6000;
/** How long a photograph is waited for before the file is left to the system. */
const CAPTURE_TIMEOUT_MS = 4000;
/**
 * Whether the windows draw offscreen and hand over their frames as they
 * paint. On Linux a hidden window is an unmapped surface that the compositor
 * never gives a frame, so photographing one never answers; an offscreen
 * window paints without one. Elsewhere the hidden window is photographed,
 * which is the path measured on a Mac and on Windows.
 */
const OFFSCREEN = process.platform === "linux";
/**
 * How long an offscreen window is given to put a settled page into a frame:
 * the frames trail the page, and one taken straight after it settles was
 * measured blank or empty on the Linux test host, where 100ms was enough.
 */
const OFFSCREEN_SETTLE_MS = 150;
/** The room a page's deferred scripts have to draw once it has loaded and its fonts are in. */
const SETTLE_MS = 250;
const SETTLE_TIMEOUT_MS = 1500;
/**
 * How long the windows wait for another file before they close. Starting one
 * costs about 400ms, which a card in a chat would otherwise pay on most asks.
 */
const IDLE_CLOSE_MS = 120_000;
/** How long a theme change is waited on before the load goes ahead without its answer. */
const EMULATE_WAIT_MS = 300;
/** How much of a file a document is set from; a thumbnail shows its first page. */
const READ_BYTES = 48 * 1024;
const CODE_LINES = 90;
/** Past this many characters a line is minified or generated, and highlighting it is slow and shows nothing. */
const HIGHLIGHT_LINE_MAX = 2000;
/** The rows of a delimited file a thumbnail shows, header aside: more than a sheet holds. */
const TABLE_ROWS = 40;
/** The columns it shows; the rest are off the sheet's right edge anyway. */
const TABLE_COLUMNS = 12;
/** The least a table's picture is high, over its width: a landscape sheet's. */
const SHORT_TABLE_ASPECT = 0.75;
/** A JSON file small enough to be parsed and laid out, when it came minified. */
const JSON_PRETTY_MAX = 2 * 1024 * 1024;

/** Resolves once the page's fonts are in and a frame has been drawn with them. */
const SETTLE_SCRIPT = `document.fonts.ready.then(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))).then(() => undefined)`;

/**
 * The file drawn as its page or document, in a page's shape and
 * {@link PICTURE_HEIGHT} tall. Throws when the file cannot be read or drew
 * nothing; `complete` is false when a page was photographed before it had
 * finished loading, which is a picture worth showing but not keeping.
 */
export async function renderPicture(
  hostPath: string,
  theme: "dark" | "light",
): Promise<{ complete: boolean; image: NativeImage }> {
  const kind = renderedKindOf(hostPath);
  if (!kind) {
    throw new Error(`${hostPath} is not a kind drawn here`);
  }
  // Set inside a window's turn, so the highlighting, which holds the main
  // thread while it runs, happens two files at a time rather than for every
  // file a folder asks for at once.
  return withWindow(async (window) => {
    if (kind === "picture") {
      return drawPicture(window, hostPath, theme);
    }
    const document =
      kind === "page" ? undefined : await documentOf(hostPath, kind, theme);
    await emulateTheme(window, theme);
    const viewport = kind === "page" ? PAGE_VIEWPORT : DOCUMENT_VIEWPORT;
    window.setContentSize(viewport.width, viewport.height);
    const contents = window.webContents;
    try {
      const load =
        document === undefined
          ? contents.loadURL(pathToFileURL(hostPath).href)
          : writeDocument(contents, document);
      load.catch(() => {
        // A load still going when the picture is taken can fail after it,
        // with nothing waiting to hear so.
      });
      /** How much of the window is photographed, from its top. */
      let height = viewport.height;
      const loaded = await Promise.race([
        load.then(() => true),
        sleep(LOAD_TIMEOUT_MS).then(() => false),
      ]);
      if (loaded) {
        await Promise.race([
          contents.executeJavaScript(SETTLE_SCRIPT, true).catch(() => {
            // A page that refuses the script is photographed as it is.
          }),
          sleep(SETTLE_TIMEOUT_MS),
        ]);
        if (kind === "page") {
          await sleep(SETTLE_MS);
        }
        if (kind === "table" || kind === "workbook") {
          const bottom: unknown = await Promise.race([
            contents.executeJavaScript(FIT_TABLE_SCRIPT, true),
            sleep(SETTLE_TIMEOUT_MS),
          ]);
          // A short table is photographed to its last row, no shorter than
          // a landscape sheet, rather than at the top of an empty page.
          if (typeof bottom === "number" && bottom > 0) {
            height = Math.min(
              viewport.height,
              Math.max(Math.round(viewport.width * SHORT_TABLE_ASPECT), bottom),
            );
          }
        }
      }
      if (OFFSCREEN) {
        await sleep(OFFSCREEN_SETTLE_MS);
      }
      const shot = await captureFrame(contents, {
        deadlineMs: CAPTURE_TIMEOUT_MS,
        rect: { height, width: viewport.width, x: 0, y: 0 },
        rejectEmpty: true,
      });
      // Laid out in points and photographed in pixels, so on a dense display
      // the shot is twice the layout; the picture is sized to what it is for.
      const scale = PICTURE_HEIGHT / viewport.height;
      const image = shot.resize({
        height: Math.round(height * scale),
        quality: "good",
        width: Math.round(viewport.width * scale),
      });
      return { complete: loaded, image };
    } finally {
      // Let a page go rather than leave its scripts running unseen; a
      // document runs nothing and stays until the next is written over it.
      if (!contents.isDestroyed() && kind === "page") {
        void contents.loadURL("about:blank").catch(() => {
          // The window may be on its way out, which is the same end.
        });
      }
    }
  });
}

/**
 * An SVG as a browser draws it inline, in its own shape, {@link PICTURE_HEIGHT}
 * along its longer side. Drawn as an image, so the file runs no script and
 * loads nothing; one past {@link PICTURE_BYTES_MAX} is left to the system.
 */
async function drawPicture(
  window: BrowserWindow,
  hostPath: string,
  theme: "dark" | "light",
): Promise<{ complete: boolean; image: NativeImage }> {
  const { size } = await fs.stat(hostPath);
  if (size > PICTURE_BYTES_MAX) {
    throw new Error(`${hostPath} is too large to draw here`);
  }
  const source = (await fs.readFile(hostPath)).toString("base64");
  const document = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>html, body { margin: 0; overflow: hidden; } img { display: block; width: 100vw; height: 100vh; object-fit: contain; object-position: left top; }</style></head><body><img src="data:image/svg+xml;base64,${source}"></body></html>`;
  await emulateTheme(window, theme);
  // Laid out in a square and fitted to its top left, so the picture's own
  // shape is the rectangle photographed from that corner.
  window.setContentSize(PICTURE_HEIGHT, PICTURE_HEIGHT);
  const contents = window.webContents;
  await writeDocument(contents, document);
  // Rejects for a file that is not a picture, which leaves it to the system.
  const natural: unknown = await contents.executeJavaScript(
    `(async () => { const image = document.images[0]; await image.decode(); await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); return [image.naturalWidth, image.naturalHeight]; })()`,
    true,
  );
  const [width, height] =
    Array.isArray(natural) &&
    natural.length === 2 &&
    natural.every((side) => Number(side) > 0)
      ? [Number(natural[0]), Number(natural[1])]
      : [1, 1];
  const scale = PICTURE_HEIGHT / Math.max(width, height);
  const box = {
    height: Math.max(1, Math.round(height * scale)),
    width: Math.max(1, Math.round(width * scale)),
  };
  if (OFFSCREEN) {
    await sleep(OFFSCREEN_SETTLE_MS);
  }
  const shot = await captureFrame(contents, {
    deadlineMs: CAPTURE_TIMEOUT_MS,
    rect: { ...box, x: 0, y: 0 },
    rejectEmpty: true,
  });
  return { complete: true, image: shot.resize({ ...box, quality: "good" }) };
}

/** The largest file drawn through a viewer; a larger one is left to the system. */
const VIEWER_FILE_BYTES_MAX = 32 * 1024 * 1024;
/** How often a viewer is asked whether it has drawn. */
const VIEWER_POLL_MS = 50;

/** The app's tokens a viewer reads in each theme, the sheet's own colors. */
const VIEWER_TOKENS: Record<"dark" | "light", Record<string, string>> = {
  dark: {
    "--background": "#1f1d1b",
    "--border": "#3a3734",
    "--card": "#1f1d1b",
    "--card-foreground": "#e7e5e4",
    "--foreground": "#e7e5e4",
    "--muted": "#2a2826",
    "--muted-foreground": "#a8a29e",
  },
  light: {
    "--background": "#fff",
    "--border": "#e7e5e4",
    "--card": "#fff",
    "--card-foreground": "#1c1917",
    "--foreground": "#1c1917",
    "--muted": "#f5f5f4",
    "--muted-foreground": "#57534e",
  },
};

/**
 * The file drawn by a viewer the person turned on (`viewers.ts`), in a
 * square {@link PICTURE_HEIGHT} along each side and cut to the largest
 * picture the viewer put on the page. The viewer's HTML is written into a
 * fresh blank page with its policy, so it runs its own scripts and reaches
 * nothing, and is handed the file through the bridge's card mode. Throws
 * when it reports an error, or has not said it has drawn within
 * {@link VIEWER_READY_MS}, which leaves the file to the system.
 */
export async function renderViewerPicture(
  hostPath: string,
  entry: string,
  theme: "dark" | "light",
): Promise<{ complete: boolean; image: NativeImage }> {
  const stats = await fs.stat(hostPath);
  if (stats.size > VIEWER_FILE_BYTES_MAX) {
    throw new Error(`${hostPath} is too large to draw through a viewer`);
  }
  const [bytes, html] = await Promise.all([
    fs.readFile(hostPath),
    fs.readFile(entry, "utf8"),
  ]);
  const context = {
    displayMode: "thumbnail",
    styles: { variables: viewerVariables(theme) },
    theme,
  } satisfies ViewerHostContext;
  const host = `{ context: ${JSON.stringify(context)}, file: { bytes: Uint8Array.fromBase64(${JSON.stringify(bytes.toString("base64"))}), modified: ${String(stats.mtimeMs)}, name: ${JSON.stringify(path.basename(hostPath))} } }`;
  const document = withViewerBridge(html, VIEWER_META_POLICY);
  return withWindow(async (window) => {
    await emulateTheme(window, theme);
    window.setContentSize(PICTURE_HEIGHT, PICTURE_HEIGHT);
    const contents = window.webContents;
    try {
      // Always a fresh page: a policy written into the last one would hold
      // this one to it too, and a document's lets no script run.
      await contents.loadURL("about:blank");
      await contents.executeJavaScript(
        `window.__instrumentViewerHost = ${host}; document.open(); document.write(${JSON.stringify(document)}); document.close();`,
        true,
      );
      const deadline = Date.now() + VIEWER_READY_MS;
      let result: unknown;
      while (result === undefined && Date.now() < deadline) {
        await sleep(VIEWER_POLL_MS);
        result = await contents.executeJavaScript(
          "window.__instrumentViewerResult",
          true,
        );
      }
      if (
        typeof result !== "object" ||
        result === null ||
        !("ready" in result)
      ) {
        throw new Error(
          `The viewer did not draw ${hostPath}: ${JSON.stringify(result ?? "it took too long")}`,
        );
      }
      const drawn: unknown = await contents.executeJavaScript(
        `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
          const boxes = [...document.querySelectorAll("canvas, img, svg")]
            .map((element) => element.getBoundingClientRect())
            .filter((box) => box.width > 0 && box.height > 0)
            .sort((a, b) => b.width * b.height - a.width * a.height);
          const box = boxes[0];
          resolve(box ? [box.x, box.y, box.width, box.height] : null);
        })))`,
        true,
      );
      const box = cropOf(drawn);
      if (OFFSCREEN) {
        await sleep(OFFSCREEN_SETTLE_MS);
      }
      const shot = await captureFrame(contents, {
        deadlineMs: CAPTURE_TIMEOUT_MS,
        rect: box,
        rejectEmpty: true,
      });
      const scale = PICTURE_HEIGHT / Math.max(box.width, box.height);
      return {
        complete: true,
        image: shot.resize({
          height: Math.max(1, Math.round(box.height * scale)),
          quality: "good",
          width: Math.max(1, Math.round(box.width * scale)),
        }),
      };
    } finally {
      // Stop the viewer's scripts rather than leave them running unseen.
      if (!contents.isDestroyed()) {
        void contents.loadURL("about:blank").catch(() => {
          // The window may be on its way out, which is the same end.
        });
      }
    }
  });
}

/** The theme's tokens under every name a viewer reads them by. */
function viewerVariables(theme: "dark" | "light") {
  const tokens = VIEWER_TOKENS[theme];
  const variables: Record<string, string> = {
    "--font-mono": "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    "--font-sans": '-apple-system, "Segoe UI", system-ui, sans-serif',
  };
  for (const [name, token] of Object.entries(VIEWER_THEME_TOKENS)) {
    const value = tokens[token] ?? variables[token];
    if (value !== undefined) {
      variables[name] = value;
    }
  }
  return variables;
}

/** The largest picture's box on the page, whole px inside the square, or the square itself. */
function cropOf(drawn: unknown) {
  const whole = { height: PICTURE_HEIGHT, width: PICTURE_HEIGHT, x: 0, y: 0 };
  if (!Array.isArray(drawn) || drawn.length !== 4) {
    return whole;
  }
  const [x, y, width, height] = drawn.map(Number);
  if (![x, y, width, height].every((side) => Number.isFinite(side))) {
    return whole;
  }
  const left = Math.max(0, Math.floor(x ?? 0));
  const top = Math.max(0, Math.floor(y ?? 0));
  return {
    height: Math.max(1, Math.min(PICTURE_HEIGHT - top, Math.ceil(height ?? 0))),
    width: Math.max(1, Math.min(PICTURE_HEIGHT - left, Math.ceil(width ?? 0))),
    x: left,
    y: top,
  };
}

/**
 * An SVG's bytes drawn as an image on clear ground, `side` along its longer
 * side, for reading its pixels, which `nativeImage` cannot decode it for. Read
 * from a canvas and not photographed, which would lay a page's ground under
 * it. Throws for bytes that are not a picture.
 */
export async function drawSvgOnClear(
  svg: Buffer,
  side: number,
  theme: "dark" | "light",
): Promise<NativeImage> {
  if (svg.length > PICTURE_BYTES_MAX) {
    throw new Error("The SVG is too large to draw here");
  }
  return withWindow(async (window) => {
    await emulateTheme(window, theme);
    const contents = window.webContents;
    await writeDocument(contents, SVG_DOCUMENT);
    const drawn: unknown = await Promise.race([
      contents.executeJavaScript(
        `(async () => {
          const image = document.images[0];
          image.style.colorScheme = ${JSON.stringify(theme)};
          image.src = "data:image/svg+xml;base64,${svg.toString("base64")}";
          await image.decode();
          const width = image.naturalWidth || ${side};
          const height = image.naturalHeight || ${side};
          const scale = ${side} / Math.max(width, height);
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width * scale));
          canvas.height = Math.max(1, Math.round(height * scale));
          canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL("image/png");
        })()`,
        true,
      ),
      sleep(CAPTURE_TIMEOUT_MS),
    ]);
    if (typeof drawn !== "string") {
      throw new TypeError("The SVG did not draw in time");
    }
    return nativeImage.createFromDataURL(drawn);
  });
}

/** What an SVG is drawn in to read its pixels: an image that runs no script and loads nothing. */
const SVG_DOCUMENT = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"></head><body><img></body></html>`;

/**
 * The document written into the window's blank page. A navigation to it as a
 * `data:` URL is a new document in a new origin every time, measured at about
 * 70ms a file against about 10ms for this. The page is blanked again only
 * when a page's file was the last thing in it. The policy every document
 * carries stays with the page once written, so the next one is held to it as
 * well as its own.
 */
async function writeDocument(contents: WebContents, html: string) {
  if (contents.getURL() !== "about:blank") {
    await contents.loadURL("about:blank");
  }
  await contents.executeJavaScript(
    `document.open(); document.write(${JSON.stringify(html)}); document.close();`,
    true,
  );
}

/** The file set as a sheet of HTML that runs nothing and loads nothing. */
async function documentOf(
  hostPath: string,
  kind: Exclude<RenderedKind, "page" | "picture">,
  theme: "dark" | "light",
) {
  if (kind === "workbook") {
    const { rows } = await readWorkbookHead(hostPath, {
      columns: TABLE_COLUMNS,
      rows: TABLE_ROWS + 1,
    });
    // A sheet with nothing on it is left to the system, which draws its grid.
    if (rows.length === 0) {
      throw new Error(`${hostPath} has nothing on its first sheet`);
    }
    return sheet("table", workbookTableOf(rows, theme), theme);
  }
  const { cut, text } = await readHead(hostPath);
  if (kind === "markdown") {
    // Loaded with the first document, not with the app.
    const { markdownSheetHtml } = await import("./markdown-sheet");
    const { body, fm } = splitFrontMatter(text);
    const html = await markdownSheetHtml(body);
    return sheet("markdown", frontMatterPanel(fm) + html, theme);
  }
  if (kind === "table") {
    const { default: Papa } = await import("papaparse");
    const records = Papa.parse<string[]>(text, {
      // As the viewer reads it: the extension decides a `.tsv`, since Papa's
      // guess goes wrong on a first line holding more commas than tabs.
      delimiter: extensionOf(hostPath) === "tsv" ? "\t" : undefined,
      skipEmptyLines: "greedy",
    }).data.filter((record) => Array.isArray(record));
    // The read may have stopped partway through the last record.
    const complete = cut ? records.slice(0, -1) : records;
    return sheet("table", tableOf(complete), theme);
  }
  if (kind === "text") {
    const lines = text.split(/\r?\n/).slice(0, CODE_LINES).join("\n");
    return sheet("text", escapeHtml(lines), theme);
  }
  const extension = extensionOf(hostPath);
  const code = extension === "json" ? await prettyJson(hostPath, text) : text;
  // Whole lines, wrapped as the viewer wraps them: a line cut short can leave
  // a string open, and the grammar then reads the rest of the file as broken.
  const lines = code.split(/\r?\n/).slice(0, CODE_LINES).join("\n");
  const unreadable = lines
    .split("\n")
    .some((line) => line.length > HIGHLIGHT_LINE_MAX);
  const highlighted = unreadable
    ? undefined
    : await highlightLines(lines, extension);
  return sheet(
    "code",
    highlighted?.join("\n") ?? `<pre><code>${escapeHtml(lines)}</code></pre>`,
    theme,
  );
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * Front matter as the viewer first shows it: its panel folded to one line
 * naming the file and counting its properties. Left to `marked`, the closing
 * fence would underline the block into a heading. YAML that is not a mapping
 * is shown as the code it is, and an empty block shows nothing, as there.
 */
function frontMatterPanel(fm: string) {
  const source = fm.replace(/^---[^\n]*\n/, "").replace(/\n[^\n]*\n?$/, "");
  if (source.trim() === "") {
    return "";
  }
  let parsed: unknown;
  try {
    parsed = parse(source);
  } catch {
    parsed = source;
  }
  if (parsed === null || parsed === undefined) {
    return "";
  }
  if (!isMapping(parsed)) {
    return `<pre><code>${escapeHtml(source)}</code></pre>`;
  }
  const count = Object.keys(parsed).length;
  const title = frontMatterTitle(parsed) ?? "Properties";
  return `<div class="front-matter"><span class="caret"></span><span class="title">${escapeHtml(title)}</span><span class="count">${count === 1 ? "1 property" : `${count} properties`}</span></div>`;
}

/** A JSON file as it reads laid out, when it came on one line and is small enough to parse. */
async function prettyJson(hostPath: string, head: string) {
  if (head.split("\n", 3).length > 2) {
    return head;
  }
  try {
    const stats = await fs.stat(hostPath);
    if (stats.size > JSON_PRETTY_MAX) {
      return head;
    }
    const parsed: unknown = JSON.parse(await fs.readFile(hostPath, "utf8"));
    return JSON.stringify(unwrapped(parsed), null, 2);
  } catch {
    return head;
  }
}

/**
 * The data a script encoded twice, saving a string of JSON: laid out as the
 * string, it is one escaped line too long to highlight.
 */
function unwrapped(parsed: unknown): unknown {
  if (typeof parsed !== "string") {
    return parsed;
  }
  try {
    const inner: unknown = JSON.parse(parsed);
    return typeof inner === "object" && inner !== null ? inner : parsed;
  } catch {
    return parsed;
  }
}

async function readHead(hostPath: string) {
  const handle = await fs.open(hostPath, "r");
  try {
    const buffer = Buffer.alloc(READ_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, READ_BYTES, 0);
    const cut = bytesRead === READ_BYTES;
    return {
      /** Whether the file goes on past what was read. */
      cut,
      text: textToShow(buffer.subarray(0, bytesRead), cut),
    };
  } finally {
    await handle.close();
  }
}

/**
 * A delimited file's first rows as the viewer's grid draws them: the first
 * record as the header, every row squared off to the widest, and a column
 * whose values all read as numbers set to the right.
 */
function tableOf(records: string[][]) {
  const [header = [], ...body] = records;
  const rows = body.slice(0, TABLE_ROWS);
  let width = 0;
  for (const record of [header, ...rows]) {
    width = Math.max(width, record.length);
  }
  width = Math.min(width, TABLE_COLUMNS);
  const columns = Array.from({ length: width }, (_, index) => {
    const values = rows.map((row) => row[index] ?? "").filter(Boolean);
    const numeric =
      values.length > 0 &&
      values.every((value) => !Number.isNaN(Number(value)));
    return numeric ? ' class="num"' : "";
  });
  const cells = (record: string[], tag: "td" | "th") =>
    columns
      .map(
        (align, index) =>
          `<${tag}${align}>${escapeHtml(record[index] ?? "")}</${tag}>`,
      )
      .join("");
  return `<table><thead><tr>${cells(header, "th")}</tr></thead><tbody>${rows
    .map((row) => `<tr>${cells(row, "td")}</tr>`)
    .join("")}</tbody></table>`;
}

/**
 * A sheet's first rows as the table a delimited file is set as, each cell
 * with its own bold, italic, fill, text color and alignment, numbers to the
 * right as a sheet sets them. Text is kept readable on its fill and on the
 * theme's paper: a color too close to what is behind it is lightened or
 * darkened until it reads, and a gray or black one (black text on a dark
 * sheet, most often) is drawn in the ink that reads there instead.
 */
function workbookTableOf(rows: HeadCell[][], theme: "dark" | "light") {
  const paper = theme === "dark" ? "1f1d1b" : "ffffff";
  const body = rows
    .map(
      (row) =>
        `<tr>${row
          .map((cell) => {
            const style: string[] = [];
            const behind = cell.fill?.slice(1) ?? paper;
            if (cell.fill) {
              style.push(`background:${cell.fill}`);
            }
            const color = cell.color && readable(cell.color.slice(1), behind);
            if (color) {
              style.push(`color:#${color}`);
            } else if (cell.fill) {
              style.push(
                `color:${luminance(behind) > 0.18 ? "#1c1917" : "#f5f5f4"}`,
              );
            }
            if (cell.bold) {
              style.push("font-weight:600");
            }
            if (cell.italic) {
              style.push("font-style:italic");
            }
            const align = cell.align ?? (cell.numeric ? "right" : undefined);
            if (align) {
              style.push(`text-align:${align}`);
            }
            const attributes = [
              cell.numeric ? ' class="num"' : "",
              style.length > 0 ? ` style="${style.join(";")}"` : "",
            ].join("");
            return `<td${attributes}>${escapeHtml(cell.text)}</td>`;
          })
          .join("")}</tr>`,
    )
    .join("");
  return `<table><tbody>${body}</tbody></table>`;
}

/** How far text must stand out from what is behind it, as WCAG asks of large text. */
const TEXT_CONTRAST = 3;

/**
 * `color` (`rrggbb`) as it reads on `behind`: itself where it already does,
 * moved toward white or black until it does where it has a hue to keep, and
 * undefined for a gray, which the theme's own ink stands in for.
 */
function readable(color: string, behind: string): string | undefined {
  if (contrast(color, behind) >= TEXT_CONTRAST) {
    return color;
  }
  const channels = [0, 2, 4].map((at) =>
    Number.parseInt(color.slice(at, at + 2), 16),
  );
  if (Math.max(...channels) - Math.min(...channels) < 48) {
    return;
  }
  const toward = luminance(behind) > 0.18 ? 0 : 255;
  for (let step = 1; step <= 10; step++) {
    const moved = channels
      .map((channel) =>
        Math.round(channel + ((toward - channel) * step) / 10)
          .toString(16)
          .padStart(2, "0"),
      )
      .join("");
    if (contrast(moved, behind) >= TEXT_CONTRAST) {
      return moved;
    }
  }
  return;
}

/** A `rrggbb` color's relative luminance, as WCAG measures it. */
function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.039_28
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string) {
  const [first, second] = [luminance(one), luminance(other)];
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

/** A sheet's colors in each theme, the app's own card and ink. */
const SHEET_COLORS = {
  dark: `:root { color-scheme: dark; --paper: #1f1d1b; --ink: #e7e5e4; --muted: #a8a29e; --rule: #3a3734; --well: #2a2826; --link: #5ccfbf; }`,
  light: `:root { color-scheme: light; --paper: #fff; --ink: #1c1917; --muted: #57534e; --rule: #e7e5e4; --well: #f5f5f4; --link: #0b6056; }`,
};

const SHEET_STYLE = `
html, body { margin: 0; background: var(--paper); color: var(--ink); }
body { overflow: hidden; -webkit-font-smoothing: antialiased; }
body.markdown { padding: 56px 64px; font: 17px/1.55 -apple-system, "Segoe UI", system-ui, sans-serif; }
body.markdown h1 { font-size: 2em; line-height: 1.2; margin: 0 0 0.5em; }
body.markdown h2 { font-size: 1.45em; line-height: 1.25; margin: 1.2em 0 0.4em; }
body.markdown h3 { font-size: 1.15em; margin: 1.1em 0 0.3em; }
body.markdown p, body.markdown ul, body.markdown ol, body.markdown blockquote, body.markdown table, body.markdown pre { margin: 0 0 0.9em; }
body.markdown ul, body.markdown ol { padding-left: 1.4em; }
body.markdown a { color: var(--link); }
body.markdown code { font: 0.88em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--well); border-radius: 4px; padding: 0.1em 0.3em; }
body.markdown pre { background: var(--well); border-radius: 8px; padding: 14px 16px; white-space: pre-wrap; }
body.markdown pre code { background: none; padding: 0; }
body.markdown blockquote { border-left: 3px solid var(--rule); color: var(--muted); padding-left: 1em; margin-left: 0; }
body.markdown table { border-collapse: collapse; }
body.markdown th, body.markdown td { border: 1px solid var(--rule); padding: 4px 10px; text-align: left; }
body.markdown hr { border: 0; border-top: 1px solid var(--rule); margin: 1.5em 0; }
body.markdown img { max-width: 100%; }
body.markdown mark { background: rgba(241, 204, 142, 0.4); color: inherit; border-radius: 2px; }
body.markdown .front-matter { display: flex; align-items: center; gap: 8px; margin: 0 0 1.2em; padding: 8px 12px; border: 1px solid var(--rule); border-radius: 8px; background: var(--well); font-size: 0.82em; }
body.markdown .front-matter .caret { flex: none; width: 0; height: 0; border-block: 4px solid transparent; border-left: 6px solid var(--muted); margin: 0 3px; }
body.markdown .front-matter .title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
body.markdown .front-matter .count { flex: none; color: var(--muted); font-size: 0.85em; }
body.text { padding: 56px 64px; font: 15px/1.625 -apple-system, "Segoe UI", system-ui, sans-serif; white-space: pre-wrap; overflow-wrap: break-word; }
body.code { padding: 36px 40px; }
body.table { font: 14px/1.4 -apple-system, "Segoe UI", system-ui, sans-serif; }
body.table table { border-collapse: collapse; white-space: nowrap; }
body.table th, body.table td { max-width: 260px; overflow: hidden; text-overflow: ellipsis; padding: 7px 12px; border-bottom: 1px solid var(--rule); border-right: 1px solid var(--rule); text-align: left; }
body.table th { font-weight: 500; }
body.table .num { text-align: right; font-variant-numeric: tabular-nums; }
body.code pre { margin: 0; background: none !important; font: 15px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-all; }
`;

/**
 * The sheet a document is set on: the theme's paper, in the system's own
 * type, with a policy that lets no script run and nothing but inline styles
 * and inline pictures load, since a Markdown file can carry any HTML at all.
 */
function sheet(
  kind: Exclude<RenderedKind, "page">,
  body: string,
  theme: "dark" | "light",
) {
  return `<!doctype html><html class="${theme}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<style>${SHEET_COLORS[theme]}${SHEET_STYLE}${CODE_COLORS}</style></head><body class="${kind}">${body}</body></html>`;
}

let sessionReady = false;

interface Drawer {
  busy: boolean;
  window: BrowserWindow;
}

/**
 * The session files are drawn in: nothing persists, nothing is granted, a
 * local page reaches its own folder and nothing else, and the network is the
 * page skill's hosts alone.
 */
function drawingSession() {
  const drawing = session.fromPartition("rendered-pictures");
  if (!sessionReady) {
    sessionReady = true;
    drawing.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    drawing.setPermissionCheckHandler(() => false);
    guests.watchSession(drawing, () => "picture");
    confineLocalPagesToTheirFolder(drawing, pageHostsOnly);
  }
  return drawing;
}

/** What a drawn page may load besides its own folder's files: inline data and the page skill's hosts. */
function pageHostsOnly(
  details: OnBeforeRequestListenerDetails,
): CallbackResponse {
  const { hostname, protocol } = new URL(details.url);
  if (protocol === "data:" || protocol === "about:") {
    return {};
  }
  return { cancel: !(protocol === "https:" && PAGE_HOSTS.has(hostname)) };
}

const drawers: Drawer[] = [];
const waiting: (() => void)[] = [];
let idleClose: ReturnType<typeof setTimeout> | undefined;

function closeAll() {
  idleClose = undefined;
  for (const { window } of drawers.splice(0)) {
    if (!window.isDestroyed()) {
      window.destroy();
    }
  }
}

/** The window's pages told the reader prefers `theme`, for the file drawn next. */
async function emulateTheme(window: BrowserWindow, theme: "dark" | "light") {
  const { debugger: link } = window.webContents;
  if (!link.isAttached()) {
    return;
  }
  // A window that has drawn nothing yet has no page to answer until the
  // load gives it one; the command is queued for that page all the same.
  await Promise.race([
    link
      .sendCommand("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value: theme }],
      })
      .catch(() => {
        // Drawn in the system's theme instead.
      }),
    sleep(EMULATE_WAIT_MS),
  ]);
}

function makeWindow() {
  const window = new BrowserWindow({
    focusable: false,
    height: PAGE_VIEWPORT.height,
    show: false,
    skipTaskbar: true,
    useContentSize: true,
    webPreferences: {
      // A hidden window's timers are otherwise slowed, and the deferred
      // scripts a page draws with would not have run by the time it is
      // photographed.
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      offscreen: OFFSCREEN,
      sandbox: true,
      session: drawingSession(),
      webSecurity: true,
    },
    width: PAGE_VIEWPORT.width,
  });
  const contents = window.webContents;
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  // The file is put where it is by the load and goes nowhere of its own: a
  // redirecting page has nothing to show, and a page sending itself to
  // another file would be the file it names.
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  // How the theme a file is drawn in is told to its page.
  try {
    contents.debugger.attach("1.3");
  } catch {
    // Drawn in the system's theme instead.
  }
  window.on("closed", () => {
    const at = drawers.findIndex((entry) => entry.window === window);
    if (at !== -1) {
      drawers.splice(at, 1);
    }
  });
  return window;
}

/** One of the drawing windows, made as they are needed, for as long as `work` takes. */
async function withWindow<T>(
  work: (window: BrowserWindow) => Promise<T>,
): Promise<T> {
  if (idleClose) {
    clearTimeout(idleClose);
    idleClose = undefined;
  }
  let drawer = drawers.find((entry) => !entry.busy);
  while (!drawer) {
    if (drawers.length < WINDOWS) {
      drawer = { busy: false, window: makeWindow() };
      drawers.push(drawer);
      break;
    }
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
    drawer = drawers.find((entry) => !entry.busy);
  }
  drawer.busy = true;
  const taken = drawer;
  try {
    return await work(taken.window);
  } catch (error) {
    log.warn(`Could not draw: ${String(error)}`);
    throw error;
  } finally {
    taken.busy = false;
    // Newest first, as the thumbnails' own turns go: what was asked for last
    // is what is on screen.
    waiting.pop()?.();
    if (drawers.every((entry) => !entry.busy)) {
      idleClose = setTimeout(closeAll, IDLE_CLOSE_MS);
    }
  }
}
