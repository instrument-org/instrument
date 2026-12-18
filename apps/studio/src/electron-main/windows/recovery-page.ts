import { APP_NAME } from "@instrument-org/shared";

/**
 * What the recovery window shows and the page that draws it: a page with no
 * script and nothing loaded from outside. Its buttons submit one form to an
 * address the window reads rather than follows, so what was typed in the
 * email field comes with every one of them.
 */

/** The scheme of the addresses the page's buttons submit to. */
const ACTION_SCHEME = "recovery:";

const ACTIONS = [
  "back",
  "check-for-updates",
  "download",
  "hide-log",
  "install-update",
  "save-log",
  "send-log",
  "show-log",
  "try-again",
] as const;

export type RecoveryAction = (typeof ACTIONS)[number];

type Button = { action: RecoveryAction; label: string; primary?: true };

/** The card that offers to send the startup log. */
export type LogCard =
  | {
      state: "asking" | "sending";
      email: string;
      /** The whole text that is sent, shown once asked for. */
      log: string;
      isLogShown: boolean;
      /** What went wrong the last time it was sent, and whether keeping a copy would help. */
      problem?: { offersCopy: boolean; text: string };
      /** Whether a copy was saved since. */
      isSaved: boolean;
    }
  | { state: "sent"; email: string };

export type RecoveryView = {
  buttons: Button[];
  card?: LogCard;
  line?: string;
  /** How far a download has come, 0 to 100. */
  progress?: number;
  title: string;
};

