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

/** One step: what to do, the keys that do it, a few quieter words on the same line, and a line more about it. */
interface StepLine {
  /** A few words more on the step's own line, with their own comma where they follow one. */
  after?: string;
  detail?: string;
  /** The keys of a shortcut the app's maker documents, held key first. */
  keys?: string[];
  text: string;
}

/** What the card says once its steps are done. */
export type DoneView = {
  button?: { action: string; label: string };
  done: string;
  /** Whether more of the setup is still to do back in the app, so the two apps' icons stay apart. */
  isPartway?: boolean;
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

/** A step's quieter words, a space after the step unless they open with their own comma. */
function afterOf(after: string) {
  return `<span class="after">${/^[,.;:]/.test(after) ? "" : " "}${escapeHtml(after)}</span>`;
}

/**
 * The head of a card that stands beside another app, whose icon is
 * `beside`: both apps' icons with arrows between them, which a done view
 * turns into a check on a line joining the two, over the card's title.
 */
function pairHead(title: string, mark: string, beside: string) {
  return `<header class="pair"><a href="${ACTION_SCHEME}close" draggable="false" aria-label="Close">×</a><div class="icons">${mark}<span class="between"><svg class="arrows" viewBox="0 0 16 16"><path d="M2.5 5.25h11m-2.75-2.75 2.75 2.75-2.75 2.75M13.5 10.75h-11m2.75-2.75L2.5 10.75l2.75 2.75"/></svg><span class="join"></span><span class="tick"><svg viewBox="0 0 16 16"><path d="M4.4 8.4l2.4 2.4 4.8-5.3"/></svg></span></span><img src="${beside}" alt=""></div><p class="title">${escapeHtml(title)}</p></header>`;
}

/** Whether a view joins the two apps' icons: a done one with nothing of the setup left to do. */
function isJoined(view: StepsView) {
  return "done" in view && !view.isPartway;
}

/** What a view's head says: its title, or under the two joined icons what is done, as a heading with no full stop. */
function headingOf(view: StepsView, isPaired: boolean) {
  return isPaired && "done" in view && isJoined(view)
    ? view.done.replace(/\.$/, "")
    : view.title;
}

/** A view's own part of the card, under its head. `mark` is the app's icon as an image, or nothing; under the two joined icons a done view is its button alone, the head saying the rest. */
function bodyOf(view: StepsView, mark: string, isPaired: boolean) {
  if ("steps" in view) {
    return `<ol>${view.steps
      .map(
        (step, index) =>
          `<li style="--order:${index}"><span class="number">${index + 1}</span><div><p class="step"><span>${escapeHtml(step.text)}</span>${
            step.keys?.length
              ? `<kbd>${step.keys.map(escapeHtml).join(" ")}</kbd>`
              : ""
          }${step.after ? afterOf(step.after) : ""}</p>${step.detail ? `<p class="detail">${escapeHtml(step.detail)}</p>` : ""}</div></li>`,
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
  return `${isPaired && isJoined(view) ? "" : `<p class="done"><span class="check"><svg viewBox="0 0 16 16"><path d="M4.4 8.4l2.4 2.4 4.8-5.3"/></svg></span>${escapeHtml(view.done)}</p>`}${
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
  {
    beside,
    icon,
    isDraggable,
  }: {
    /** The icon of the app the card stands beside, which puts both apps' icons on top. */
    beside?: string;
    icon: string;
    isDraggable: boolean;
  },
) {
  const mark = icon ? `<img src="${icon}" alt="">` : "";
  const isPaired = Boolean(beside && icon);
  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(view.title)}</title>
<style>
/* The brand colors are the app's own brand-500, 600 and 700. */
:root { color-scheme: dark; --bg: #2b2b2d; --edge: #48484b; --fg: #f5f5f7; --muted: #a1a1a6; --chip: rgb(255 255 255 / .12); --brand: #0b6056; --brand-over: #0e7869; --brand-pressed: #0a4a42; }
html, body { margin: 0; background: transparent; color: var(--fg); font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; -webkit-user-select: none; user-select: none; cursor: default; }
main { position: relative; margin: ${CARD_ROOM}px; padding-bottom: 12px; border: 1px solid var(--edge); border-radius: 16px; background: var(--bg); box-shadow: 0 3px 11px rgb(0 0 0 / .3); }
/* A box of steps, and a button under the two icons, sit 8px in on every side. */
main:has(ol), main.paired { padding-bottom: 8px; }
body:not([data-arrive]) main { opacity: 0; }
/* The tail is one shape with the card: the card's color over the card's edge where they meet, and the same edge on its two outer sides. */
main::before { content: ""; position: absolute; top: 24px; width: 14px; height: 14px; background: var(--bg); transform: rotate(45deg); display: none; }
body[data-tail="left"] main::before { display: block; left: -8px; border-left: 1px solid var(--edge); border-bottom: 1px solid var(--edge); border-bottom-left-radius: 4px; }
body[data-tail="right"] main::before { display: block; right: -8px; border-right: 1px solid var(--edge); border-top: 1px solid var(--edge); border-top-right-radius: 4px; }
header { position: relative; display: flex; align-items: center; gap: 8px; padding: 10px 8px 6px 12px; ${isDraggable ? "-webkit-app-region: drag;" : ""} }
header img { flex: none; width: 18px; height: 18px; }
.title { flex: 1; min-width: 0; margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
header a { display: grid; place-items: center; flex: none; width: 22px; height: 22px; border-radius: 6px; color: var(--muted); text-decoration: none; font-size: 15px; line-height: 1; -webkit-app-region: no-drag; cursor: default; }
header a:hover { background: var(--chip); color: var(--fg); }
header a:active { background: rgb(255 255 255 / .2); }
p { margin: 0; }
/* The steps are in a box of their own, its corners the card's less the 8px between them, joined by a line down through their numbers. */
ol { list-style: none; margin: 6px 8px 0; padding: 12px; border-radius: 8px; background: rgb(255 255 255 / .035); display: flex; flex-direction: column; }
.paired ol { margin-top: 16px; }
li { position: relative; display: flex; gap: 10px; padding-bottom: 10px; }
li:last-child { padding-bottom: 0; }
li:not(:last-child)::before { content: ""; position: absolute; top: 20px; bottom: 0; left: 9.5px; width: 1px; background: rgb(255 255 255 / .16); }
li > div { flex: 1; min-width: 0; padding-top: 1px; }
.number { position: relative; display: grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: 50%; background: #4a4a4d; color: #d1d1d6; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
.step { font-weight: 500; }
kbd { display: inline-block; margin-left: 6px; padding: 2px 6px; border-radius: 5px; background: var(--chip); color: var(--fg); font: 500 11px/14px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; vertical-align: 1px; }
.after { color: var(--muted); font-weight: 400; }
.detail { color: var(--muted); }
/* Beside another app, both apps' icons are on top with the title under them. */
header.pair { display: block; padding: 20px 12px 0; text-align: center; }
header.pair a { position: absolute; top: 10px; right: 10px; }
.icons { display: flex; align-items: center; justify-content: center; }
header.pair .icons img { width: 40px; height: 40px; }
/* The room between the icons, 4px clear of each: 24px for the arrows, 56px for the line that joins them once done. */
.between { position: relative; display: grid; place-items: center; width: 24px; height: 24px; margin: 0 4px; }
main[data-done] .between { width: 56px; }
.arrows { position: absolute; width: 16px; height: 16px; color: var(--muted); }
.arrows path { fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
.join { position: absolute; inset: 50% 0 auto; height: 2px; margin-top: -1px; border-radius: 1px; background: linear-gradient(90deg, #17796b66, #17796b 30%, #17796b 70%, #17796b66); }
.tick { position: relative; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--brand-over); color: #fff; box-shadow: 0 0 0 2px var(--bg); }
.tick svg { width: 16px; height: 16px; }
.tick path { fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
main:not([data-done]) .join { opacity: 0; transform: scaleX(0); }
main:not([data-done]) .tick { opacity: 0; transform: scale(.4); }
main[data-done] .arrows { opacity: 0; }
header.pair .title { margin-top: 12px; overflow: visible; white-space: normal; font-size: 14px; }
.paired a.button { margin: 16px 8px 0; border-radius: 8px; }
.line { padding: 2px 12px 0; }
.line b { font-weight: 600; white-space: nowrap; }
.line img { width: 14px; height: 14px; margin-right: 4px; vertical-align: -2px; }
.done { display: flex; align-items: center; gap: 8px; padding: 2px 12px 0; }
/* Under the two icons a sentence has the box the steps have, and a done line is centered as the title is. */
.paired .line { margin: 16px 8px 0; padding: 12px; border-radius: 8px; background: rgb(255 255 255 / .035); }
.paired .done { justify-content: center; padding-top: 12px; }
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
  /* Once done the icons ease apart with a slight overshoot, the arrows fade, the line grows from its middle and the check pops in. */
  .between { transition: width .4s cubic-bezier(.3, 1.45, .6, 1); }
  .arrows { transition: opacity .15s linear; }
  .join { transition: opacity .2s ease-out .05s, transform .35s ease-out .05s; }
  .tick { transition: opacity .15s ease-out .12s, transform .3s cubic-bezier(.3, 1.6, .6, 1) .12s; }
}
@media (prefers-reduced-motion: reduce) {
  .was { display: none; }
}
</style></head>
<body><main${isPaired ? ' class="paired"' : ""}${isJoined(view) ? " data-done" : ""}>
${
  isPaired && beside
    ? pairHead(headingOf(view, true), mark, beside)
    : `<header>${mark}<p class="title">${escapeHtml(view.title)}</p><a href="${ACTION_SCHEME}close" draggable="false" aria-label="Close">×</a></header>`
}
<div class="body">${bodyOf(view, mark, isPaired)}</div>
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
export function turnScript(
  view: StepsView,
  { beside, icon }: { beside?: string; icon: string },
) {
  const mark = icon ? `<img src="${icon}" alt="">` : "";
  const isPaired = Boolean(beside && icon);
  const heading = headingOf(view, isPaired);
  return `(() => {
  const main = document.querySelector("main");
  const was = main.querySelector(".body");
  const before = main.getBoundingClientRect().height;
  const from = was.getBoundingClientRect().height;
  // The steps came in one after another under "first", and would again on being moved.
  document.body.dataset.arrive = "again";
  main.querySelector(".title").textContent = ${JSON.stringify(heading)};
  document.title = ${JSON.stringify(view.title)};
  main.toggleAttribute("data-done", ${JSON.stringify(isJoined(view))});
  const body = document.createElement("div");
  body.className = "body turning";
  const now = document.createElement("div");
  now.innerHTML = ${JSON.stringify(bodyOf(view, mark, isPaired))};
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
