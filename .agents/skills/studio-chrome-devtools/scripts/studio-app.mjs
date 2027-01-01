// The Studio app as a set of primitives to write code against.
//
// `studio-drive.mjs` is one caller of this: a CLI that connects, runs a single
// primitive, and disconnects. The other caller is a script, which connects once
// and composes as many as it likes:
//
//   import { connect } from "./studio-app.mjs";
//
//   const app = await connect();
//   try {
//     await app.click("Skills");
//     await app.waitFor('window.__studioDrive.state().path.startsWith("/skills")');
//     const skills = await app.rpc("workspace.skill.list", {});
//     if (skills.length === 0) await app.click("New skill");
//   } finally {
//     app.close();
//   }
//
// Why that shape matters, measured rather than assumed: a primitive costs 0.3ms
// to 30ms over a held connection, while a command costs about 10s once the model
// round trip to write the next one is counted. Sequences are therefore roughly
// 350x cheaper expressed as code than as a command apiece, and the ones agents
// actually run average under one genuinely unpredictable step per thirteen. The
// point of this module is that the predictable twelve stop costing anything.
//
// Plain functions rather than a step language on purpose. A sequence needs to
// branch on what it found, retry a different way, and loop until something
// settles, and a script already does all three. Anything a caller wants that is
// not here can be reached through `app.eval` or `app.cdp` without waiting for
// this file to grow a verb for it.
//
// Every call appends to `app.trace`, so a run that stops halfway reports what it
// did and where it stopped, rather than leaving the caller to reconstruct it.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { routesNear, routesOf } from "./drive/routes.mjs";

export const CONVENTIONAL_PORT = 48_160;
/** How long a command waits on an instance that is mid-relaunch. */
const RESTART_GRACE_MS = 30_000;
const HANDLE_TIMEOUT_MS = 20_000;
/** How long a window has to load its page and run the renderer's entry. */
const LOADING_TIMEOUT_MS = 60_000;

/** An expected, already-explained failure: reported without a stack trace. */
export class DriveError extends Error {}

export function fail(message) {
  throw new DriveError(message);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The checkout to drive is the one the caller is standing in, not the one this
 * file happens to live in. Those differ whenever a worktree predates the commit
 * that added this script and someone runs it by absolute path from elsewhere,
 * and resolving it the other way round fails in the worst possible manner: it
 * boots the *other* checkout's app, on that checkout's port, and every
 * observation after that is confidently about the wrong code.
 *
 * `git rev-parse --show-toplevel` answers this correctly inside a worktree,
 * which is exactly the case that goes wrong. Falling back to this file's own
 * location keeps it working when run from outside any checkout.
 */
function resolveRepoRoot() {
  try {
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (top && existsSync(path.join(top, "apps/studio"))) {
      return top;
    }
  } catch {
    // Not in a checkout, or no git. Fall through.
  }
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
}

export const REPO_ROOT = resolveRepoRoot();
export const STUDIO_DIR = path.join(REPO_ROOT, "apps/studio");
export const CHECKOUT_KEY = createHash("sha256")
  .update(REPO_ROOT)
  .digest("hex")
  .slice(0, 16);

/**
 * The folders that can hold studio-drive's caches, one folder per checkout in
 * each, and the one to use first. `STUDIO_DRIVE_CACHE_HOME` puts them on
 * another volume while that folder exists; the user's cache folder has them
 * otherwise, so an unplugged drive costs a rebuild and not the boot.
 */
export function driveCacheRoots() {
  const usual =
    process.env.LOCALAPPDATA ??
    (process.platform === "darwin"
      ? path.join(homedir(), "Library", "Caches")
      : (process.env.XDG_CACHE_HOME ?? path.join(homedir(), ".cache")));
  const chosen = process.env.STUDIO_DRIVE_CACHE_HOME;
  const homes = chosen && existsSync(chosen) ? [chosen, usual] : [usual];
  return [...new Set(homes.map((home) => path.join(home, "instrument-studio-drive")))];
}

/** This checkout's folder in the caches. */
export const CHECKOUT_CACHE = path.join(driveCacheRoots()[0], CHECKOUT_KEY);

/**
 * A port derived from the checkout path and the workspace, so every worktree
 * owns a different one, two of them never contend, and one checkout can hold a
 * fixture run and a plain dev run at once. Deterministic on purpose: a scan
 * would hand out whatever happens to be free at that instant, which is how a run
 * ends up on another checkout's window.
 */
export function checkoutPort(workspace) {
  const digest = createHash("sha256")
    .update(workspace ? `${REPO_ROOT}#${workspace}` : REPO_ROOT)
    .digest();
  return CONVENTIONAL_PORT + 1 + (digest.readUInt16BE(0) % 200);
}

// --- the instance record -----------------------------------------------

/**
 * Keyed by checkout so two worktrees driving at once do not read each other's
 * instance, and by workspace so a fixture run and a plain dev run are separate
 * instances rather than one overwriting the other's record. Kept out of the repo
 * so it never shows up in a diff.
 */
export function sessionFile(workspace) {
  const key = workspace ? `${CHECKOUT_KEY}-${workspace}` : CHECKOUT_KEY;
  return path.join(tmpdir(), "instrument-studio-drive", `${key}.json`);
}

export function readSession(workspace) {
  const file = sessionFile(workspace);
  if (!existsSync(file)) {
    return;
  }
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return;
  }
}

export function writeSession(workspace, session) {
  const file = sessionFile(workspace);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(session, undefined, 2));
}

