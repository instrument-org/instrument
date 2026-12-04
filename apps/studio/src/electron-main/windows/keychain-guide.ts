import { APP_NAME } from "@instrument-org/shared";
import { app, BrowserWindow, nativeImage, nativeTheme } from "electron";
import fs from "node:fs";

/**
 * The Mac keychain guide: a window that comes up before the launch's first
 * read of safeStorage, when the keychain's Safe Storage item is there and
 * this app can't read it without macOS asking (`lib/keychain-check.ts`),
 * as after an install from the website that no 2.x build handed the item
 * to. It says to click Always Allow, and Continue reads safeStorage, which
 * puts up the Mac's prompt while the window stays behind it. A Deny leaves
 * safeStorage unavailable for the rest of the launch, so the window says
 * so, and Ask again starts the app over to ask again.
 *
 * A page of its own with no script, as the workspace refusal window is:
 * each button a link read here rather than followed, each view drawn anew.
 * Its session is in memory, so the window reads no saved cookie, which
 * would ask too.
 */

/** The links the page's buttons are, read here rather than followed. */
const ACTION_SCHEME = "keychain-guide:";

const WIDTH = 640;

/** What the guide shows: before the prompt, while it is up, and after a Deny. */
export type KeychainGuideView = "asking" | "before" | "denied";

type Action = "ask-again" | "continue" | "start";

/** The pictures and fonts the page draws with, as data URLs, and the name the prompt gives. */
export type KeychainGuideLook = {
  appIcon: string;
  productName: string;
  serifFont: string;
};

// The guide comes up on a Mac only, so its lines name the Mac.
const BEFORE_LINE =
  // oxlint-disable-next-line studio/no-os-words -- shown on a Mac only
  "Your Mac will ask for the password you use to unlock it. Type it, then click Always Allow.";
const DENIED_LINE =
  // oxlint-disable-next-line studio/no-os-words -- shown on a Mac only
  "You clicked Deny, so your Mac kept them locked. Click Ask again, then Always Allow, to get these back:";

/** What the person gets back with Always Allow, as the denied view lists it. */
const COMES_BACK = [
  `Your ${APP_NAME} account`,
  "Apps you connected, like Gmail or Slack",
  "API keys and AI accounts you added",
];

/**
 * Shows the guide and returns once the launch can go on: safeStorage was
 * read, or the person chose to start without it. Ask again relaunches and
 * closing the window quits, so neither returns.
 */
