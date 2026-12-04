import { APP_NAME } from "@instrument-org/shared";
import { app, BrowserWindow, nativeTheme } from "electron";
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

/** The font the page sets its titles in, as a data URL. */
export type KeychainGuideLook = {
  serifFont: string;
};

// The guide comes up on a Mac only, so its lines name the Mac.
const BEFORE_LINE =
  // oxlint-disable-next-line studio/no-os-words -- shown on a Mac only
  "Your Mac will ask for your password next. Type it, then click Always Allow.";
const ASKING_LINE =
  // oxlint-disable-next-line studio/no-os-words -- shown on a Mac only
  "Type the password you use to unlock your Mac, then click Always Allow.";
const DENIED_LINE =
  "You’ll stay signed out until you allow it. Click Ask again, then Always Allow.";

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
  const font =
    await import("@fontsource/roboto-serif/files/roboto-serif-latin-400-normal.woff2?asset");
  let serifFont = "";
  try {
    // oxlint-disable-next-line studio/no-sync-content-read -- a small font in the app's own resources, read once
    serifFont = `data:font/woff2;base64,${fs.readFileSync(font.default).toString("base64")}`;
  } catch {
    // The page sets its titles in the system's serif.
  }
  return { serifFont };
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
      ? `<section>
<h1>${APP_NAME} can’t use your saved sign-ins</h1>
<p class="sub">${DENIED_LINE}</p>
<div class="stack">${button("ask-again", "Ask again", "brand")}${button("start", "Start without them", "outline")}</div>
</section>`
      : view === "before"
        ? `<section>
<h1>Let ${APP_NAME} use your saved sign-ins</h1>
<p class="sub">${BEFORE_LINE}</p>
</section>
<footer>${button("continue", "Continue", "brand")}</footer>`
        : // The Mac's prompt comes up over the top of the window, so the line
          // sits below where it lands.
          `<section class="below-prompt">
<p class="sub">${ASKING_LINE}</p>
</section>`;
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
.stack { display: flex; flex-direction: column; align-items: center; gap: 12px; margin-top: 24px; }
.below-prompt { padding-top: 300px; }
footer { display: flex; justify-content: flex-end; padding: 14px 20px; border-top: 1px solid var(--line); min-height: 32px; }
a.button { display: inline-flex; align-items: center; justify-content: center; min-width: 96px; height: 32px; padding: 0 16px; border-radius: 8px; font-weight: 500; text-decoration: none; cursor: default; box-sizing: border-box; }
a.button.brand { background: var(--brand); color: var(--brand-fg); }
a.button.outline { color: var(--fg); border: 1px solid var(--line); }
</style></head>
<body><main>
${content}
</main></body></html>`;
}