export function isAlive(pid) {
  try {
    // Signal 0 tests for the process without touching it.
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function isPortLive(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Only an explicit port or this checkout's own booted instance. Notably not
 * `REMOTE_DEBUGGING_PORT` from the environment: an inherited value is most
 * likely pointing at whatever someone else already had running, which is the
 * case this is meant to prevent.
 */
export async function resolvePort({ port, workspace } = {}) {
  if (port) {
    return Number(port);
  }

  const session = readSession(workspace);
  if (session && (await isPortLive(session.port))) {
    return session.port;
  }

  // A main-process rebuild relaunches the app: the pid recorded here belongs to
  // the dev server and survives, while the debug port stops answering for a few
  // seconds. That is not "nothing is running", and saying so sends a run off to
  // boot a second instance of what it already has. Wait it out instead, which
  // is also the only alternative to the caller sleeping and retrying by hand.
  if (session && isAlive(session.pid)) {
    console.error(
      `studio-drive: the instance on port ${session.port} is restarting; waiting for it.`,
    );
    const deadline = Date.now() + RESTART_GRACE_MS;
    while (Date.now() < deadline) {
      await sleep(200);
      if (await isPortLive(session.port)) {
        return session.port;
      }
      if (!isAlive(session.pid)) {
        break;
      }
    }
    fail(
      `The instance for this checkout (pid ${session.pid}) stopped answering on port ${session.port} and did not come back.\n` +
        `Its log is ${session.logFile}. Or \`studio-drive.mjs stop\` and boot again.`,
    );
  }

  // `workspace` is the instance key: a fixture's name, or `clean-room-<name>`.
  const target = workspace ? `instance "${workspace}"` : "this checkout";
  const hint = (await isPortLive(CONVENTIONAL_PORT))
    ? `Something is answering on ${CONVENTIONAL_PORT}, but that is the conventional port and is probably a window someone is using. ` +
      `Pass --port ${CONVENTIONAL_PORT} if you mean to drive it anyway.`
    : `Nothing is running for ${target}.`;
  fail(
    `${hint}\nRun \`studio-drive.mjs boot --purpose <purpose>\`${workspace ? " with the same --workspace or --clean-room flag" : ""} to start an instance of your own.`,
  );
}

// --- CDP ----------------------------------------------------------------

/**
 * An app window's page. The window out of sight that mounts an agent's pages
 * while no app window is open (`page-host.ts`) serves the same renderer
 * bundle, under `#/page-host`.
 */
const isAppWindow = (target) => !target.url.includes("#/page-host");

/**
 * The renderer's page: the dev server's `/renderer/`, a build from before the
 * app scheme served it (`file://.../out/renderer/`), or the app scheme's
 * `app` host, which a build serves it from now (`renderer-host.ts`).
 */
const isRendererURL = (url) =>
  url.includes("/renderer/") || /^[a-z][\w+.-]*:\/\/app\/index\.html/.test(url);

async function pickTarget(origin, page = "app") {
  let list;
  try {
    const response = await fetch(`${origin}/json/list`);
    list = await response.json();
  } catch {
    fail(
      `No debug endpoint on ${origin}. Run \`studio-drive.mjs boot --purpose <purpose>\`.`,
    );
  }

  // The window a launch shows in place of the app when it refuses the
  // workspace (workspace-refusal-window.ts): a page of its own, from a data:
  // URL, with no renderer and no `__studioDrive` behind it. A launch's first
  // window shows its shape from a data: URL too (`launch-page.ts`) until the
  // renderer loads over it, which a production build is slow enough to show.
  const refusal = list.find(
    (t) =>
      t.type === "page" &&
      t.url.startsWith("data:text/html") &&
      !t.url.includes("launch-shape"),
  );
  if (page === "refusal") {
    return refusal ?? fail("No window refusing the workspace is open.");
  }
  const windows = list.filter(
    (t) => t.type === "page" && isRendererURL(t.url) && isAppWindow(t),
  );
  if (page.startsWith("window:")) {
    return (
      windows[Number(page.slice("window:".length))] ??
      fail(`No ${page} among ${windows.length} app window(s).`)
    );
  }
  if (page !== "app") {
    fail(
      `--page takes window:<n> or refusal, not ${JSON.stringify(page)}. Setup's steps are in the app window, which is driven with no --page.`,
    );
  }
  if (windows.length > 0) {
    return windows[0];
  }
  if (refusal) {
    fail(
      "The launch refused its workspace, and only that window is open: pass --page refusal to drive it.",
    );
  }
  throw new NoWindowError(
    `The app answers but has no window open (${list.length} debug target(s)).`,
  );
}

/** The window a command talks to is gone. */
export class WindowClosedError extends DriveError {}

/** The window a command talks to is there and no longer answers anything. */
export class WindowStuckError extends DriveError {}

/** How long a command may wait before the window is asked whether it answers at all, and how long it has to. */
const QUIET_MS = 30_000;
const ANSWER_MS = 20_000;

/** The app answers and has no window: one still starting, or with every window closed. */
class NoWindowError extends DriveError {}

/**
 * Opens the app window's connection, waiting for the window while the app is
 * starting or restarting: its debug port answers a while before it has one.
 */
async function openWindow(origin, page) {
  const deadline = Date.now() + HANDLE_TIMEOUT_MS;
  for (;;) {
    try {
      return await openCdp(origin, { failWhenStuck: true, page });
    } catch (error) {
      if (!(error instanceof NoWindowError) || Date.now() > deadline) {
        throw error;
      }
      await sleep(200);
    }
  }
}

/**
 * A raw CDP connection. {@link connect} is what a caller usually wants.
 *
 * With `failWhenStuck`, a window whose page is caught in a loop fails what is
 * waiting on it. A slow command is no such thing: the page answers a question
 * of ours in the meantime.
 */
export async function openCdp(origin, { failWhenStuck = false, page } = {}) {
  const target = await pickTarget(origin, page);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  // Events, as opposed to command replies. A caller that wants them has to say
  // so twice: subscribe here, and enable the domain that emits them
  // (`Runtime.enable` for console output and uncaught exceptions). Without a
  // subscriber they are parsed and dropped, which is what every call that only
  // asks questions wants.
  const listeners = new Set();
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.method !== undefined) {
      for (const listener of listeners) {
        listener(message);
      }
      return;
    }
    const entry = pending.get(message.id);
    if (!entry) {
      return;
    }
    pending.delete(message.id);
    if (message.error) {
      entry.reject(new Error(message.error.message));
    } else {
      entry.resolve(message.result);
    }
  });

  // A page that goes away mid-call (a window closing) never answers. Fail what
  // is waiting rather than leave it unsettled, which ends the process with no
  // result at all.
  /** @type {Error | undefined} */
  let gone;
  const failAll = (error) => {
    for (const entry of pending.values()) {
      entry.reject(error);
    }
    pending.clear();
  };
  let watch;
  socket.addEventListener("close", () => {
    clearInterval(watch);
    gone ??= new WindowClosedError("The window is closed.");
    failAll(
      new WindowClosedError(
        "The window closed while a command was waiting on it.",
      ),
    );
  });

  const send = (method, parameters = {}) => {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      if (gone) {
        reject(gone);
        return;
      }
      pending.set(id, { reject, resolve, sentAt: Date.now() });
      socket.send(JSON.stringify({ id, method, params: parameters }));
    });
  };

  if (failWhenStuck) {
    let askedAt;
    let answeredAt = 0;
    watch = setInterval(() => {
      const now = Date.now();
      if (askedAt !== undefined) {
        if (now - askedAt > ANSWER_MS) {
          clearInterval(watch);
          gone = new WindowStuckError(
            `The window has answered nothing for ${Math.round((now - askedAt + QUIET_MS) / 1000)} s, so its page is caught in a loop, most likely from the last step. Every command will fail until it is stopped and booted again.`,
          );
          failAll(gone);
        }
        return;
      }
      const waitingSince = Math.min(
        ...[...pending.values()].map((entry) => entry.sentAt),
      );
      if (now - Math.max(waitingSince, answeredAt) > QUIET_MS) {
        askedAt = now;
        void send("Runtime.evaluate", { expression: "1" }).then(
          () => {
            askedAt = undefined;
            answeredAt = Date.now();
          },
          () => {},
        );
      }
    }, 1000);
    watch.unref();
  }

  return {
    close: () => {
      clearInterval(watch);
      socket.close();
    },
    /** Subscribe to CDP events. Returns the function that unsubscribes. */
    on: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send,
  };
}

