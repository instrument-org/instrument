import type { Protocol } from "devtools-protocol";
import type { KeyboardInputEvent, WebContents } from "electron";

import { CdpCommandTimeoutError } from "@instrument-org/workspace/electron";

import type { BrowserEntry } from "./entry";

import { log } from "./log";
import { macEditingCommand } from "./mac-editing-commands";
import { ARM_SOURCE, FOCUSED_FRAME_OWNER } from "./typing-page-scripts";

// Agent typing that leaves the window's keyboard focus where it is.
//
// A guest is an inner WebContents of the Studio window, so CDP keyboard input
// sent on its debugger goes to whichever widget holds the window's focus, and
// typing into a guest the person is not in means taking their caret first
// (docs/findings/cdp-keyboard-input-follows-window-focus.md). Two Electron
// calls are addressed to the guest itself instead: `insertText` commits text
// through the guest renderer's own input method, the commit CDP
// `Input.insertText` makes, and `sendInputEvent` hands a key to the guest's own
// widget. The page sees the same trusted events either way. Neither reaches a
// frame in a process of its own, and `insertText` crashes the guest's renderer
// when nothing in the page holds focus, so both go through a check of where
// typing would land first. A frame in a process of its own is typed into on
// its own debugger session instead, where CDP input goes to the frame rather
// than to the window's focus. Anything none of these can carry falls back to
// the caller's focus-taking path.

/**
 * The isolated world the check and its listeners run in: the page's own
 * scripts cannot see or redefine what runs there.
 */
const TYPING_WORLD = 1078;
// How many frames in processes of their own, one inside the next, focus is
// followed through.
const MAX_FRAME_DEPTH = 4;

// One page round trip; a page that does not answer this fast is not typed into
// blind.
const PROBE_TIMEOUT_MS = 1000;
// What the commit itself gets, the budget every other keyboard command has.
const COMMIT_TIMEOUT_MS = 5000;
// How long a key waits for the page to have handled it. A page that swallows
// the event at the window before our listener sees it costs this much and no
// more.
const KEY_HANDLED_TIMEOUT_MS = 1000;
// After a key's keydown, how long to wait for the keypress its character
// brings. A page that prevents the keydown suppresses the keypress, so none
// may come.
const KEYPRESS_GRACE_MS = 50;

// Input.dispatchKeyEvent modifier bits.
export const ALT = 1;
export const CONTROL = 2;
export const META = 4;
export const SHIFT = 8;

/**
 * The keys with a name, as CDP's `key` gives them, mapped to Electron's key
 * code and the character a `char` event carries for them, when they type one.
 * Only these and single printable ASCII characters are carried: anything else
 * (a media key, a character beyond US layout) keeps the focus-taking path,
 * which sends the event exactly as it came. The modifiers on their own are
 * carried, since agent-browser presses and releases each around every chord
 * (`press Shift+Enter`, `press Meta+a`), and so is every chord of these.
 */
const NAMED_KEYS: Record<string, { char?: string; keyCode: string }> = {
  " ": { char: " ", keyCode: "Space" },
  Alt: { keyCode: "Alt" },
  ArrowDown: { keyCode: "Down" },
  ArrowLeft: { keyCode: "Left" },
  ArrowRight: { keyCode: "Right" },
  ArrowUp: { keyCode: "Up" },
  Backspace: { keyCode: "Backspace" },
  Control: { keyCode: "Control" },
  Delete: { keyCode: "Delete" },
  End: { keyCode: "End" },
  Enter: { char: "\r", keyCode: "Enter" },
  Escape: { keyCode: "Escape" },
  Home: { keyCode: "Home" },
  Insert: { keyCode: "Insert" },
  Meta: { keyCode: "Meta" },
  PageDown: { keyCode: "PageDown" },
  PageUp: { keyCode: "PageUp" },
  Shift: { keyCode: "Shift" },
  Tab: { char: "\t", keyCode: "Tab" },
  ...Object.fromEntries(
    Array.from({ length: 24 }, (_, i) => [
      `F${i + 1}`,
      { keyCode: `F${i + 1}` },
    ]),
  ),
};

