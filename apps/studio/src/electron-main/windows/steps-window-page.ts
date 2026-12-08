import { APP_NAME } from "@instrument-org/shared";

import { BESIDE_GAP } from "./steps-window-place";

/**
 * What a steps card shows and the page that draws it: a page with no script
 * and nothing loaded from outside, whose buttons are links the window reads
 * rather than follows.
 */

/** The links the card's buttons are. */
export const ACTION_SCHEME = "steps:";
/** The card's width, without the room around it. */
export const CARD_WIDTH = 320;
/**
 * The clear room around the card inside its window, for its shadow and its
 * tail. As wide as the gap it keeps from the window it stands beside, so its
 * own window stops at that window's edge and takes no click meant for it.
 */
export const CARD_ROOM = BESIDE_GAP;

/** One step: what to do, a line more about it, and the keys that do it. */
interface StepLine {
  detail?: string;
  /** The keys of a shortcut the app's maker documents, held key first. */
  keys?: string[];
  text: string;
}

/** What the card says once its steps are done. */
export type DoneView = {
  button?: { action: string; label: string };
  done: string;
  title: string;
};

export type StepsView =
  | DoneView
  | {
      /** One sentence, for a single thing to do. */
      line: string;
      title: string;
      /** Under it: what the card is waiting on. */
      waiting?: string;
    }
  | {
      steps: StepLine[];
      title: string;
      waiting?: string;
    };

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const waitingLine = (waiting: string | undefined) =>
  waiting
    ? `<p class="waiting"><span class="spinner"></span>${escapeHtml(waiting)}</p>`
    : "";

/** One view of the card, as a page with no script and nothing loaded from outside. */
export function page(
  view: StepsView,
  { icon, isDraggable }: { icon: string; isDraggable: boolean },
) {
  const mark = icon ? `<img src="${icon}" alt="">` : "";
  const body =
    "steps" in view
      ? `<ol>${view.steps
          .map(
            (step, index) =>
              `<li><span class="number">${index + 1}</span><div><p class="step"><span>${escapeHtml(step.text)}</span>${
                step.keys?.length
                  ? `<kbd>${step.keys.map(escapeHtml).join(" ")}</kbd>`
                  : ""
              }</p>${step.detail ? `<p class="detail">${escapeHtml(step.detail)}</p>` : ""}</div></li>`,
          )
          .join("")}</ol>${waitingLine(view.waiting)}`
      : "line" in view
        ? // The app is named as the other app's list shows it: its icon, then its name.
          `<p class="line">${escapeHtml(view.line).replace(
            escapeHtml(APP_NAME),
            `<b>${mark}${escapeHtml(APP_NAME)}</b>`,
          )}</p>${waitingLine(view.waiting)}`
        : `<p class="done"><span class="check">✓</span>${escapeHtml(view.done)}</p>${
            view.button
              ? `<a class="button" href="${ACTION_SCHEME}${encodeURIComponent(view.button.action)}" draggable="false">${escapeHtml(view.button.label)}</a>`
              : ""
          }`;
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(view.title)}</title>
<style>
:root { color-scheme: dark; --bg: #2b2b2d; --edge: #48484b; --fg: #f5f5f7; --muted: #a1a1a6; --chip: rgb(255 255 255 / .12); }
html, body { margin: 0; background: transparent; color: var(--fg); font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; -webkit-user-select: none; user-select: none; cursor: default; }
main { position: relative; margin: ${CARD_ROOM}px; padding-bottom: 12px; border: 1px solid var(--edge); border-radius: 10px; background: var(--bg); box-shadow: 0 3px 11px rgb(0 0 0 / .3); }
/* The tail is one shape with the card: the card's color over the card's edge where they meet, and the same edge on its two outer sides. */
main::before { content: ""; position: absolute; top: 15px; width: 12px; height: 12px; background: var(--bg); transform: rotate(45deg); display: none; }
body[data-tail="left"] main::before { display: block; left: -7px; border-left: 1px solid var(--edge); border-bottom: 1px solid var(--edge); }
body[data-tail="right"] main::before { display: block; right: -7px; border-right: 1px solid var(--edge); border-top: 1px solid var(--edge); }
header { position: relative; display: flex; align-items: center; gap: 8px; padding: 10px 8px 6px 12px; ${isDraggable ? "-webkit-app-region: drag;" : ""} }
header img { flex: none; width: 18px; height: 18px; }
.title { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
header a { display: grid; place-items: center; flex: none; width: 22px; height: 22px; border-radius: 6px; color: var(--muted); text-decoration: none; font-size: 15px; line-height: 1; -webkit-app-region: no-drag; cursor: default; }
header a:hover { background: var(--chip); color: var(--fg); }
header a:active { background: rgb(255 255 255 / .2); }
p { margin: 0; }
ol { list-style: none; margin: 0; padding: 2px 12px 0; display: flex; flex-direction: column; gap: 8px; }
li { display: flex; gap: 10px; }
li > div { flex: 1; min-width: 0; }
.number { display: grid; place-items: center; flex: none; width: 18px; height: 18px; border-radius: 50%; background: var(--chip); color: var(--muted); font-size: 10px; font-weight: 600; }
.step { display: flex; align-items: baseline; gap: 8px; font-weight: 600; }
.step span { flex: 1; min-width: 0; }
kbd { flex: none; padding: 0 5px; border-radius: 4px; background: var(--chip); color: var(--fg); font: 500 11px/16px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
.detail { color: var(--muted); }
.line { padding: 2px 12px 0; }
.line b { font-weight: 600; white-space: nowrap; }
.line img { width: 14px; height: 14px; margin-right: 4px; vertical-align: -2px; }
.waiting { display: flex; align-items: center; gap: 6px; padding: 10px 12px 0; color: var(--muted); font-size: 12px; }
.spinner { flex: none; width: 9px; height: 9px; border: 1.5px solid var(--muted); border-right-color: transparent; border-radius: 50%; animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .spinner { animation: none; } }
.done { display: flex; align-items: center; gap: 8px; padding: 2px 12px 0; }
.check { display: grid; place-items: center; flex: none; width: 16px; height: 16px; border: 1px solid var(--muted); border-radius: 50%; color: var(--muted); font-size: 10px; }
a.button { display: block; margin: 10px 12px 0; padding: 4px 12px; border-radius: 6px; background: rgb(255 255 255 / .16); color: var(--fg); text-align: center; text-decoration: none; cursor: default; }
a.button:hover { background: rgb(255 255 255 / .22); }
a.button:active { background: rgb(255 255 255 / .3); }
/* A link or picture dragged off the card would leave it as its address. */
a, img { -webkit-user-drag: none; }
</style></head>
<body><main>
<header>${mark}<p class="title">${escapeHtml(view.title)}</p><a href="${ACTION_SCHEME}close" draggable="false" aria-label="Close">×</a></header>
${body}
</main></body></html>`;
}