/**
 * What a script asks of the page, as the text the page evaluates: an
 * expression, or a function called there with `args`, which go over as JSON.
 * A function sees the page and its arguments, never the script's variables.
 *
 * Text in the anonymous `function () { ... }` form is called too, because the
 * chrome-devtools CLI's `evaluate_script` next door requires exactly that and
 * the habit carries over. On its own that source is a function *statement*
 * missing a name, so it fails to parse with an error that says nothing about
 * the mismatch.
 */
export function expressionOf(source, args = []) {
  const text = String(source).trim();
  return typeof source === "function" ||
    /^(?:async\s+)?function\s*\(/.test(text)
    ? `(${text})(${args.map((each) => JSON.stringify(each) ?? "undefined").join(", ")})`
    : text;
}

/** A page value that exists and has no JSON form, as an element has none. */
export class NotJsonError extends DriveError {}

/** Evaluates an expression or function (see {@link expressionOf}) in the page and returns its JSON value. */
export async function evaluate(cdp, source, args) {
  let reply;
  try {
    reply = await cdp.send("Runtime.evaluate", {
      awaitPromise: true,
      expression: expressionOf(source, args),
      returnByValue: true,
    });
  } catch (error) {
    if (/Object reference chain is too long/.test(error.message)) {
      throw new NotJsonError(
        "That returned something with no JSON form, such as an element. Return what you need of it: its text, its box, Boolean(it).",
      );
    }
    throw error;
  }
  const { exceptionDetails, result } = reply;
  if (exceptionDetails) {
    throw new Error(
      exceptionDetails.exception?.description ?? exceptionDetails.text,
    );
  }
  return result.value;
}

/**
 * Waits for a handle the renderer's entry attaches. A page that has not run
 * its entry is still loading, however long the computer takes over it, and
 * is given `LOADING_TIMEOUT_MS`; one that has, and attached no such handle,
 * is a build without it.
 */
async function waitForHandle(cdp, name, absentMessage) {
  const startedAt = Date.now();
  for (;;) {
    const at = await evaluate(
      cdp,
      `({ has: Boolean(window.${name}), hasRun: Boolean(window.__studioDebug), ready: document.readyState })`,
    );
    if (at?.has) {
      return;
    }
    const waited = Date.now() - startedAt;
    if (at?.hasRun && waited > HANDLE_TIMEOUT_MS) {
      fail(absentMessage);
    }
    if (waited > LOADING_TIMEOUT_MS) {
      fail(
        `The window has not finished loading after ${LOADING_TIMEOUT_MS / 1000} s (its document is ${at?.ready ?? "gone"}). ` +
          "A busy computer takes this long: run the command again. If it stays this way, read the instance's log.",
      );
    }
    await sleep(50);
  }
}

/**
 * The debug port answers as soon as the web contents exists, which is before
 * the renderer has run its entry module, so a command issued right after boot
 * arrives before the handle is attached. Wait for it rather than reporting the
 * race as a missing dev build.
 */
export const waitForDriveHandle = (cdp) =>
  waitForHandle(
    cdp,
    "__studioDrive",
    "window.__studioDrive never appeared. Expected on the app window of a dev build " +
      "(client/lib/studio-drive.ts); a packaged build drops it.",
  );

/**
 * Same race, against the bridge the renderer entry attaches before it mounts
 * anything. Unlike the drive handle this one also ships in a packaged build, so
 * its absence means the renderer has not run its entry yet rather than that the
 * build dropped it.
 */
export const waitForDebugBridge = (cdp) =>
  waitForHandle(
    cdp,
    "__studioDebug",
    "window.__studioDebug never appeared. The renderer entry attaches it " +
      "(client/lib/debug-rpc-bridge.ts) before it mounts.",
  );

// --- element lookup -----------------------------------------------------

/**
 * Resolve an element to its CSS-pixel rect, by `text`, by `selector`, or by
 * both: a selector's matches narrowed to the one with that name. Every match is
 * restricted to elements that actually show: names and selectors match more
 * than once in this DOM, since every window tab stays mounted, and the copies
 * in the tabs that are not up are laid out at full size under the one that is.
 */
const RECT_FOR = ({ selector, text }) => `(() => {
  const selector = ${JSON.stringify(selector ?? null)};
  const needle = ${JSON.stringify(text ?? null)};
  // Showing at all: enough to pick between the copies of a name, but not
  // enough to click. A row scrolled out of a long list measures non-zero at
  // coordinates outside the viewport. A window tab that is not up keeps its
  // screen mounted under an \`invisible opacity-0\` root (AppTabView), at the
  // same size and place as the one that is, so a copy there measures like the
  // real thing; checkVisibility is what tells them apart.
  const rendered = (n) => {
    const r = n.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      n.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };
  // The point a click lands on, the element's center, has to be inside the
  // window, not just some edge of the element: a row cut off at the bottom
  // has its top on screen and its center below the fold.
  const onScreen = (r) => {
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    return x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  };

  // Every role a menu item can carry, not just [role=menuitem]: a checkable row
  // (Radix's CheckboxItem/RadioItem, which is how a menu offers a choice rather
  // than an action) takes one of the other two, and leaving them out made a
  // whole class of menu unclickable by name.
  // Options, checkboxes, switches and radios are named controls too: a select's
  // list and a settings toggle are otherwise reachable only by selector.
  const CLICKABLE = "button, a, [role=button], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=tab], [role=option], [role=checkbox], [role=switch], [role=radio]";
  // Whitespace is folded on both sides, so a name copied from snapshot, which
  // prints a label and its shortcut on one line, matches the element whose
  // innerText puts them on two. The backslash is doubled because this is
  // template-literal source: the page has to receive \\s, not s.
  const fold = (text) => (text ?? "").replace(/\\s+/g, " ").trim();
  // The same name with no spaces at all, for the last try: an accessible name
  // joins its parts with a space ("💼 Pricing") where innerText may not
  // ("💼Pricing"), so a name copied from a snapshot can miss the element it
  // came from.
  const squash = (text) => (text ?? "").replace(/\\s+/g, "");
  const names = (n) => [n.getAttribute("aria-label"), n.innerText];
  const named = (n) => names(n).some((name) => fold(name) === fold(needle));
  const namedLoosely = (n) =>
    names(n).some((name) => squash(name) !== "" && squash(name) === squash(needle));
  // A leaf showing exactly the name, for a control whose name is not its own
  // text (a row whose text is one part of it).
  const leafNamed = (root) =>
    Array.from(root.querySelectorAll("*")).find(
      (n) => n.children.length === 0 && fold(n.textContent) === fold(needle) && rendered(n),
    );

  // A selector picks the pool, and a name the one in it; either alone is the
  // whole lookup.
  const pool = selector
    ? Array.from(document.querySelectorAll(selector)).filter(rendered)
    : Array.from(document.querySelectorAll(CLICKABLE)).filter(rendered);
  let el = null;
  if (needle === null) {
    el = pool[0] ?? null;
  } else if (selector) {
    el = pool.find(named) ?? pool.find((n) => leafNamed(n)) ?? pool.find(namedLoosely) ?? null;
  } else {
    const leaf = leafNamed(document);
    el = pool.find(named) ?? (leaf ? leaf.closest(CLICKABLE) ?? leaf : null) ?? pool.find(namedLoosely) ?? null;
  }
  if (!el) return null;

  // Bring it into view rather than dispatching at a coordinate the window does
  // not cover, which lands on nothing and returns as though it had worked.
  let r = el.getBoundingClientRect();
  let scrolled = false;
  if (!onScreen(r)) {
    el.scrollIntoView({ block: "center", inline: "center" });
    r = el.getBoundingClientRect();
    scrolled = true;
  }
  // What a real click at the center would land on. A floating draft or an
  // overlay above the target takes the click while the dispatch still reports
  // success, so name what is on top instead.
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  const describe = (n) => {
    const role = n.getAttribute("role");
    const name = fold(n.getAttribute("aria-label") || n.innerText).slice(0, 60);
    return n.tagName.toLowerCase() + (role ? "[role=" + role + "]" : "") + (name ? ' "' + name + '"' : "");
  };
  const covered = hit && hit !== el && !el.contains(hit) && !hit.contains(el)
    ? describe(hit)
    : null;
  return {
    covered,
    height: r.height,
    offScreen: !onScreen(r),
    scrolled,
    width: r.width,
    x: r.x,
    y: r.y,
  };
})()`;

/**
 * What the element receiving keys currently holds, so `type` can report what
 * landed instead of what it was asked to send. A composer that transforms,
 * swallows, or duplicates its input is exactly the failure a character count
 * cannot show, and it is silent until something much later reads the text.
 */
const FOCUSED_TEXT = `(() => {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  return "value" in el ? el.value : el.innerText;
})()`;

/**
 * The punctuation keys, as the `code` and virtual key code a US layout puts
 * them at. Held with a modifier a punctuation key carries no text, so without
 * these it arrives as a character and nothing else, and an accelerator reading
 * the key code never sees one: the press lands, the app does nothing, and the
 * command reports success. `Settings...` is `CmdOrCtrl+,`, and on a packaged
 * build the menu is the only way in, so this table is the difference between
 * reaching that dialog and not.
 */
const PUNCTUATION_KEYS = {
  "'": { code: "Quote", keyCode: 222 },
  ",": { code: "Comma", keyCode: 188 },
  "-": { code: "Minus", keyCode: 189 },
  ".": { code: "Period", keyCode: 190 },
  "/": { code: "Slash", keyCode: 191 },
  ";": { code: "Semicolon", keyCode: 186 },
  "=": { code: "Equal", keyCode: 187 },
  "[": { code: "BracketLeft", keyCode: 219 },
  "\\": { code: "Backslash", keyCode: 220 },
  "]": { code: "BracketRight", keyCode: 221 },
  "`": { code: "Backquote", keyCode: 192 },
};

const KEYS = {
  ArrowDown: { code: "ArrowDown", key: "ArrowDown", keyCode: 40 },
  ArrowLeft: { code: "ArrowLeft", key: "ArrowLeft", keyCode: 37 },
  ArrowRight: { code: "ArrowRight", key: "ArrowRight", keyCode: 39 },
  ArrowUp: { code: "ArrowUp", key: "ArrowUp", keyCode: 38 },
  Backspace: { code: "Backspace", key: "Backspace", keyCode: 8 },
  Enter: { code: "Enter", key: "Enter", keyCode: 13, text: "\r" },
  Escape: { code: "Escape", key: "Escape", keyCode: 27 },
  Tab: { code: "Tab", key: "Tab", keyCode: 9, text: "\t" },
};

/** CDP's modifier bitmask. */
const MODIFIER_BITS = {
  alt: 1,
  cmd: 4,
  command: 4,
  control: 2,
  ctrl: 2,
  meta: 4,
  shift: 8,
};
const NON_SHIFT_MODIFIERS = ~MODIFIER_BITS.shift;

/**
 * Normalize the ways a caller names an element. A bare string is text, because
 * that is what a snapshot hands you and what most calls want; an object says
 * which it meant, and `{ text, selector }` is the element the selector matches
 * that carries that name. Anything else in the object is refused rather than
 * dropped, since a right click written as `{ text, right: true }` would
 * otherwise go out as a left one and report success.
 */
function targetOf(target) {
  if (typeof target === "string") {
    return { text: target };
  }
  const { selector, text, ...rest } = target ?? {};
  const extra = Object.keys(rest);
  if (extra.length > 0) {
    fail(
      `An element is addressed by { text }, { selector } or both, not ${extra.join(", ")}. ` +
        `A right or double click goes in click's third argument: click(target, label, { button: "right" }) or { count: 2 }.`,
    );
  }
  if (!selector && !text) {
    fail(
      `Cannot address ${JSON.stringify(target)}. Pass a string, {text}, {selector}, or both.`,
    );
  }
  return { ...(selector && { selector }), ...(text && { text }) };
}

/** A target as messages and the trace name it. */
function describeTarget({ selector, text }) {
  return selector && text
    ? `${JSON.stringify(text)} in ${JSON.stringify(selector)}`
    : selector
      ? `selector ${JSON.stringify(selector)}`
      : `text ${JSON.stringify(text)}`;
}

// --- the app ------------------------------------------------------------

const IDLE_POLL_MS = 500;
const WAIT_POLL_MS = 100;

/**
 * Connect to a running instance and return the app to write code against.
 *
 * `allowReload` is off by default and that is deliberate. Any write in the
 * checkout relaunches the app or hot-updates the renderer, which takes the state
 * a sequence navigated to with it, and the result reads as a step that stopped
 * working rather than as a reload. A long sequence is a larger thing to lose
 * that way than a single command is, so the default is to stop at the step where
 * it happened and say so. Pass `{ allowReload: true }` when the sequence is
 * meant to survive one, or is testing one.
 *
 * `slow` runs the page's renderer that many times slower
 * (`Emulation.setCPUThrottlingRate`) while the connection is open, for the
 * ordering bugs a busy computer shows and an idle one hides. It holds across a
 * reload of the page and ends when the connection closes. Only this page is
 * slowed: the main process and the pages' guests keep their speed, which is
 * what moves the window's renderer behind them.
 */
export async function connect({
  allowReload = false,
  page,
  port,
  slow,
  workspace,
} = {}) {
  const resolved = await resolvePort({ port, workspace });
  const cdp = await openWindow(`http://127.0.0.1:${resolved}`, page);
  if (slow !== undefined) {
    const rate = Number(slow);
    if (!(rate >= 1)) {
      cdp.close();
      fail(`--slow takes a rate of 1 or more (how many times slower), not ${JSON.stringify(slow)}.`);
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  }

  const trace = [];
  const app = {
    /** The raw CDP connection, for anything this module has no verb for. */
    cdp,
    port: resolved,
    /** Every call, in order: what it was, how long it took, how it ended. */
    trace,
    workspace,
  };

  const loadAt = async () =>
    evaluate(cdp, "window.__studioDrive?.load?.() ?? null");
  let load = await loadAt();

  /**
   * Wrap one primitive: time it, record it, and notice a reload landing under
   * it. The reload check is one evaluation of a value the renderer already
   * holds, so it costs a fraction of a millisecond against steps that cost tens.
   */
  const step = async (label, run, summarize) => {
    const startedAt = Date.now();
    const entry = { label, step: trace.length + 1 };
    trace.push(entry);
    try {
      const value = await run();
      entry.ms = Date.now() - startedAt;
      entry.ok = true;
      const summary = summarize ? summarize(value) : value;
      if (summary !== undefined) {
        entry.value = summary;
      }

      const now = await loadAt();
      if (now && load && now.id !== load.id) {
        entry.reloaded = true;
        load = now;
        if (!allowReload) {
          fail(
            `The app reloaded during "${label}". Whatever was navigated to, opened, or ` +
              `typed is gone, so every result after this one would describe the reload ` +
              `rather than the code. Re-establish the state and run again, or pass ` +
              `{ allowReload: true } if the sequence expects it.`,
          );
        }
      } else if (now && load && now.updates > load.updates) {
        entry.hotUpdates = now.updates - load.updates;
        load = now;
      }

      return value;
    } catch (error) {
      entry.ms = Date.now() - startedAt;
      entry.ok = false;
      entry.error = error.message;
      throw error;
    }
  };

  // Waits for the page to draw after input, and says what happened instead
  // when it does not, since the input itself was delivered either way. A
  // window that is covered, minimized, or under a native dialog the input
  // just opened stops drawing, so its frames never come; a click that closes
  // the window ends the page outright. Undefined means it drew.
  const settle = async () => {
    await sleep(150);
    const framed = (async () => {
      try {
        return await evaluate(
          cdp,
          "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))",
        );
      } catch (error) {
        if (error instanceof DriveError) return "closed";
        throw error;
      }
    })();
    const timedOut = sleep(5000).then(() => false);
    const outcome = await Promise.race([framed, timedOut]);
    if (outcome === "closed") {
      return "The window closed after the input.";
    }
    if (!outcome) {
      return "The window drew no frame for 5 seconds after the input: a native dialog it opened, or another window, is in front of it. If nothing opened, bring it to the front and look again.";
    }
    return undefined;
  };

  const drive = async (call) => {
    await waitForDriveHandle(cdp);
    return evaluate(cdp, `window.__studioDrive.${call}`);
  };

  Object.assign(app, {
    /**
     * Real mouse input rather than `element.click()`, which reaches a plain
     * button but not a handler mounted on an ancestor -- and returns as if it
     * worked.
     */
    click: async (target, label, { button = "left", count = 1 } = {}) => {
      const addressed = targetOf(target);
      return step(label ?? `click ${addressed.text ?? addressed.selector}`, async () => {
        const rect = await rectFor(cdp, addressed);
        const x = Math.round(rect.x + rect.width / 2);
        const y = Math.round(rect.y + rect.height / 2);
        // The pointer arrives before it presses, as a real one does: a menu
        // trigger that tracks hover ignores a bare press.
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x,
          y,
        });
        // A double click is two presses, the second carrying clickCount 2,
        // which is what fires dblclick.
        for (let press = 1; press <= count; press++) {
          for (const type of ["mousePressed", "mouseReleased"]) {
            await cdp.send("Input.dispatchMouseEvent", {
              button,
              clickCount: press,
              type,
              x,
              y,
            });
          }
        }
        const afterInput = await settle();
        // Recorded because it means the page moved under the run: what was on
        // screen before this step is not what is on screen after it.
        return {
          x,
          y,
          ...(rect.scrolled && { scrolledIntoView: true }),
          ...(afterInput && { afterInput }),
        };
      });
    },

    close: () => {
      cdp.close();
    },

    // --- reading ------------------------------------------------------

    closeModal: (label = "close modal") =>
      step(label, async () => {
        await drive("closeModal()");
        await settle();
        return drive("state()");
      }),

    /** Evaluate an expression in the page. The escape hatch, not a last resort. */
    eval: (expression, label) =>
      step(label ?? `eval ${preview(expression)}`, () =>
        evaluate(cdp, expression),
      ),

    /**
     * Assert something is true right now, without waiting. The point is that the
     * failure lands on the step that was wrong and carries a message, rather
     * than surfacing three steps later as something unrelated.
     */
    expect: (condition, message) =>
      step(`expect ${message ?? preview(String(condition))}`, async () => {
        const met =
          typeof condition === "string"
            ? await evaluate(cdp, `Boolean(${condition})`)
            : await condition();
        if (!met) {
          fail(
            message
              ? `Expected ${message}`
              : `Expected ${typeof condition === "string" ? condition : "condition"}`,
          );
        }
        return { met: true };
      }),

    goto: (route, { label, newTab = false } = {}) =>
      step(label ?? `goto ${route}`, async () => {
        // Each of the window's tabs is a router of its own: the address goes
        // to the tab up, or to a tab of its own.
        await drive(
          `goto(${JSON.stringify(route.replace(/^#/, ""))}, ${JSON.stringify({ newTab })})`,
        );
        await settle();
        return drive("state()");
      }),

    // --- acting -------------------------------------------------------

    openModal: (name, label) =>
      step(label ?? `open ${name}`, async () => {
        await drive(`openModal(${JSON.stringify(name)})`);
        await settle();
        return drive("state()");
      }),

    press: (key, label) =>
      step(label ?? `press ${key}`, async () => {
        await pressKey(cdp, key);
        await settle();
        return { key };
      }),

    /** Whether a reload has landed since this connection opened. */
    reloaded: () => trace.some((entry) => entry.reloaded),

    /**
     * Call an oRPC route through the renderer's real client.
     *
     * Reach for this before the DOM whenever the question is about state rather
     * than about pixels: it answers what the UI painted *from*, and it does not
     * move when a component does.
     */
    rpc: (route, input, label) =>
      step(label ?? `rpc ${route}`, () => callRpc(cdp, route, input)),

    /** Screenshot the window, or one element, cropped browser-side. */
    shot: (file = pictureFile("shot"), { label, pad = 0, selector, text } = {}) =>
      step(label ?? `shot ${file}`, () =>
        capture(cdp, file, { pad, selector, text }),
      ),

    /**
     * The accessibility tree as indented `role "name"` lines, in the same terms
     * `click` matches on. The trace keeps the line count; the caller gets the
     * tree, so reading a page does not bloat what a run reports.
     */
    snapshot: ({ depth = 12, label, selector } = {}) =>
      step(
        label ?? `snapshot ${selector ?? "page"}`,
        () => snapshotTree(cdp, { depth, selector }),
        (value) => ({ nodes: value.nodes }),
      ),

    /** The address of the tab up (`path`), and any open dialog. */
    state: (label = "state") => step(label, () => drive("state()")),

    // --- waiting ------------------------------------------------------

    /** One key event per character, so a controlled input sees real typing. */
    type: (text, label) =>
      step(label ?? `type ${preview(text)}`, async () => {
        for (const character of text) {
          await pressKey(cdp, character);
        }
        await settle();
        const landed = await evaluate(cdp, FOCUSED_TEXT);
        if (landed === null) {
          fail(
            "Nothing had focus, so the keys went nowhere. Click the field first.",
          );
        }
        if (landed.includes(text)) {
          return { length: text.length };
        }
        // The focused element disagrees with what was sent. Say so here: a
        // length echoing the request reads as confirmation that it arrived.
        return {
          landed: landed === null ? "(nothing was focused)" : preview(landed),
          length: text.length,
        };
      }),

    /**
     * Wait for a condition. A string is evaluated in the page, which is the fast
     * path at a fraction of a millisecond per poll; a function runs here, for
     * conditions that need more than one read to decide.
     *
     * This is what replaces a `sleep`. A sleep long enough to be reliable is
     * always much longer than the thing it is waiting for, and a sleep that is
     * too short fails as though the step were wrong.
     */
    waitFor: (condition, { label, timeout = 15_000 } = {}) =>
      step(
        label ??
          `wait ${typeof condition === "string" ? preview(condition) : "for condition"}`,
        async () => {
          const startedAt = Date.now();
          const deadline = startedAt + timeout;
          for (;;) {
            const met =
              typeof condition === "string"
                ? await evaluate(cdp, `Boolean(${condition})`)
                : await condition();
            if (met) {
              return { waitedMs: Date.now() - startedAt };
            }
            if (Date.now() > deadline) {
              fail(
                `Timed out after ${timeout}ms waiting for: ${
                  typeof condition === "string" ? condition : "condition"
                }\n` +
                  // The predicate people write here first is a turn finishing,
                  // spelled as words appearing or disappearing in the page. It
                  // times out on a turn that finished, because a finished turn
                  // does not have to leave the text the predicate reads: the
                  // whole wait is then spent, and what it reports is that the
                  // app never got there.
                  `If you were waiting for an agent turn to finish, ask the status route rather than the DOM: \`wait --idle\` (app.waitForIdle).`,
              );
            }
            await sleep(WAIT_POLL_MS);
          }
        },
      ),

    /**
     * Wait for a chat, or one task in it (`sessionId`), to stop working, read
     * from the chat's routes rather than from whatever the page is painting.
     * See the note on `sawBusy`: false means the prompt never started an
     * agent, and the idle being reported is the state from before it.
     */
    waitForIdle: ({
      chatId,
      label,
      sessionId,
      settleMs = 2000,
      timeout = 600_000,
    }) =>
      step(label ?? `idle ${sessionId ?? chatId}`, () =>
        waitIdle(cdp, { chatId, sessionId, settleMs, timeoutMs: timeout }),
      ),
  });

  return app;
}