const PRINTABLE_ASCII = /^[\x21-\x7e]$/u;

const MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);

/**
 * The macOS editing commands the arm script runs in the page's own document
 * (`ARM_SOURCE`), for the Command chords the guest's widget does nothing with:
 * those macOS resolves through its menus and key bindings, which
 * `sendInputEvent` never reaches. The key goes to the guest's widget, and the
 * command runs where typing goes unless the page handles the key itself.
 * Electron's own `webContents.selectAll()` and `undo()` act on the window's
 * focus, the person's field, rather than the guest.
 */
const IN_PAGE_COMMANDS = new Set([
  "deleteToBeginningOfLine",
  "moveToBeginningOfDocument",
  "moveToBeginningOfDocumentAndModifySelection",
  "moveToEndOfDocument",
  "moveToEndOfDocumentAndModifySelection",
  "moveToLeftEndOfLine",
  "moveToLeftEndOfLineAndModifySelection",
  "moveToRightEndOfLine",
  "moveToRightEndOfLineAndModifySelection",
  "redo",
  "selectAll",
  "undo",
]);

/**
 * The editing command a chord runs in the page when it goes without focus, or
 * undefined for a key that is no such chord. An event may name that command
 * itself, as agent-browser's ⌘A does; one naming any other is no such chord.
 */
export function inPageEditingCommand(
  params: Protocol.Input.DispatchKeyEventRequest,
): string | undefined {
  if (MODIFIER_KEYS.has(params.key ?? "")) {
    return undefined;
  }
  const command = macEditingCommand(params);
  return command !== undefined &&
    IN_PAGE_COMMANDS.has(command) &&
    (params.commands ?? []).every((named) => named === command)
    ? command
    : undefined;
}

/**
 * The Electron input events that carry one CDP key event to a guest without
 * its focus, or undefined when there is no faithful translation: an event
 * carrying `commands` the page is not told to run (`inPageEditingCommand`), a
 * key outside the table, or text the key would not type. A chord with Control, Alt or Meta goes to the guest's widget as it
 * would from a keyboard, where the page's own handlers and the renderer's key
 * bindings (Option word moves on macOS, Control ones elsewhere) act on it; the
 * window's menus and Studio's own shortcuts never see it.
 */
export function electronKeyEvents(
  params: Protocol.Input.DispatchKeyEventRequest,
): KeyboardInputEvent[] | undefined {
  const bits = params.modifiers ?? 0;
  if (params.commands?.length && inPageEditingCommand(params) === undefined) {
    return undefined;
  }
  const chord =
    (bits & (ALT | CONTROL | META)) !== 0 &&
    !MODIFIER_KEYS.has(params.key ?? "");
  const named = params.key === undefined ? undefined : NAMED_KEYS[params.key];
  const key =
    named ??
    (params.key !== undefined && PRINTABLE_ASCII.test(params.key)
      ? { char: params.key, keyCode: params.key }
      : undefined);
  if (!key) {
    return undefined;
  }
  // Electron reads a capital's key code as its lowercase key, so Shift is what
  // makes the page see "A"; a shifted symbol ("!") gets Shift from Electron.
  const modifiers: KeyboardInputEvent["modifiers"] = [];
  if (bits & SHIFT || /^[A-Z]$/u.test(params.key ?? "")) {
    modifiers.push("shift");
  }
  if (bits & CONTROL) {
    modifiers.push("control");
  }
  if (bits & ALT) {
    modifiers.push("alt");
  }
  if (bits & META) {
    modifiers.push("meta");
  }
  const text = params.text ?? "";
  // A chord types nothing; what it does, the page or its key bindings do.
  if (text !== "" && (chord || text !== key.char)) {
    return undefined;
  }
  const event = (
    type: KeyboardInputEvent["type"],
    keyCode: string,
  ): KeyboardInputEvent => ({ keyCode, modifiers, type });
  switch (params.type) {
    case "char":
      return key.char && text ? [event("char", key.char)] : undefined;
    case "keyDown":
      return key.char && text
        ? [event("keyDown", key.keyCode), event("char", key.char)]
        : [event("keyDown", key.keyCode)];
    case "keyUp":
      return [event("keyUp", key.keyCode)];
    case "rawKeyDown":
      return [event("keyDown", key.keyCode)];
  }
  return undefined;
}

