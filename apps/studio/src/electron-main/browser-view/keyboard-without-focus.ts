import type { Protocol } from "devtools-protocol";
import type { KeyboardInputEvent, WebContents } from "electron";

import { CdpCommandTimeoutError } from "@instrument-org/workspace/electron";

import type { BrowserEntry } from "./entry";

import { log } from "./log";
import { macEditingCommand } from "./mac-editing-commands";
import { ARM_SOURCE, FOCUSED_FRAME_OWNER } from "./typing-page-scripts";

// Agent typing, which goes to the page it is for and never by the window's
// keyboard focus.
//
// A guest is an inner WebContents of the Studio window, so CDP keyboard input
// sent on its debugger goes to whichever widget holds the window's focus: the
// person's message box, in this window or in another page
// (docs/findings/cdp-keyboard-input-follows-window-focus.md). Two Electron
// calls are addressed to the guest itself instead: `insertText` commits text
// through the guest renderer's own input method, the commit CDP
// `Input.insertText` makes, and `sendInputEvent` hands a key to the guest's own
// widget. The page sees the same trusted events either way, and both reach
// every frame in the page's own process. Neither reaches a frame in a process
// of its own, and `insertText` crashes the guest's renderer when nothing in the
// page holds focus, so both go through a check of where typing would land
// first. A frame in a process of its own is typed into on its own debugger
// session, where CDP input goes to the frame rather than to the window's focus.
// What none of these can carry is refused.

/**
 * The isolated world the check and its listeners run in: the page's own
 * scripts cannot see or redefine what runs there.
 */
const TYPING_WORLD = 1078;
/** The same for a frame reached through the debugger, which names its worlds. */
const TYPING_WORLD_NAME = "instrument-typing";
// How many cross-origin frames, one inside the next, focus is followed through.
const MAX_FRAME_DEPTH = 4;

// One page round trip.
const PROBE_TIMEOUT_MS = 1000;
// What the check of where typing lands gets. A page that does not answer is
// not typed into blind, so a busy one has as long as a command has.
const ARM_TIMEOUT_MS = 5000;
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
 * These, single printable ASCII characters and characters beyond ASCII (é, 日)
 * are carried; any other key (a media key) is refused. The modifiers on their own are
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
// A character no key of the table types. Every name of a key is ASCII.
const BEYOND_ASCII = /[^\p{ASCII}]/u;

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
 * key outside the table, or text the key would not type. A character beyond
 * ASCII is the `char` that types it, with nothing for its release. A chord with
 * Control, Alt or Meta goes to the guest's widget as it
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
    if (chord || !typesBeyondAscii(params)) {
      return undefined;
    }
    return params.type === "keyDown" || params.type === "char"
      ? [{ keyCode: params.key, modifiers: [], type: "char" }]
      : [];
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
 * Gives a key beyond ASCII the text it types, for a frame's own session:
 * agent-browser names such a key without it, and the key then types nothing.
 */
export function withTypedCharacter(method: string, params: unknown): unknown {
  if (method !== "Input.dispatchKeyEvent") {
    return params;
  }
  // Cast: params crosses the string-keyed bridge from agent-browser.
  const event = (params ?? {}) as Protocol.Input.DispatchKeyEventRequest;
  return event.type === "keyDown" &&
    !event.text &&
    !((event.modifiers ?? 0) & (ALT | CONTROL | META)) &&
    typesBeyondAscii(event)
    ? { ...event, text: event.key }
    : params;
}

function typesBeyondAscii(
  params: Protocol.Input.DispatchKeyEventRequest,
): params is Protocol.Input.DispatchKeyEventRequest & { key: string } {
  return params.key !== undefined && BEYOND_ASCII.test(params.key);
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
    (typesBeyondAscii(params) ||
      text === "\r" ||
      (text.length > 0 && text !== "\t"));
  return typesCharacter ? "keypress" : "keydown";
}

/** Why a command was not typed. */
export type NotTyped =
  | "focus in a cross-origin frame"
  | "focus in a frame with no debugger session"
  | "no key translation"
  | "no text field has focus"
  | "page did not answer"
  | "page fired no input event";

/** Where a command for a field in a frame of its own process goes: that frame's session. */
export type FrameRoute = { frameSession: string };

/** A cross-origin frame, by the context its check runs in and the session that has it, the page's own when none is given. */
type CheckedFrame = { contextId: number; frameSession?: string };

/** The guests a key of the agent's is being handed to. */
const sendingKeysTo = new WeakSet<WebContents>();

/**
 * Whether the key a guest's `before-input-event` is raised for is the agent's.
 * Electron raises it inside the call that sends the key, so this is exact,
 * where the agent's commands being under way says only that the key may be.
 */