// --- primitives the app is built from -----------------------------------

/** Where a picture nobody named a file for goes. */
export const PICTURES = path.join(tmpdir(), "instrument-studio-drive", "pictures");

/** A new file there, named for when it was taken and what it is. */
export const pictureFile = (name) =>
  path.join(PICTURES, `${new Date().toISOString().replaceAll(/[:.]/g, "-")}-${name}.png`);

const preview = (text) => {
  const line = String(text).replaceAll(/\s+/g, " ").trim();
  return line.length > 48 ? `${line.slice(0, 45)}...` : line;
};

/**
 * Turn `"Meta+k"` or `"?"` into the event fields Chromium needs.
 *
 * A shortcut carrying a modifier needs its virtual key code: `key` plus a
 * modifier bitmask alone reaches a document-level listener but is ignored by
 * anything reading the accelerator, so the press silently does nothing. Those
 * codes are only filled in where the mapping is unambiguous -- the named keys,
 * the alphanumerics, and the punctuation a US layout places -- because a wrong
 * one is worse than an absent one.
 */
function keyDescriptor(combination, { windowsTarget }) {
  const parts = String(combination).split("+");
  // A trailing `+` is the plus key itself rather than an empty modifier.
  const name = parts.pop() || "+";

  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIER_BITS[part.toLowerCase()];
    if (!bit) {
      fail(
        `Unknown modifier ${JSON.stringify(part)} in ${JSON.stringify(combination)}.\n` +
          `Use alt, control (ctrl), meta (cmd, command), or shift.`,
      );
    }
    modifiers |= bit;
  }

  const known = KEYS[name];
  const alphanumeric = name.length === 1 && /[a-z0-9]/i.test(name);
  const descriptor = known ?? {
    key: name,
    ...(alphanumeric && {
      code: /[a-z]/i.test(name) ? `Key${name.toUpperCase()}` : `Digit${name}`,
      keyCode: name.toUpperCase().codePointAt(0),
    }),
    ...PUNCTUATION_KEYS[name],
    ...(name.length === 1 && { text: name }),
  };

  return {
    ...descriptor,
    modifiers,
    ...(descriptor.keyCode && {
      // The table above holds Windows virtual key codes, which are the
      // platform's own only on Windows, and `nativeVirtualKeyCode` is read as
      // the platform's. macOS numbers its keys differently -- 76 is the
      // keypad's Enter rather than `L` -- so a chord carrying one there names a
      // key the event's own character disagrees with. Held with Command, that
      // is what matches `About <app>`: the first item of the first menu, and
      // the one item carrying no key equivalent of its own. The chord appears
      // to do nothing and the About panel opens over whatever the user is in.
      // What counts is the platform the app runs on, which over a tunnel is
      // not the one driving it.
      ...(windowsTarget && {
        nativeVirtualKeyCode: descriptor.keyCode,
      }),
      windowsVirtualKeyCode: descriptor.keyCode,
    }),
    // Meta+K must not also insert a "k". Shift is the exception, since Shift+A
    // is how a capital letter is typed.
    ...((modifiers & NON_SHIFT_MODIFIERS) !== 0 && { text: undefined }),
  };
}