/**
 * The last DOM event a key event produces, which the page has handled once it
 * fires: a character's keypress (Enter's included), otherwise the keydown or
 * keyup itself. Tab types a character Chromium never fires a keypress for.
 */
export function lastKeyEvent(
  params: Protocol.Input.DispatchKeyEventRequest,
): "keydown" | "keypress" | "keyup" {
  if (params.type === "keyUp") {
    return "keyup";
  }
  const text = params.text ?? "";
  const typesCharacter =
    params.type !== "rawKeyDown" &&
    (text === "\r" || (text.length > 0 && text !== "\t"));
  return typesCharacter ? "keypress" : "keydown";
}

/** Why a command took the focus-taking path; logged with it. */
export type FocusFreeMiss =
  | "focus in a cross-origin frame"
  | "focus in a frame with no debugger session"
  | "no text field has focus"
  | "no key translation"
  | "page did not answer"
  | "page fired no input event";

/** Where a command for a field in a frame of its own process goes: that frame's session. */
export type FrameRoute = { frameSession: string };

/**
 * Sends one keyboard command to the guest without taking the window's focus.
 * Answers `true` once the page has it, or once it was sent and the page did
 * not say otherwise; the frame session to send it on when focus is in a frame
 * of its own process; or the reason it could not be carried, in which case
 * nothing landed and the caller sends it the focus-taking way. A commit that
 * never answers throws, since it may have landed.
 */
export async function typeWithoutFocus(
  entry: BrowserEntry,
  method: string,
  params: unknown,
): Promise<FocusFreeMiss | FrameRoute | true> {
  const wc = entry.webContents;
  if (!wc || wc.isDestroyed()) {
    return "page did not answer";
  }
  if (method === "Input.insertText") {
    // Cast: params crosses the string-keyed bridge from agent-browser.
    const { text } = (params ?? {}) as Protocol.Input.InsertTextRequest;
    return await insertText(entry, wc, text);
  }
  if (method === "Input.dispatchKeyEvent") {
    const event = (params ?? {}) as Protocol.Input.DispatchKeyEventRequest;
    return await sendKey(entry, wc, event);
  }
  return "no key translation";
}

async function insertText(
  entry: BrowserEntry,
  wc: WebContents,
  text: string,
): Promise<FocusFreeMiss | FrameRoute | true> {
  // Nothing to commit, and a commit of nothing fires no event to confirm it.
  if (text === "") {
    return true;
  }
  const armed = await arm(wc, "text");
  if (armed === "focus in a cross-origin frame") {
    return (await frameRoute(entry, wc, "text")) ?? armed;
  }
  if (armed !== true) {
    return armed;
  }
  await withinTimeout(
    wc.insertText(text),
    COMMIT_TIMEOUT_MS,
    () =>
      new CdpCommandTimeoutError(
        "Input.insertText",
        "CDP command timed out: Input.insertText. The page did not take the text within 5s; it may be unresponsive. Take a snapshot to see whether the text landed before typing it again.",
      ),
  );
  // The page fires beforeinput and input for a commit that reached its field,
  // even one it then cancels; none means the text went nowhere. A page too busy
  // to answer has had the commit, which has most likely landed, and sending it
  // again would type it twice.
  const seen = await inTypingWorld(
    wc,
    "globalThis.__instrumentTyping?.seen() ?? 0",
  );
  if (seen === 0) {
    return "page fired no input event";
  }
  if (typeof seen !== "number") {
    log.info(
      `text sent without focus targetId=${entry.targetId}: the page did not say whether it fired an input event`,
    );
  }
  tally(entry, "text");
  return true;
}