/** What a submitted address asks for, with the email field's text from a view that has one; undefined for any other address. */
export function readAction(
  address: string,
): { action: RecoveryAction; email?: string } | undefined {
  if (!address.startsWith(ACTION_SCHEME)) {
    return undefined;
  }
  const [name, query] = address.slice(ACTION_SCHEME.length).split("?");
  const action = ACTIONS.find((each) => each === name);
  return (
    action && {
      action,
      email: new URLSearchParams(query).get("email")?.trim(),
    }
  );
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buttonOf({
  action,
  className = "outline",
  disabled = false,
  label,
}: {
  action: RecoveryAction;
  className?: string;
  disabled?: boolean;
  label: string;
}) {
  return `<button class="${className}" formaction="${ACTION_SCHEME}${action}"${disabled ? " disabled" : ""}>${label}</button>`;
}

function cardOf(card: LogCard) {
  if (card.state === "sent") {
    return `<section><p class="sent"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.4"/><path d="M5.3 8.2l1.9 1.9 3.6-4"/></svg>Thanks! Log sent.${card.email ? ` Replies go to ${escapeHtml(card.email)}.` : ""}</p>${buttonOf({ action: "download", className: "quiet", label: `Download ${APP_NAME} from the website` })}</section>`;
  }
  const isSending = card.state === "sending";
  const disclosure = `<button class="disclosure" aria-expanded="${card.isLogShown ? "true" : "false"}" formaction="${ACTION_SCHEME}${card.isLogShown ? "hide-log" : "show-log"}"><svg viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5"/></svg>See what’s sent</button>`;
  return `<section>
<label for="email">Send the startup log to the ${APP_NAME} team to get help.</label>
<div class="send"><input id="email" name="email" type="text" inputmode="email" autocomplete="off" spellcheck="false" maxlength="254" placeholder="Your email (optional)" value="${escapeHtml(card.email)}">${buttonOf({ action: "send-log", disabled: isSending, label: isSending ? "Sending…" : "Send log" })}</div>
${
  card.problem
    ? `<div class="problem"><p role="alert">${card.problem.text}</p>${card.problem.offersCopy ? (card.isSaved ? "<p>Log saved</p>" : buttonOf({ action: "save-log", className: "ghost", label: "Save log…" })) : ""}</div>`
    : ""
}${disclosure}${card.isLogShown ? `<pre tabindex="0">${escapeHtml(card.log)}</pre>` : ""}
</section>`;
}

/** The page's contents for a view, which replace the ones before in the page already loaded. */
export function contentsOf(view: RecoveryView, icon: string): string {
  return `<header>${icon ? `<img src="${icon}" alt="">` : ""}<div><h1>${escapeHtml(view.title)}</h1>${view.line ? `<p>${escapeHtml(view.line)}</p>` : ""}</div></header>
${view.card ? cardOf(view.card) : ""}
${view.progress === undefined ? "" : `<div class="progress"><div style="width: ${Math.max(0, Math.min(100, view.progress)).toFixed(1)}%"></div></div>`}
${
  view.buttons.length > 0
    ? `<footer>${view.buttons.map(({ action, label, primary }) => buttonOf({ action, className: primary ? "primary" : "outline", label })).join("")}</footer>`
    : ""
}`;
}

/** The page with its first view. `titleBarHeight` is the room left for the window's own buttons. */
export function page(
  view: RecoveryView,
  { icon, titleBarHeight }: { icon: string; titleBarHeight: number },
): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${APP_NAME}</title>
<style>
/* The app's own colors (globals.css): gray-50 to gray-950, brand-500 to 700 and error-500. */
:root { color-scheme: light dark; --bg: #fafaf9; --fg: #171412; --muted: #79716b; --fill: #f5f5f4; --border: #e7e5e4; --field: #fff; --over: rgb(23 20 18 / .04); --pressed: rgb(23 20 18 / .07); --destructive: #b4324f; --ring: rgb(168 162 158 / .5); --brand: #0b6056; --brand-over: #0a5b52; --brand-pressed: #0a4a42; }
@media (prefers-color-scheme: dark) { :root { --bg: #1c1917; --fg: #fff; --muted: rgb(255 255 255 / .6); --fill: rgb(255 255 255 / .08); --border: rgb(255 255 255 / .1); --field: rgb(255 255 255 / .03); --over: rgb(255 255 255 / .06); --pressed: rgb(255 255 255 / .04); --destructive: #ef6b82; --ring: rgb(255 255 255 / .25); --brand-over: #0e7869; } }
* { box-sizing: border-box; }
html, body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/20px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; -webkit-user-select: none; user-select: none; cursor: default; overflow: hidden; }
.bar { height: ${titleBarHeight}px; -webkit-app-region: drag; }
form { display: flex; flex-direction: column; gap: 20px; margin: 0; padding: 16px 28px 24px; }
header { display: flex; gap: 16px; }
header img { flex: none; width: 48px; height: 48px; }
header div { min-width: 0; }
h1 { margin: 0 0 4px; font-size: 16px; font-weight: 600; line-height: 24px; text-wrap: balance; }
p { margin: 0; }
header p { color: var(--muted); }
section { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px; border: 1px solid var(--border); border-radius: 12px; }
.send { display: flex; gap: 8px; width: 100%; }
input { flex: 1; min-width: 0; height: 32px; padding: 0 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--field); color: var(--fg); font: inherit; outline: none; }
input::placeholder { color: var(--muted); }
button { flex: none; height: 32px; padding: 0 12px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--fg); font: inherit; font-weight: 500; white-space: nowrap; cursor: default; outline: none; }
input:focus-visible, button:focus-visible, pre:focus-visible { outline: 3px solid var(--ring); outline-offset: 0; }
button.outline { border-color: var(--border); color: var(--muted); }
button.outline:hover:enabled, button.ghost:hover { background: var(--over); color: var(--fg); }
button.outline:active:enabled, button.ghost:active { background: var(--pressed); }
button.primary { background: var(--brand); color: #fff; }
button.primary:hover { background: var(--brand-over); }
button.primary:active { background: var(--brand-pressed); }
button:disabled { opacity: .5; }
button.disclosure, button.quiet { display: inline-flex; align-items: center; gap: 6px; height: 20px; padding: 0; border: 0; border-radius: 4px; color: var(--muted); font-size: 13px; font-weight: 400; }
button.disclosure:hover, button.quiet:hover { color: var(--fg); }
svg { flex: none; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
.disclosure svg { width: 12px; height: 12px; }
.disclosure[aria-expanded="true"] svg { transform: rotate(90deg); }
pre { width: 100%; max-height: 220px; margin: 0; padding: 12px; overflow: auto; border-radius: 8px; background: var(--fill); font: 12px/19px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; outline: none; -webkit-user-select: text; user-select: text; }
.problem { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; font-size: 13px; }
.problem p { color: var(--muted); }
.problem p[role="alert"] { color: var(--destructive); }
.sent { display: flex; align-items: flex-start; gap: 10px; overflow-wrap: anywhere; }
.sent svg { width: 18px; height: 18px; margin-top: 1px; }
.progress { height: 4px; overflow: hidden; border-radius: 2px; background: var(--border); }
.progress > div { height: 100%; background: var(--brand); }
footer { display: flex; justify-content: flex-end; gap: 8px; }
</style></head>
<body><main>${titleBarHeight > 0 ? '<div class="bar"></div>' : ""}<form action="${ACTION_SCHEME}send-log">${contentsOf(view, icon)}</form></main></body></html>`;
}