async function pressKey(cdp, combination) {
  cdp.windowsTarget ??= await evaluate(
    cdp,
    'navigator.userAgent.includes("Windows")',
  );
  const descriptor = keyDescriptor(combination, {
    windowsTarget: cdp.windowsTarget,
  });
  // A `keyDown` carrying `text` is the entire insertion: Blink derives the
  // keypress from that text itself, so a `char` sent after one types the
  // character a second time. `rawKeyDown` is the form for a key that inserts
  // nothing, and is what suppresses that derived keypress.
  await cdp.send("Input.dispatchKeyEvent", {
    type: descriptor.text ? "keyDown" : "rawKeyDown",
    ...descriptor,
  });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...descriptor });
}

export async function rectFor(cdp, target) {
  const rect = await evaluate(cdp, RECT_FOR(target));
  const named = describeTarget(target);
  if (!rect) {
    fail(`No visible element for ${named}`);
  }
  // Scrolling it into view did not put it inside the window: it is clipped by
  // an overflow, or behind something. Say so, rather than dispatching input at
  // a point the window does not cover and reporting that as a click.
  if (rect.offScreen) {
    fail(
      `Found ${named}, but it is outside the window even after scrolling to it ` +
        `(${Math.round(rect.x)},${Math.round(rect.y)}). Open or scroll whatever contains it first.`,
    );
  }
  if (rect.covered) {
    fail(
      `Found ${named}, but ${rect.covered} is on top of it, so a click would land there. ` +
        `Close or move whatever covers it first.`,
    );
  }
  return rect;
}