export async function guideKeychainPrompt({
  readKeychain,
  relaunch = () => {
    app.relaunch();
    app.exit(0);
  },
}: {
  /** Reads safeStorage, which puts up the Mac's prompt; whether it can be used. */
  readKeychain: () => boolean;
  relaunch?: () => void;
}): Promise<void> {
  const look = await readLook();
  const window = new BrowserWindow({
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#09090b" : "#fcfbf8",
    fullscreenable: false,
    height: 480,
    maximizable: false,
    minimizable: false,
    resizable: false,
    show: false,
    title: APP_NAME,
    useContentSize: true,
    webPreferences: { partition: "keychain-guide", sandbox: true },
    width: WIDTH,
  });
  let done = false;
  window.on("closed", () => {
    if (!done) {
      app.exit(0);
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

  const show = async (view: KeychainGuideView) => {
    await window.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(keychainGuidePage(view, look))}`,
    );
    // The page's own height: the document's is never less than the window.
    const height: unknown = await window.webContents.executeJavaScript(
      'document.querySelector("main").getBoundingClientRect().height',
    );
    if (typeof height === "number") {
      window.setContentSize(WIDTH, Math.ceil(height));
    }
    if (!window.isVisible()) {
      window.center();
      window.show();
    }
  };

  return new Promise<void>((resolve) => {
    const leave = () => {
      done = true;
      window.destroy();
      resolve();
    };
    const act = async (action: Action) => {
      switch (action) {
        case "ask-again": {
          done = true;
          relaunch();
          return;
        }
        case "continue": {
          await show("asking");
          // The prompt holds this thread, which draws the window, until it is
          // answered, so the view without its button goes up first.
          await window.webContents.executeJavaScript(
            "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))",
          );
          if (readKeychain()) {
            leave();
            return;
          }
          await show("denied");
          return;
        }
        case "start": {
          leave();
          return;
        }
      }
    };
    window.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      const action = url.slice(ACTION_SCHEME.length);
      if (
        url.startsWith(ACTION_SCHEME) &&
        (action === "ask-again" || action === "continue" || action === "start")
      ) {
        act(action).catch(leave);
      }
    });
    // A guide that can't be drawn leaves the launch to read safeStorage as
    // it would without one.
    show("before").catch(leave);
  });
}

async function readLook(): Promise<KeychainGuideLook> {
  const [icon, font] = await Promise.all([
    import("../../../resources/icon.png?asset"),
    import("@fontsource/roboto-serif/files/roboto-serif-latin-400-normal.woff2?asset"),
  ]);
  const image = nativeImage.createFromPath(icon.default);
  let serifFont = "";
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- a small font in the app's own resources, read once
    serifFont = `data:font/woff2;base64,${fs.readFileSync(font.default).toString("base64")}`;
  } catch {
    // The page sets its titles in the system's serif.
  }
  return {
    appIcon: image.isEmpty()
      ? ""
      : image.resize({ height: 48, width: 48 }).toDataURL(),
    productName: app.getName(),
    serifFont,
  };
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Phosphor's lock, regular weight. */
const LOCK_PATH =
  "M208,80H176V56a48,48,0,0,0-96,0V80H48A16,16,0,0,0,32,96V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V96A16,16,0,0,0,208,80ZM96,56a32,32,0,0,1,64,0V80H96ZM208,208H48V96H208V208Z";
const lock = (size: number) =>
  `<svg width="${size.toString()}" height="${size.toString()}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${LOCK_PATH}"/></svg>`;

/** The Mac's arrow pointer, its tip at the top left. */
const POINTER = `<svg class="pointer" width="22" height="30" viewBox="0 0 12 19" aria-hidden="true"><path d="M0.5 0.5 L0.5 15.5 L4.2 12 L6.8 18 L9.3 17 L6.8 11.2 L11.5 11.2 Z" fill="black" stroke="white" stroke-width="1" stroke-linejoin="round"/></svg>`;

/** A picture of the Mac's keychain prompt, the pointer on Always Allow and the other buttons dimmed. */
function promptPicture({ appIcon, productName }: KeychainGuideLook) {
  const name = escapeHtml(productName);
  return `<div class="prompt" aria-hidden="true">
<div class="prompt-head"><span class="prompt-lock">${lock(56)}${appIcon ? `<img src="${appIcon}" alt="">` : ""}</span>
<div class="prompt-text"><p class="prompt-title">${name} wants to use your confidential information stored in “${name} Safe Storage” in your keychain.</p>
<p>To allow this, enter the “login” keychain password.</p>
<div class="prompt-field"><span>Password:</span><span class="field"></span></div></div></div>
<div class="prompt-keys"><span class="key round dim">?</span><span class="key always">Always Allow${POINTER}</span><span class="gap"></span><span class="key dim">Deny</span><span class="key dim">Allow</span></div>
</div>`;
}

/** One view of the guide, as a page with no script and nothing loaded from outside. */
export function keychainGuidePage(
  view: KeychainGuideView,
  look: KeychainGuideLook,
): string {
  const button = (action: Action, label: string, kind: "brand" | "outline") =>
    `<a class="button ${kind}" href="${ACTION_SCHEME}${action}">${label}</a>`;
  const content =
    view === "denied"
      ? `<section class="center">
<h1>${APP_NAME} can’t use your saved sign-ins yet</h1>
<p class="sub">${DENIED_LINE}</p>
<ul>${COMES_BACK.map((line) => `<li>${lock(16)}${line}</li>`).join("")}</ul>
<p class="note">Websites you were signed into in ${APP_NAME} are now signed out. You’ll need to sign in to them again.</p>
<div class="stack">${button("ask-again", "Ask again", "brand")}${button("start", "Start without them", "outline")}
<p class="sub small">If you start without them, ${APP_NAME} asks again the next time it opens.</p></div>
</section>`
      : `<section>
<h1>Let ${APP_NAME} use your saved sign-ins</h1>
<p class="sub">${BEFORE_LINE}</p>
${promptPicture(look)}
</section>
<footer>${view === "before" ? button("continue", "Continue", "brand") : ""}</footer>`;
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${APP_NAME}</title>
<style>
${look.serifFont ? `@font-face { font-family: "Roboto Serif"; font-weight: 400; src: url("${look.serifFont}") format("woff2"); }` : ""}
:root { color-scheme: light dark; --fg: #0c0a09; --muted: #79716b; --brand: #0b6056; --brand-fg: #fff; --line: rgb(0 0 0 / 12%); --bg: linear-gradient(180deg, #c5d5d0 0%, #fcfbf8 100%); }
@media (prefers-color-scheme: dark) { :root { --fg: #fff; --muted: rgb(255 255 255 / 60%); --line: rgb(255 255 255 / 16%); --bg: linear-gradient(180deg, color-mix(in srgb, #0a4a42 50%, #09090b) 0%, #09090b 60%); } }
html, body { margin: 0; color: var(--fg); font: 14px/1.5 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; -webkit-user-select: none; user-select: none; cursor: default; }
html { background: var(--bg); min-height: 100%; }
main { display: flex; flex-direction: column; }
section { display: flex; flex-direction: column; align-items: center; padding: 40px 56px 28px; text-align: center; }
h1 { margin: 0; font: 400 28px/36px "Roboto Serif", ui-serif, Georgia, serif; text-wrap: balance; }
.sub { margin: 12px 0 0; max-width: 460px; color: var(--muted); font-size: 15px; text-wrap: pretty; }
.sub.small { margin: 0; font-size: 14px; }
ul { list-style: none; margin: 24px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; text-align: left; }
li { display: flex; align-items: center; gap: 8px; }
li svg { color: var(--muted); flex: none; }
.note { margin: 16px 0 12px; max-width: 460px; }
.stack { display: flex; flex-direction: column; align-items: center; gap: 12px; }
footer { display: flex; justify-content: flex-end; padding: 14px 20px; border-top: 1px solid var(--line); min-height: 32px; }
a.button { display: inline-flex; align-items: center; justify-content: center; min-width: 96px; height: 32px; padding: 0 16px; border-radius: 8px; font-weight: 500; text-decoration: none; cursor: default; box-sizing: border-box; }
a.button.brand { background: var(--brand); color: var(--brand-fg); }
a.button.outline { color: var(--fg); border: 1px solid var(--line); }
.prompt { margin-top: 32px; width: 372px; box-sizing: border-box; padding: 16px; border-radius: 24px; background: #f6f1ee; color: #000; text-align: left; box-shadow: 0 20px 40px rgb(0 0 0 / 18%), 0 0 0 1px rgb(0 0 0 / 6%); color-scheme: light; }
.prompt-head { display: flex; gap: 14px; }
.prompt-lock { position: relative; flex: none; width: 56px; height: 56px; color: #e2a21c; }
.prompt-lock img { position: absolute; right: -4px; bottom: -4px; width: 26px; height: 26px; }
.prompt-text { display: flex; flex-direction: column; gap: 8px; min-width: 0; flex: 1; }
.prompt-text p { margin: 0; font-size: 11px; line-height: 15px; }
.prompt-text p.prompt-title { font-size: 13px; line-height: 16px; font-weight: 600; }
.prompt-field { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.prompt-field .field { flex: 1; height: 22px; box-sizing: border-box; border-radius: 6px; border: 3px solid #7ea6e8; background: #fff; }
.prompt-keys { display: flex; align-items: center; gap: 8px; margin-top: 16px; }
.key { display: inline-flex; align-items: center; justify-content: center; height: 26px; padding: 0 12px; border-radius: 13px; background: rgb(0 0 0 / 7%); font-size: 12px; font-weight: 500; }
.key.round { width: 26px; padding: 0; }
.key.always { position: relative; width: 88px; margin-left: 32px; padding: 0; }
.pointer { position: absolute; top: 16px; left: 56px; }
.key.dim { opacity: 0.35; }
.gap { flex: 1; }
</style></head>
<body><main>
${content}
</main></body></html>`;
}