export function isAgentKey(wc: WebContents): boolean {
  return sendingKeysTo.has(wc);
}

/**
 * Sends one keyboard command to the guest without the window's focus. Answers
 * `true` once the page has it, or once it was sent and the page did not say
 * otherwise; the frame session to send it on when focus is in a frame of its
 * own process; or the reason it was not typed. A commit that never answers
 * throws, since it may have landed.
 */
export async function typeWithoutFocus(
  entry: BrowserEntry,
  method: string,
  params: unknown,
): Promise<FrameRoute | NotTyped | true> {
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
): Promise<FrameRoute | NotTyped | true> {
  // Nothing to commit, and a commit of nothing fires no event to confirm it.
  if (text === "") {
    return true;
  }
  const armed = await armWhereFocusIs(entry, wc, "text", ["text"]);
  if (typeof armed === "string" || "frameSession" in armed) {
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
    PROBE_TIMEOUT_MS,
    armed.frame,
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
): Promise<FrameRoute | NotTyped | true> {
  const events = electronKeyEvents(params);
  if (!events) {
    // CDP carries what Electron's key events cannot (a chord's editing
    // commands) to a frame of its own on the frame's session.
    const focused = await focusedFrame(entry, wc);
    if (typeof focused !== "object" || focused.frameSession === undefined) {
      return "no key translation";
    }
    tally(entry, "keys");
    return { frameSession: focused.frameSession };
  }
  if (events.length === 0) {
    return true;
  }
  const command =
    params.type === "keyDown" || params.type === "rawKeyDown"
      ? inPageEditingCommand(params)
      : undefined;
  const armed = await armWhereFocusIs(entry, wc, "keys", [
    "key",
    lastKeyEvent(params),
    command,
  ]);
  if (typeof armed === "string" || "frameSession" in armed) {
    return armed;
  }
  sendingKeysTo.add(wc);
  try {
    for (const event of events) {
      wc.sendInputEvent(event);
    }
  } finally {
    sendingKeysTo.delete(wc);
  }
  // CDP answers a key once the page has handled it, and agent-browser's next
  // command (a snapshot, the key's release) assumes it has; sendInputEvent
  // answers at once, so wait for the page to see the key's last event.
  const how = await inTypingWorld(
    wc,
    "globalThis.__instrumentTyping?.handled()",
    KEY_HANDLED_TIMEOUT_MS + PROBE_TIMEOUT_MS,
    armed.frame,
  );
  if (how === "timeout" || how === undefined) {
    log.debug(
      `key ${params.type} ${params.key ?? ""} sent without focus targetId=${entry.targetId}: the page did not report handling it within ${KEY_HANDLED_TIMEOUT_MS}ms`,
    );
  }
  tally(entry, "keys");
  return true;
}

type ArmArgs = [mode: "key" | "text", last?: string, command?: string];

/**
 * Listens for what is about to be sent where focus is: in the page, or in a
 * frame of its process from another origin, whose document the page's own
 * check cannot reach. Answers with the frame's session instead when focus is
 * in a frame of its own process that takes what is sent, counted as typed.
 */
async function armWhereFocusIs(
  entry: BrowserEntry,
  wc: WebContents,
  kind: "keys" | "text",
  args: ArmArgs,
): Promise<FrameRoute | NotTyped | { frame?: CheckedFrame }> {
  const armed = await arm(wc, args);
  if (armed === true) {
    return {};
  }
  if (armed !== "focus in a cross-origin frame") {
    return armed;
  }
  const focused = await focusedFrame(entry, wc);
  if (focused === undefined) {
    return armed;
  }
  if (typeof focused === "string") {
    return focused;
  }
  const { frameSession } = focused;
  const armedInFrame = await arm(wc, args, focused);
  if (armedInFrame !== true) {
    return armedInFrame;
  }
  if (frameSession === undefined) {
    return { frame: focused };
  }
  tally(entry, kind);
  return { frameSession };
}

async function arm(
  wc: WebContents,
  [mode, last, command]: ArmArgs,
  frame?: CheckedFrame,
): Promise<NotTyped | true> {
  const answer = await inTypingWorld(
    wc,
    `(${ARM_SOURCE})(${JSON.stringify(mode)}, ${JSON.stringify(last ?? "")}, ${KEYPRESS_GRACE_MS}, ${KEY_HANDLED_TIMEOUT_MS}, ${JSON.stringify(command ?? "")})`,
    ARM_TIMEOUT_MS,
    frame,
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
 * The cross-origin frame focus is in, followed through the frames inside it.
 * One in a process of its own has a session; one in the process of the page or
 * of such a frame (same site, another origin) is given no target, and is in
 * the widget of what it is in, which takes its keys. Undefined when the page
 * names none. A frame in neither is one the debugger has not attached yet.
 */
async function focusedFrame(
  entry: BrowserEntry,
  wc: WebContents,
): Promise<CheckedFrame | NotTyped | undefined> {
  let frame: CheckedFrame | undefined;
  for (let depth = 0; depth < MAX_FRAME_DEPTH; depth++) {
    const frameId = await focusedFrameId(
      debuggerSender(wc, frame?.frameSession),
      frame?.contextId,
    );
    if (frameId === undefined) {
      break;
    }
    const frameSession =
      entry.frameSessions.get(frameId) ?? frame?.frameSession;
    const contextId = await typingContextOf(
      debuggerSender(wc, frameSession),
      frameId,
    );
    if (contextId === undefined) {
      return "focus in a frame with no debugger session";
    }
    frame = { contextId, frameSession };
  }
  return frame;
}

type DebuggerSender = (method: string, params: object) => Promise<unknown>;

/** One session of the guest's debugger, the page's own when none is given. */
function sendToSession(
  wc: WebContents,
  frameSession: string | undefined,
): DebuggerSender {
  return (method, params) =>
    frameSession === undefined
      ? wc.debugger.sendCommand(method, params)
      : wc.debugger.sendCommand(method, params, frameSession);
}

/** The same, for a question that answers at once or not at all. */
function debuggerSender(
  wc: WebContents,
  frameSession: string | undefined,
): DebuggerSender {
  const send = sendToSession(wc, frameSession);
  return (method, params) =>
    withinTimeout<unknown>(
      send(method, params),
      PROBE_TIMEOUT_MS,
      () => new Error("the page did not answer"),
    );
}

/**
 * The typing world's context in a frame of the session's own process;
 * undefined for a frame in another, which the session's tree leaves out.
 */
async function typingContextOf(
  send: DebuggerSender,
  frameId: string,
): Promise<number | undefined> {
  const holds = ({ childFrames, frame }: Protocol.Page.FrameTree): boolean =>
    frame.id === frameId || (childFrames ?? []).some(holds);
  try {
    // Cast: the debugger answers CDP commands untyped.
    const { frameTree } = (await send(
      "Page.getFrameTree",
      {},
    )) as Protocol.Page.GetFrameTreeResponse;
    if (!holds(frameTree)) {
      return undefined;
    }
    // Cast: as above. Asked again for a frame, it answers with the same world.
    const { executionContextId } = (await send("Page.createIsolatedWorld", {
      frameId,
      worldName: TYPING_WORLD_NAME,
    })) as Protocol.Page.CreateIsolatedWorldResponse;
    return executionContextId;
  } catch {
    return undefined;
  }
}

/**
 * The id of the cross-origin frame focus is in, asked of the page, of a frame
 * of its process (by context) or of a frame on its session. Chromium names the
 * target of a frame in a process of its own by this id, so it is what
 * `frameSessions` is keyed by.
 */
async function focusedFrameId(
  send: DebuggerSender,
  contextId: number | undefined,
): Promise<string | undefined> {
  try {
    // Cast: the debugger answers CDP commands untyped.
    const { result } = (await send("Runtime.evaluate", {
      ...(contextId === undefined ? {} : { contextId }),
      expression: FOCUSED_FRAME_OWNER,
      silent: true,
    })) as Protocol.Runtime.EvaluateResponse;
    const { objectId } = result;
    if (objectId === undefined) {
      return undefined;
    }
    try {
      // Cast: as above.
      const { node } = (await send("DOM.describeNode", {
        objectId,
      })) as Protocol.DOM.DescribeNodeResponse;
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

/** Runs a script in the typing world, the page's or a frame's; undefined when it fails or does not answer in time. */
async function inTypingWorld(
  wc: WebContents,
  code: string,
  timeoutMs: number,
  frame?: CheckedFrame,
): Promise<unknown> {
  const run = async (): Promise<unknown> => {
    if (!frame) {
      return await wc.executeJavaScriptInIsolatedWorld(TYPING_WORLD, [
        { code },
      ]);
    }
    // Cast: the debugger answers CDP commands untyped.
    const { result } = (await sendToSession(wc, frame.frameSession)(
      "Runtime.evaluate",
      {
        awaitPromise: true,
        contextId: frame.contextId,
        expression: code,
        returnByValue: true,
        silent: true,
      },
    )) as Protocol.Runtime.EvaluateResponse;
    return result.value as unknown;
  };
  return await withinTimeout(
    run().catch(() => undefined),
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
 * Counts what each tab was sent and logs it once the tab's typing goes quiet,
 * beside a line for each command refused.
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