/**
 * Call an oRPC route through the renderer's debug bridge.
 *
 * The value is stringified inside the page rather than left to CDP's
 * `returnByValue`, which renders a `Date` as `{}`. A route's timestamps would
 * come back present but empty, which reads as the route having nothing to say
 * rather than as an artifact of how it was fetched.
 *
 * Errors are caught in the page and returned as data for the same reason: oRPC
 * puts the part worth reading on the error object (`code`, and the Zod issues
 * under `data`), and none of that survives being reported as the description of
 * a thrown exception.
 *
 * A live route (an event iterator) answers with its current value.
 */
export async function callRpc(cdp, route, input) {
  await waitForDebugBridge(cdp);

  const outcome = await evaluate(
    cdp,
    `(async () => {
      try {
        const value = await window.__studioDebug.rpc(${JSON.stringify(route)}, ${JSON.stringify(input) ?? "undefined"});
        if (value && typeof value[Symbol.asyncIterator] === "function") {
          // A live route yields its current value first; take that and close it.
          const iterator = value[Symbol.asyncIterator]();
          const next = await Promise.race([
            iterator.next(),
            new Promise((resolve) => setTimeout(() => resolve({ timedOut: true }), 10000)),
          ]);
          await iterator.return?.();
          if (next.timedOut) return { error: { message: "a stream of events that had none within 10 s" } };
          return { json: JSON.stringify(next.value) ?? "null" };
        }
        return { json: JSON.stringify(value) ?? "null" };
      } catch (error) {
        return {
          error: {
            code: error?.code,
            data: error?.data,
            message: error?.message ?? String(error),
          },
        };
      }
    })()`,
  );

  if (outcome.error) {
    const { code, data, message } = outcome.error;
    if (message.includes("Developer Mode")) {
      fail(
        `${message}\nOr boot a fixture workspace, which pins the preference: --workspace <fixture>.`,
      );
    }
    if (code === "NOT_FOUND") {
      const routes = routesOf(REPO_ROOT);
      if (!routes.includes(route)) {
        fail(
          `No route ${route}. Routes near it: ${routesNear(route, routes).join(", ")}`,
        );
      }
    }
    fail(
      `${route} failed: ${message}${code ? ` (${code})` : ""}` +
        (data === undefined ? "" : `\n${JSON.stringify(data, undefined, 2)}`),
    );
  }

  return JSON.parse(outcome.json);
}