async function sendKey(
  entry: BrowserEntry,
  wc: WebContents,
  params: Protocol.Input.DispatchKeyEventRequest,
): Promise<FocusFreeMiss | FrameRoute | true> {
  const events = electronKeyEvents(params);
  if (!events) {
    // CDP carries what Electron's key events cannot (a chord's editing
    // commands) to a frame of its own on the frame's session.
    return (await frameRoute(entry, wc, "keys")) ?? "no key translation";
  }
  const command =
    params.type === "keyDown" || params.type === "rawKeyDown"
      ? inPageEditingCommand(params)
      : undefined;
  const armed = await arm(wc, "key", lastKeyEvent(params), command);
  if (armed === "focus in a cross-origin frame") {
    return (await frameRoute(entry, wc, "keys")) ?? armed;
  }
  if (armed !== true) {
    return armed;
  }
  for (const event of events) {
    wc.sendInputEvent(event);
  }
  // CDP answers a key once the page has handled it, and agent-browser's next
  // command (a snapshot, the key's release) assumes it has; sendInputEvent
  // answers at once, so wait for the page to see the key's last event.
  const how = await inTypingWorld(
    wc,
    "globalThis.__instrumentTyping?.handled()",
    KEY_HANDLED_TIMEOUT_MS + PROBE_TIMEOUT_MS,
  );
  if (how === "timeout" || how === undefined) {
    log.debug(
      `key ${params.type} ${params.key ?? ""} sent without focus targetId=${entry.targetId}: the page did not report handling it within ${KEY_HANDLED_TIMEOUT_MS}ms`,
    );
  }
  tally(entry, "keys");
  return true;
}

async function arm(
  wc: WebContents,
  mode: "key" | "text",
  last?: string,
  command?: string,
): Promise<FocusFreeMiss | true> {
  const answer = await inTypingWorld(
    wc,
    `(${ARM_SOURCE})(${JSON.stringify(mode)}, ${JSON.stringify(last ?? "")}, ${KEYPRESS_GRACE_MS}, ${KEY_HANDLED_TIMEOUT_MS}, ${JSON.stringify(command ?? "")})`,
  );
  switch (answer) {
    case "armed":
      return true;
    case "frame":
      return "focus in a cross-origin frame";
    case "none":
      return "no text field has focus";
    default:
      return "page did not answer";
  }
}

/**
 * The frame session to type on when focus is in a frame of its own process,
 * counted as typed. Undefined when focus is in no cross-origin frame the page
 * names. A cross-origin frame with no session of its own is either in the
 * page's process (same site, another origin), where the debugger gives it no
 * target, or one the debugger has not attached yet.
 */
async function frameRoute(
  entry: BrowserEntry,
  wc: WebContents,
  kind: "keys" | "text",
): Promise<FocusFreeMiss | FrameRoute | undefined> {
  let frameSession: string | undefined;
  for (let depth = 0; depth < MAX_FRAME_DEPTH; depth++) {
    const frameId = await focusedFrameId(wc, frameSession);
    if (frameId === undefined) {
      break;
    }
    frameSession = entry.frameSessions.get(frameId);
    if (frameSession === undefined) {
      return "focus in a frame with no debugger session";
    }
  }
  if (frameSession === undefined) {
    return undefined;
  }
  tally(entry, kind);
  return { frameSession };
}

/**
 * The id of the frame in a process of its own that focus is in, asked of the
 * page (or of a frame, on its session). Chromium names such a frame's target
 * by this id, so it is what `frameSessions` is keyed by.
 */
async function focusedFrameId(
  wc: WebContents,
  frameSession: string | undefined,
): Promise<string | undefined> {
  const send = (method: string, params: object) =>
    frameSession === undefined
      ? wc.debugger.sendCommand(method, params)
      : wc.debugger.sendCommand(method, params, frameSession);
  try {
    // Cast: the debugger answers CDP commands untyped.
    const { result } = (await withinTimeout(
      send("Runtime.evaluate", {
        expression: FOCUSED_FRAME_OWNER,
        silent: true,
      }),
      PROBE_TIMEOUT_MS,
      () => new Error("the page did not answer"),
    )) as Protocol.Runtime.EvaluateResponse;
    const { objectId } = result;
    if (objectId === undefined) {
      return undefined;
    }
    try {
      // Cast: as above.
      const { node } = (await withinTimeout(
        send("DOM.describeNode", { objectId }),
        PROBE_TIMEOUT_MS,
        () => new Error("the page did not answer"),
      )) as Protocol.DOM.DescribeNodeResponse;
      return node.frameId;
    } finally {
      send("Runtime.releaseObject", { objectId }).catch(() => undefined);
    }
  } catch {
    return undefined;
  }
}

