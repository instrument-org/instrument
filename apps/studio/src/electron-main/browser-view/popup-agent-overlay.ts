import { type BrowserWindow, WebContentsView } from "electron";

/**
 * What the window shows over a page while an agent uses it
 * (`PageAgentOverlay`), for a popup's tab. A popup's page is a native view
 * drawn over everything the window draws, so the window's own overlay is
 * under it; this one is a view of its own laid over the popup's: the glow
 * and the chip, and every press, scroll and hover of the person's stops on
 * it. A press anywhere but the chip shakes the chip; Take over is handed back
 * to the window, which takes the page over as it does for any tab. The
 * agent's input goes to the popup's page over CDP and is unaffected.
 */

/** How the window draws its own overlay, read off it, so this one matches. */
export interface PopupAgentOverlayLook {
  /** The chip's background, border and text colors. */
  chip: { background: string; border: string; color: string };
  /** The glow's `box-shadow`. */
  glow: string;
  /** The label's color, its icon's too. */
  label: string;
  /** The chip's words: what it says and its button. */
  words: { label: string; take: string };
}

// A navigation the overlay's Take over starts, which never leaves it.
const TAKE_OVER_URL = "https://take-over.invalid/";

const CURSOR_CLICK_PATH =
  "M88,24V16a8,8,0,0,1,16,0v8a8,8,0,0,1-16,0ZM16,104h8a8,8,0,0,0,0-16H16a8,8,0,0,0,0,16ZM124.42,39.16a8,8,0,0,0,10.74-3.58l8-16a8,8,0,0,0-14.31-7.16l-8,16A8,8,0,0,0,124.42,39.16Zm-96,81.69-16,8a8,8,0,0,0,7.16,14.31l16-8a8,8,0,1,0-7.16-14.31ZM219.31,184a16,16,0,0,1,0,22.63l-12.68,12.68a16,16,0,0,1-22.63,0L132.7,168,115,214.09c0,.1-.08.21-.13.32a15.83,15.83,0,0,1-14.6,9.59l-.79,0a15.83,15.83,0,0,1-14.41-11L32.8,52.92A16,16,0,0,1,52.92,32.8L213,85.07a16,16,0,0,1,1.41,29.8l-.32.13L168,132.69ZM208,195.31,156.69,144h0a16,16,0,0,1,4.93-26l.32-.14,45.95-17.64L48,48l52.2,159.86,17.65-46c0-.11.08-.22.13-.33a16,16,0,0,1,11.69-9.34,16.72,16.72,0,0,1,3-.28,16,16,0,0,1,11.3,4.69L195.31,208Z";
const HAND_PATH =
  "M188,48a27.75,27.75,0,0,0-12,2.71V44a28,28,0,0,0-54.65-8.6A28,28,0,0,0,80,60v64l-3.82-6.13a28,28,0,0,0-48.6,27.82c16,33.77,28.93,57.72,43.72,72.69C86.24,233.54,103.2,240,128,240a88.1,88.1,0,0,0,88-88V76A28,28,0,0,0,188,48Zm12,104a72.08,72.08,0,0,1-72,72c-20.38,0-33.51-4.88-45.33-16.85C69.44,193.74,57.26,171,41.9,138.58a6.36,6.36,0,0,0-.3-.58,12,12,0,0,1,20.79-12,1.76,1.76,0,0,0,.14.23l18.67,30A8,8,0,0,0,96,152V60a12,12,0,0,1,24,0v60a8,8,0,0,0,16,0V44a12,12,0,0,1,24,0v76a8,8,0,0,0,16,0V76a12,12,0,0,1,24,0Z";

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const icon = (path: string) =>
  `<svg viewBox="0 0 256 256" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="${path}"/></svg>`;

/** The overlay's page: transparent but for the glow and the chip. */
function popupAgentOverlayPage(look: PopupAgentOverlayLook): string {
  const css = (value: string) => value.replace(/[;{}<>]/g, "");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;cursor:default;user-select:none;-webkit-user-select:none;font:12.5px system-ui,-apple-system,sans-serif}
.glow{position:fixed;inset:0;border-radius:0 0 10px 10px;box-shadow:${css(look.glow)};animation:breathe 2.4s ease-in-out infinite alternate}
@keyframes breathe{from{opacity:.75}to{opacity:1}}
.foot{position:fixed;inset:auto 0 16px 0;display:flex;justify-content:center}
.chip{display:flex;align-items:center;gap:4px;height:32px;box-sizing:border-box;padding:0 4px 0 12px;border-radius:999px;border:1px solid ${css(look.chip.border)};background:${css(look.chip.background)};color:${css(look.chip.color)};box-shadow:0 4px 6px -1px rgb(0 0 0/.1),0 2px 4px -2px rgb(0 0 0/.1)}
.label{display:flex;align-items:center;gap:4px;padding-right:6px;color:${css(look.label)}}
.rule{width:1px;height:16px;background:${css(look.chip.border)}}
a{display:flex;align-items:center;gap:4px;height:24px;padding:0 8px;border-radius:999px;color:inherit;text-decoration:none}
a:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
@media (prefers-reduced-motion:reduce){.glow{animation:none}}
</style></head><body><div class="glow"></div><div class="foot"><div class="chip" role="status">
<span class="label">${icon(CURSOR_CLICK_PATH)}${escapeHtml(look.words.label)}</span><span class="rule"></span>
<a href="${TAKE_OVER_URL}">${icon(HAND_PATH)}${escapeHtml(look.words.take)}</a>
</div></div><script>
const chip = document.querySelector(".chip");
for (const type of ["mousedown", "contextmenu", "wheel"]) {
  addEventListener(type, (event) => {
    if (chip.contains(event.target)) return;
    event.preventDefault();
    if (type === "mousedown" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      chip.animate([0, -10, 10, -7, 7, -3, 0].map((x) => ({ transform: "translateX(" + x + "px)" })), { duration: 400, easing: "ease-out" });
    }
  }, { passive: false });
}
</script></body></html>`;
}

/**
 * Lays the overlay over a popup's view in its window, placed where the
 * popup is and shown while it is, until `close`. `onTakeOver` hears the
 * chip's Take over.
 */
export function openPopupAgentOverlay({
  look,
  onTakeOver,
  popupView,
  window,
}: {
  look: PopupAgentOverlayLook;
  onTakeOver: () => void;
  popupView: WebContentsView;
  window: BrowserWindow;
}) {
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      javascript: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  view.setBackgroundColor("#00000000");
  const place = (bounds: Electron.Rectangle | null) => {
    if (bounds === null) {
      view.setVisible(false);
      return;
    }
    view.setBounds(bounds);
    view.setVisible(true);
  };
  place(popupView.getVisible() ? popupView.getBounds() : null);
  // Last added is drawn on top, over the popup's view.
  window.contentView.addChildView(view);
  const page = view.webContents;
  page.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (url === TAKE_OVER_URL) {
      onTakeOver();
    }
  });
  page.setWindowOpenHandler(() => ({ action: "deny" }));
  void page
    .loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(popupAgentOverlayPage(look))}`,
    )
    .catch(() => undefined);
  const close = () => {
    if (!window.isDestroyed()) {
      window.contentView.removeChildView(view);
    }
    if (!page.isDestroyed()) {
      page.close();
    }
  };
  return { close, place };
}