/**
 * A capture taken while the renderer is between loads is a well-formed PNG of
 * an empty page, and nothing in the response says so. HMR reloads the renderer
 * on any file change in the checkout, so a scripted run hits this by being
 * unlucky about timing rather than by doing anything wrong. Check that
 * something is actually mounted first, and say which condition failed.
 */
export async function assertRenderable(cdp) {
  const status = await evaluate(
    cdp,
    `(() => {
      // A refused workspace's window has no #root, only its one <main>.
      const root = document.querySelector('[data-testid="app-page"]') ?? document.querySelector("#root") ?? document.querySelector("main");
      const rect = root?.getBoundingClientRect();
      return {
        hidden: document.visibilityState !== "visible",
        empty: !root || !rect || rect.width === 0 || rect.height === 0,
        blank: (document.body.innerText ?? "").trim().length === 0,
      };
    })()`,
  );
  if (status.hidden) {
    fail("The window is hidden; a capture would be blank.");
  }
  if (status.empty || status.blank) {
    fail(
      "Nothing is mounted yet (mid-reload?). Re-run, or `waitFor` something the page should show.",
    );
  }
}

/** A rect of the page's as a screenshot's `clip`, which is in the window's px: the app zooms its page. */
export async function clipOf(cdp, rect, pad = 0) {
  const zoom = await evaluate(cdp, "window.api?.pageZoom?.() ?? 1");
  return {
    height: (rect.height + pad * 2) * zoom,
    scale: 1,
    width: (rect.width + pad * 2) * zoom,
    x: Math.max(0, rect.x - pad) * zoom,
    y: Math.max(0, rect.y - pad) * zoom,
  };
}

