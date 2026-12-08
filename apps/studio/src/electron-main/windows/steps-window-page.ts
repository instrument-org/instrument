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
    }
  | {
      steps: StepLine[];
      title: string;
    };

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A view's own part of the card, under its head. `mark` is the app's icon as an image, or nothing. */
function bodyOf(view: StepsView, mark: string) {
  if ("steps" in view) {
    return `<ol>${view.steps
      .map(
        (step, index) =>
          `<li style="--order:${index}"><span class="number">${index + 1}</span><div><p class="step"><span>${escapeHtml(step.text)}</span>${
            step.keys?.length
              ? `<kbd>${step.keys.map(escapeHtml).join(" ")}</kbd>`
              : ""
          }</p>${step.detail ? `<p class="detail">${escapeHtml(step.detail)}</p>` : ""}</div></li>`,
      )
      .join("")}</ol>`;
  }
  if ("line" in view) {
    // The app is named as the other app's list shows it: its icon, then its name.
    return `<p class="line">${escapeHtml(view.line).replace(
      escapeHtml(APP_NAME),
      `<b>${mark}${escapeHtml(APP_NAME)}</b>`,
    )}</p>`;
  }
  return `<p class="done"><span class="check"><svg viewBox="0 0 16 16"><path d="M4.4 8.4l2.4 2.4 4.8-5.3"/></svg></span>${escapeHtml(view.done)}</p>${
    view.button
      ? `<a class="button" href="${ACTION_SCHEME}${encodeURIComponent(view.button.action)}" draggable="false">${escapeHtml(view.button.label)}</a>`
      : ""
  }`;
}

/**
 * The card's first view, as a page with no script and nothing loaded from
 * outside. Nothing of the card shows until the window marks the page's body
 * with `data-arrive`: `first` when the card comes up, which brings its steps
 * in one after another, and `again` each time it comes back.
 */
export function page(
  view: StepsView,
  { icon, isDraggable }: { icon: string; isDraggable: boolean },
) {
  const mark = icon ? `<img src="${icon}" alt="">` : "";
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(view.title)}</title>
<style>
/* The brand colors are the app's own brand-500, 600 and 700. */
:root { color-scheme: dark; --bg: #2b2b2d; --edge: #48484b; --fg: #f5f5f7; --muted: #a1a1a6; --chip: rgb(255 255 255 / .12); --brand: #0b6056; --brand-over: #0e7869; --brand-pressed: #0a4a42; }
html, body { margin: 0; background: transparent; color: var(--fg); font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; -webkit-user-select: none; user-select: none; cursor: default; }
main { position: relative; margin: ${CARD_ROOM}px; padding-bottom: 12px; border: 1px solid var(--edge); border-radius: 10px; background: var(--bg); box-shadow: 0 3px 11px rgb(0 0 0 / .3); }
body:not([data-arrive]) main { opacity: 0; }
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
.done { display: flex; align-items: center; gap: 8px; padding: 2px 12px 0; }
.check { display: grid; place-items: center; flex: none; width: 18px; height: 18px; border-radius: 50%; background: var(--brand); color: #fff; }
.check svg { width: 14px; height: 14px; }
.check path { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; stroke-dasharray: 11; }
a.button { display: block; margin: 12px 12px 0; padding: 6px 12px; border-radius: 6px; background: var(--brand); color: #fff; font-weight: 500; text-align: center; text-decoration: none; cursor: default; }
a.button:hover { background: var(--brand-over); }
a.button:active { background: var(--brand-pressed); }
/* A link or picture dragged off the card would leave it as its address. */
a, img { -webkit-user-drag: none; }
/* A view the card turns into stands over the one before it, which fades under it while the card takes its new height. */
.turning { position: relative; height: var(--to); overflow: clip; }
.was { position: absolute; inset: 0 0 auto; pointer-events: none; }
@keyframes settle { from { opacity: 0; transform: translateY(-12px); } }
@keyframes step-in { from { opacity: 0; transform: translateY(-5px); } }
@keyframes turn-height { from { height: var(--from); } }
@keyframes was-out { to { opacity: 0; } }
@keyframes fade-in { from { opacity: 0; } }
@keyframes check-pop { from { opacity: 0; transform: scale(.4); } 60% { opacity: 1; transform: scale(1.12); } }
@keyframes tick-draw { from { stroke-dashoffset: 11; } }
@keyframes button-up { from { opacity: 0; transform: translateY(6px); } }
@media (prefers-reduced-motion: no-preference) {
  body[data-arrive] main { animation: settle .28s ease-out both; }
  body[data-arrive="first"] li { animation: step-in .22s ease-out both; animation-delay: calc(.3s + var(--order) * .2s); }
  .turning { animation: turn-height .3s ease-in-out .02s both; }
  .was { animation: was-out .15s linear both; }
  .turning .done { animation: fade-in .18s ease-out .14s both; }
  .turning .check { animation: check-pop .3s ease-out .16s both; }
  .turning .check path { animation: tick-draw .35s ease-out .32s both; }
  .turning a.button { animation: button-up .26s ease-out .76s both; }
}
@media (prefers-reduced-motion: reduce) {
  .was { display: none; }
}
</style></head>
<body><main>
<header>${mark}<p class="title">${escapeHtml(view.title)}</p><a href="${ACTION_SCHEME}close" draggable="false" aria-label="Close">×</a></header>
<div class="body">${bodyOf(view, mark)}</div>
</main></body></html>`;
}

/** How long a card takes to turn into its next view, after which its window may take the new height. */
export const TURN_MS = 1100;

/**
 * What the window runs in the page to turn the card into `view` with no
 * page loaded in between: the view before stays under the new one while the
 * card changes height. It answers with the card's height once it has turned.
 * The words are drawn as text, as the page's own are.
 */
export function turnScript(view: StepsView, { icon }: { icon: string }) {
  const mark = icon ? `<img src="${icon}" alt="">` : "";
  return `(() => {
  const main = document.querySelector("main");
  const was = main.querySelector(".body");
  const before = main.getBoundingClientRect().height;
  const from = was.getBoundingClientRect().height;
  // The steps came in one after another under "first", and would again on being moved.
  document.body.dataset.arrive = "again";
  main.querySelector(".title").textContent = ${JSON.stringify(view.title)};
  document.title = ${JSON.stringify(view.title)};
  const body = document.createElement("div");
  body.className = "body turning";
  const now = document.createElement("div");
  now.innerHTML = ${JSON.stringify(bodyOf(view, mark))};
  body.append(now);
  was.replaceWith(body);
  was.className = "was";
  body.prepend(was);
  const to = now.getBoundingClientRect().height;
  body.style.setProperty("--from", from + "px");
  body.style.setProperty("--to", to + "px");
  return Math.ceil(before - from + to);
})()`;
}