/**
 * Keeps `entry.frameSessions` to what the guest's debugger has attached, from
 * its attach and detach events.
 */
export function noteFrameSession(
  entry: BrowserEntry,
  method: string,
  params: unknown,
): void {
  if (method === "Target.attachedToTarget") {
    // Cast: debugger events arrive untyped.
    const { sessionId, targetInfo } =
      params as Protocol.Target.AttachedToTargetEvent;
    if (targetInfo.type === "iframe") {
      entry.frameSessions.set(targetInfo.targetId, sessionId);
    }
  } else if (method === "Target.detachedFromTarget") {
    // Cast: as above.
    const { sessionId } = params as Protocol.Target.DetachedFromTargetEvent;
    for (const [frameId, session] of entry.frameSessions) {
      if (session === sessionId) {
        entry.frameSessions.delete(frameId);
      }
    }
  }
}

/**
 * Switches on the network events of a frame the guest's debugger just
 * attached in a process of its own. A frame is attached running (the agent's
 * CDP bridge never pauses one at its start), and its document's
 * `Network.loadingFinished` comes on the frame's own session alone, often
 * before the agent has heard of the frame and switched them on itself; main
 * hears the attach first, so the finish is not over before anyone listens.
 */
export function enableFrameNetwork(
  wc: WebContents,
  method: string,
  params: unknown,
): void {
  if (method !== "Target.attachedToTarget") {
    return;
  }
  // Cast: debugger events arrive untyped.
  const { sessionId, targetInfo } =
    params as Protocol.Target.AttachedToTargetEvent;
  if (targetInfo.type === "iframe") {
    void wc.debugger
      .sendCommand("Network.enable", {}, sessionId)
      .catch(() => undefined);
  }
}

/** Runs a script in the typing world; undefined when the page fails or does not answer in time. */
async function inTypingWorld(
  wc: WebContents,
  code: string,
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<unknown> {
  return await withinTimeout(
    Promise.resolve()
      .then(
        // Cast: Electron types the script's answer as `any`.
        () =>
          wc.executeJavaScriptInIsolatedWorld(TYPING_WORLD, [
            { code },
          ]) as Promise<unknown>,
      )
      .catch(() => undefined),
    timeoutMs,
    () => undefined,
  );
}

async function withinTimeout<T>(
  answer: Promise<T>,
  timeoutMs: number,
  onTimeout: () => Error | T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      answer,
      new Promise<T>((resolve, reject) => {
        timer = setTimeout(() => {
          const outcome = onTimeout();
          if (outcome instanceof Error) {
            reject(outcome);
          } else {
            resolve(outcome);
          }
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// How long a tab's typing has to be quiet before its tally is logged, so a
// burst of characters is one line rather than one per character.
const TALLY_QUIET_MS = 3000;

const tallies = new WeakMap<
  BrowserEntry,
  { keys: number; text: number; timer: ReturnType<typeof setTimeout> }
>();

/**
 * Counts what each tab was sent without focus and logs it once the tab's
 * typing goes quiet: set beside the focus-taking path's own lines, these say
 * how much agent typing now leaves the person's caret alone.
 */
function tally(entry: BrowserEntry, kind: "keys" | "text") {
  const current = tallies.get(entry);
  if (current) {
    clearTimeout(current.timer);
  }
  const counts = {
    keys: (current?.keys ?? 0) + (kind === "keys" ? 1 : 0),
    text: (current?.text ?? 0) + (kind === "text" ? 1 : 0),
  };
  tallies.set(entry, {
    ...counts,
    timer: setTimeout(() => {
      tallies.delete(entry);
      log.info(
        `typed without focus targetId=${entry.targetId} text=${counts.text} keys=${counts.keys}`,
      );
    }, TALLY_QUIET_MS),
  });
}