/**
 * Cropping happens browser-side: {@link clipOf} takes a rect to what `clip` is
 * measured in and the capture already applies the device scale factor, so
 * `scale` stays 1 and the file comes out at native resolution. That is the whole reason to crop here
 * rather than after the fact -- converting a screenshot's device pixels back to
 * the CSS pixels a rect is measured in is where this usually goes wrong.
 *
 * `clip` is only honored on the surface path, which is why that mode is used
 * even though an occluded window can return a uniform frame through it. That is
 * what {@link assertRenderable} covers.
 */
export async function capture(cdp, file, { pad = 0, selector, text } = {}) {
  await assertRenderable(cdp);

  // Never `captureBeyondViewport`: it lays the window out again for the
  // capture, and a page's frames inside a <webview> (the PDF viewer's
  // document) come out stale or drawn out of place.
  const parameters = {
    format: "png",
    fromSurface: true,
  };

  if (selector || text) {
    const rect = await rectFor(cdp, targetOf({ selector, text }));
    parameters.clip = await clipOf(cdp, rect, pad);
  }

  const { data } = await cdp.send("Page.captureScreenshot", parameters);
  const png = Buffer.from(data, "base64");
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  writeFileSync(file, png);

  return {
    // Straight out of the PNG header, so a clip that silently did not apply
    // shows up as full-window dimensions instead of looking like a success.
    dimensions: `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`,
    file,
  };
}

/**
 * The accessibility tree under a subject, as indented `role "name"` lines.
 *
 * This is the read to reach for before evaluating your way around the DOM. It
 * answers what is on screen and what each thing is called, in the same terms a
 * click matches on, at roughly a tenth the size of the equivalent HTML. A
 * control that comes back as a bare `button` has no accessible name at all,
 * which is worth knowing directly: it cannot be clicked by text, a screen reader
 * gets the same nothing, and marking it in an evaluation is a workaround for a
 * labeling bug rather than a technique.
 *
 * Ignored nodes are dropped rather than rendered, so what is left is what a
 * consumer of the tree can actually reach. Depth is bounded because the app page
 * is thousands of nodes and a whole-page dump helps nobody; scope with a
 * selector and raise the depth from there.
 */
export async function snapshotTree(cdp, { depth = 12, selector } = {}) {
  await assertRenderable(cdp);
  await cdp.send("Accessibility.enable");

  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));

  let rootId = nodes[0]?.nodeId;
  if (selector) {
    const { root } = await cdp.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    if (!nodeId) {
      fail(`No element matches ${JSON.stringify(selector)}.`);
    }
    const { nodes: partial } = await cdp.send(
      "Accessibility.getPartialAXTree",
      {
        fetchRelatives: false,
        nodeId,
      },
    );
    rootId = partial[0]?.nodeId;
    for (const node of partial) {
      byId.set(node.nodeId, node);
    }
  }

  const lines = [];
  const walk = (nodeId, level, parentName) => {
    const node = byId.get(nodeId);
    if (!node || level > depth) {
      return;
    }
    const role = node.role?.value;
    const name = node.name?.value;

    // Four kinds of node carry no information a caller can act on. An ignored
    // one is not in the tree at all; `none`/`generic` is the div a layout is
    // built from, which Chrome exposes and nothing can address; an
    // `InlineTextBox` is one line box of the text above it, an artifact of how
    // the text was laid out rather than anything in the page; and a
    // `StaticText` whose words are already the name of the thing above it is
    // that name a second time. Their children can still matter, so each is
    // descended through at the parent's level rather than dropped.
    const isPassthrough =
      node.ignored ||
      role === "none" ||
      role === "generic" ||
      role === "InlineTextBox" ||
      (role === "StaticText" && Boolean(parentName?.includes(name ?? "")));

    if (!isPassthrough) {
      lines.push(
        `${"  ".repeat(level)}- ${role ?? "unknown"}${name ? ` ${JSON.stringify(name)}` : ""}`,
      );
    }
    for (const childId of node.childIds ?? []) {
      walk(
        childId,
        isPassthrough ? level : level + 1,
        isPassthrough ? parentName : name,
      );
    }
  };
  walk(rootId, 0);

  return { depth, nodes: lines.length, selector, tree: lines.join("\n") };
}

/**
 * Wait for a chat, or one of its tasks, to stop working, read from the chat's
 * routes rather than from whatever the page is currently painting.
 *
 * A chat is busy while `chats.byId` reports it `working`: its own agent is
 * alive, a task it started is moving, or a message it was just sent waits for
 * its agent. A task (a session in the chat's store) is busy while its row in
 * `chats.tasks` is `stoppable`: its agent is alive, which every non-final
 * state of the session machine is.
 *
 * Completion is the *absence* of a live agent, not an `agent.done` tag. The
 * workspace drops a session's ref when it finishes, so a turn that is
 * over reports not working -- which is also what one that has not started
 * reports. Hence `settleMs`: until it has been seen busy, idle has to hold
 * rather than count immediately, so a wait issued in the same breath as
 * `message.create` does not return before the session has been spawned.
 */
export async function waitIdle(
  cdp,
  { chatId, sessionId, settleMs, timeoutMs },
) {
  const read = async () => {
    if (sessionId) {
      const tasks = await callRpc(cdp, "workspace.chats.tasks", {
        id: chatId,
      });
      const task = tasks?.find((each) => each.id === sessionId);
      if (!task) {
        fail(`Chat ${chatId} has no task ${sessionId}.`);
      }
      return { busy: task.stoppable === true, status: task };
    }
    const chat = await callRpc(cdp, "workspace.chats.byId", { id: chatId });
    if (!chat) {
      fail(`No chat ${chatId}.`);
    }
    return {
      busy: chat.working === true,
      status: { status: chat.status, working: chat.working },
    };
  };

  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let idleSince;
  let sawBusy = false;
  let status;

  for (;;) {
    const reading = await read();
    status = reading.status;

    if (reading.busy) {
      idleSince = undefined;
      sawBusy = true;
    } else {
      idleSince ??= Date.now();
      if (sawBusy || Date.now() - idleSince >= settleMs) {
        return {
          chatId,
          idle: true,
          // Whether the turn was watched or merely found finished. `false` on a
          // wait that was meant to follow a prompt means the prompt never
          // started an agent, and the idle being reported is the state from
          // before it.
          sawBusy,
          ...(sessionId ? { sessionId } : {}),
          waitedMs: Date.now() - startedAt,
        };
      }
    }

    if (Date.now() > deadline) {
      fail(
        `Timed out after ${timeoutMs}ms waiting for ${sessionId ?? chatId} to go idle.\n` +
          `Status: ${JSON.stringify(status)}`,
      );
    }
    await sleep(IDLE_POLL_MS);
  }
}
