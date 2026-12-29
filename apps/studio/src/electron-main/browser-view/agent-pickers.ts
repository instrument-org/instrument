import type { WebContents } from "electron";

import { randomBytes } from "node:crypto";

import { type PagePicker } from "@instrument-org/workspace/browser";

import type { BrowserEntry } from "./entry";

import {
  CONTROL_POPUP_SOURCE,
  KEEP_MENU_CLOSED_SOURCE,
} from "./control-popup-scripts";
import { notePageRefusedPicker } from "./workspace-browser";
import { log } from "./log";

/** How long an agent's press has to reach the page, as long as its command waits for an answer. */
const PRESS_ARRIVES_MS = 5000;

const randomName = () => `_${randomBytes(16).toString("hex")}`;

/**
 * The binding a page's wrapped picker calls when it refuses, naming which;
 * main hears it as `Runtime.bindingCalled`. Named at random for the app's
 * run, and named again when a page already has a property by that name.
 */
let refusedBinding = randomName();

/**
 * The event type a wrapped document's control listens for on its window,
 * where main finds it over the debugger. Nothing dispatches it.
 */
const CONTROL_EVENT = randomName();

// The page's own pickers, wrapped so that while an agent drives the tab each
// refuses as a person's Cancel would (a floating video as a browser refuses
// a page with no user gesture), and tells main which it was through the
// binding, which it takes off the page's global into its own closure. Each
// wrapper is a Proxy of the page's function, and `Function.prototype.toString`
// answers for it as for that function, so the page sees its own functions.
// A color or date field opens its own picker on a click, a script's or the
// agent's, so the click's default is canceled there. That and a field's
// `showPicker` tell main nothing: a click on a date field most often asks for
// no picker, and which part of the field it hit is hidden from the page.
// The control is a listener for an event type only main knows: a name holds
// the document again, taking the binding of that name, and null releases it.
const PAGE_FUNCTION = `function (controlEvent, binding) {
  const apply = Reflect.apply;
  const originals = new WeakMap();
  let held = false;
  let tell;
  const control = (state) => {
    if (state === null) { held = false; return; }
    if (typeof state !== "string") return;
    const found = globalThis[state];
    if (typeof found === "function") { tell = found; delete globalThis[state]; }
    held = true;
  };
  const wrap = (owner, name, call) => {
    const original = owner[name];
    if (typeof original !== "function") return;
    const wrapped = new Proxy(original, { apply: call });
    originals.set(wrapped, original);
    owner[name] = wrapped;
  };
  const refuse = (picker, answer) => (target, self, args) => {
    if (!held) return apply(target, self, args);
    try { tell?.(picker); } catch {}
    return answer();
  };
  const canceled = () => Promise.reject(new DOMException("The user aborted a request.", "AbortError"));
  wrap(globalThis, "print", refuse("print", () => undefined));
  wrap(globalThis, "showSaveFilePicker", refuse("save", canceled));
  wrap(globalThis, "showOpenFilePicker", refuse("open", canceled));
  wrap(globalThis, "showDirectoryPicker", refuse("folder", canceled));
  const video = globalThis.HTMLVideoElement?.prototype;
  if (video) wrap(video, "requestPictureInPicture", refuse("pictureInPicture", () => Promise.reject(new DOMException("Must be handling a user gesture if there isn't already an element in Picture-in-Picture.", "NotAllowedError"))));
  const popupOf = ${CONTROL_POPUP_SOURCE};
  const showPicker = (target, self, args) => {
    const popup = held ? popupOf(self) : "";
    if (!popup) return apply(target, self, args);
    if (popup === "menu") { try { tell?.("menu"); } catch {} }
  };
  for (const control of [globalThis.HTMLInputElement, globalThis.HTMLSelectElement]) {
    if (control) wrap(control.prototype, "showPicker", showPicker);
  }
  addEventListener("click", (event) => {
    if (held && popupOf(event.composedPath()[0]) === "picker") event.preventDefault();
  }, true);
  wrap(Function.prototype, "toString", (target, self, args) => apply(target, originals.get(self) ?? self, args));
  addEventListener(controlEvent, control);
  control(binding);
}`;

/**
 * A tab's hold for an agent: the page script that wraps its pickers in each
 * new document, and whether the person took them back while the hold was
 * still being set up.
 */
interface PickerHold {
  released: boolean;
  scriptId: string | undefined;
}

/** A tab whose pickers are held for an agent. */
const holds = new WeakMap<BrowserEntry, PickerHold>();

/**
 * Holds what a page would put up on the person's screen for a click while an
 * agent drives its tab: the file chooser of an upload control (intercepted
 * over the debugger, so Chromium never shows it), and the print dialog, the
 * save, open and folder pickers, a video's floating window, and the pickers
 * of color and date fields (wrapped in each of its documents). A dropdown's
 * menu opens on the press itself, sooner than a hold could be given back for
 * the person's, so each press of an agent's keeps it closed instead
 * (`keepMenuClosed`). Each is refused and told to the session driving the tab
 * (`notePageRefusedPicker`), until the person's own input in the tab gives
 * them back (`releasePickersToPerson`). A tab already held is left as it is.
 */
export async function holdPickersForAgent(entry: BrowserEntry) {
  const wc = entry.webContents;
  if (holds.has(entry) || !wc || wc.isDestroyed()) {
    return;
  }
  const hold: PickerHold = { released: false, scriptId: undefined };
  holds.set(entry, hold);
  const objectGroup = nextObjectGroup();
  try {
    await send(wc, "Page.enable");
    await send(wc, "Page.setInterceptFileChooserDialog", { enabled: true });
    if (await pageHasProperty(wc, refusedBinding)) {
      refusedBinding = randomName();
    }
    const binding = refusedBinding;
    // Cast: the debugger answers untyped.
    const added = (await send(wc, "Page.addScriptToEvaluateOnNewDocument", {
      source: `(${PAGE_FUNCTION})(${JSON.stringify(CONTROL_EVENT)}, ${JSON.stringify(binding)})`,
    })) as { identifier?: string } | undefined;
    hold.scriptId = added?.identifier;
    // The documents are found before the binding goes onto their globals,
    // so each takes it off in the next step.
    const documents = await frameDocuments(wc, objectGroup);
    await send(wc, "Runtime.addBinding", { name: binding });
    await Promise.all(
      documents.map(({ control, top, window }) =>
        inFrame(
          top,
          control === undefined
            ? callOn(wc, window, PAGE_FUNCTION, [CONTROL_EVENT, binding])
            : callOn(wc, control, "function (binding) { this(binding); }", [
                binding,
              ]),
        ),
      ),
    );
  } catch (error) {
    // The next command tries again, so nothing set up so far stays behind.
    if (holds.get(entry) === hold) {
      holds.delete(entry);
    }
    log.warn(`Could not hold pickers targetId=${entry.targetId}`, error);
    unhold(entry, hold);
    return;
  } finally {
    releaseObjectGroup(wc, objectGroup);
  }
  // The person's input came while the hold was being set up, whose last
  // steps the release could not yet undo.
  if (hold.released) {
    unhold(entry, hold);
  }
}

/** Gives a tab's pickers back to the person, whose input in it just counted. */
export function releasePickersToPerson(entry: BrowserEntry) {
  const hold = holds.get(entry);
  if (!hold) {
    return;
  }
  holds.delete(entry);
  hold.released = true;
  unhold(entry, hold);
}

/**
 * Undoes what a hold set up in a tab, as far as it got, releasing every
 * document it wrapped that is still open, those loaded during the hold
 * included. A newer hold already under way keeps the tab held, so only this
 * hold's own page script goes.
 */
function unhold(entry: BrowserEntry, { scriptId }: PickerHold) {
  const wc = entry.webContents;
  if (!wc || wc.isDestroyed() || !wc.debugger.isAttached()) {
    return;
  }
  const newer = holds.has(entry);
  // Sent in this order, so no document loaded after the page script goes is
  // missed by the release.
  void Promise.all([
    newer
      ? undefined
      : send(wc, "Page.setInterceptFileChooserDialog", { enabled: false }),
    scriptId === undefined
      ? undefined
      : send(wc, "Page.removeScriptToEvaluateOnNewDocument", {
          identifier: scriptId,
        }),
    newer
      ? undefined
      : send(wc, "Runtime.removeBinding", { name: refusedBinding }),
    newer ? undefined : releaseDocuments(entry, wc),
  ]).catch((error: unknown) => {
    log.warn(`Could not release pickers targetId=${entry.targetId}`, error);
  });
}

async function releaseDocuments(entry: BrowserEntry, wc: WebContents) {
  const objectGroup = nextObjectGroup();
  try {
    const documents = await frameDocuments(wc, objectGroup);
    // A hold begun since sends its own calls after this one's would go, and
    // they keep each document held.
    if (holds.has(entry)) {
      return;
    }
    await Promise.all(
      documents.flatMap(({ control, top }) =>
        control === undefined
          ? []
          : [inFrame(top, callOn(wc, control, "function () { this(null); }"))],
      ),
    );
  } finally {
    releaseObjectGroup(wc, objectGroup);
  }
}

/** A document of the tab: its window and, once wrapped, its control. */
interface FrameDocument {
  control: string | undefined;
  top: boolean;
  window: string;
}

/**
 * The documents of the tab's frames this debugger reaches: the top one, and
 * those of frames in the same process. A frame that goes while being reached
 * is left out.
 */
async function frameDocuments(
  wc: WebContents,
  objectGroup: string,
): Promise<FrameDocument[]> {
  // Cast: the debugger answers untyped.
  const { frameTree } = (await send(wc, "Page.getFrameTree")) as {
    frameTree: FrameTree;
  };
  const top = topWindow(wc, objectGroup).then((window) =>
    frameDocument(wc, window, true),
  );
  const children = childFrameIds(frameTree).map((frameId) =>
    inFrame(
      false,
      frameWindow(wc, frameId, objectGroup).then((window) =>
        frameDocument(wc, window, false),
      ),
    ),
  );
  const documents = await Promise.all([top, ...children]);
  return documents.filter((document) => document !== undefined);
}

interface FrameTree {
  childFrames?: FrameTree[];
  frame: { id: string };
}

function childFrameIds({ childFrames = [] }: FrameTree): string[] {
  return childFrames.flatMap((child) => [
    child.frame.id,
    ...childFrameIds(child),
  ]);
}

async function topWindow(wc: WebContents, objectGroup: string) {
  // Cast: the debugger answers untyped.
  const { result } = (await send(wc, "Runtime.evaluate", {
    expression: "globalThis",
    objectGroup,
  })) as { result: RemoteObject };
  return objectIdOf(result);
}

/** A child frame's window, reached through the element that shows it. */
async function frameWindow(
  wc: WebContents,
  frameId: string,
  objectGroup: string,
) {
  // Casts: the debugger answers untyped.
  const owner = (await send(wc, "DOM.getFrameOwner", { frameId })) as {
    backendNodeId: number;
  };
  const { node } = (await send(wc, "DOM.describeNode", {
    backendNodeId: owner.backendNodeId,
  })) as { node: { contentDocument?: { backendNodeId: number } } };
  if (!node.contentDocument) {
    throw new Error(`No document in frame ${frameId}`);
  }
  const { object } = (await send(wc, "DOM.resolveNode", {
    backendNodeId: node.contentDocument.backendNodeId,
    objectGroup,
  })) as { object: RemoteObject };
  const { result } = (await send(wc, "Runtime.callFunctionOn", {
    functionDeclaration: "function () { return this.defaultView; }",
    objectGroup,
    objectId: objectIdOf(object),
  })) as { result: RemoteObject };
  return objectIdOf(result);
}

async function frameDocument(
  wc: WebContents,
  window: string,
  top: boolean,
): Promise<FrameDocument> {
  // Cast: the debugger answers untyped.
  const { listeners } = (await send(wc, "DOMDebugger.getEventListeners", {
    objectId: window,
  })) as { listeners: { handler?: RemoteObject; type: string }[] };
  const control = listeners.find(({ type }) => type === CONTROL_EVENT)?.handler
    ?.objectId;
  return { control, top, window };
}

/**
 * A step in one frame's document: the top one's failing fails the whole, and
 * a child frame's, which can go at any moment, leaves that frame out.
 */
function inFrame<T>(top: boolean, step: Promise<T>) {
  return top ? step : step.catch(() => undefined);
}

async function pageHasProperty(wc: WebContents, name: string) {
  // Cast: the debugger answers untyped.
  const { result } = (await send(wc, "Runtime.evaluate", {
    expression: `${JSON.stringify(name)} in globalThis`,
    returnByValue: true,
  })) as { result: { value?: unknown } };
  return result.value === true;
}

interface RemoteObject {
  objectId?: string;
}

function objectIdOf({ objectId }: RemoteObject) {
  if (objectId === undefined) {
    throw new Error("The debugger answered with no object");
  }
  return objectId;
}

async function callOn(
  wc: WebContents,
  objectId: string,
  functionDeclaration: string,
  args: string[] = [],
) {
  await send(wc, "Runtime.callFunctionOn", {
    arguments: args.map((value) => ({ value })),
    functionDeclaration,
    objectId,
  });
}

let objectGroups = 0;

/** A group of its own for the objects one pass over the documents holds. */
function nextObjectGroup() {
  objectGroups += 1;
  return `picker-hold-${objectGroups}`;
}

function releaseObjectGroup(wc: WebContents, objectGroup: string) {
  if (wc.isDestroyed() || !wc.debugger.isAttached()) {
    return;
  }
  void send(wc, "Runtime.releaseObjectGroup", { objectGroup }).catch(
    () => undefined,
  );
}

/** Forgets a hold whose debugger went away with everything it set. */
export function forgetPickerHold(entry: BrowserEntry) {
  holds.delete(entry);
}

/**
 * Takes a debugger event that is a held picker's refusal, telling the
 * session driving the tab; true when it was one, which goes no further.
 */
export function takesRefusedPicker(
  entry: BrowserEntry,
  method: string,
  params: unknown,
): boolean {
  if (method === "Page.fileChooserOpened") {
    noteRefusedPicker(entry, "file");
    return true;
  }
  if (method !== "Runtime.bindingCalled") {
    return false;
  }
  // Cast: debugger events arrive untyped.
  const { name, payload } = params as { name?: string; payload?: string };
  if (name !== refusedBinding) {
    return false;
  }
  if (isPagePicker(payload)) {
    noteRefusedPicker(entry, payload);
  }
  return true;
}

/**
 * Keeps the menu of a dropdown under an agent's press closed: a menu is a
 * window of the system's, which shows over whatever the person is doing even
 * for a page nobody sees, and takes their keyboard while it is up. `ask`
 * asks the session the press goes out on, whose coordinates `point` is in.
 * Answers whether the press lands on such a dropdown.
 */
export async function keepMenuClosed(
  ask: (method: string, params?: object) => Promise<unknown>,
  point: { x: number; y: number },
): Promise<boolean> {
  // Casts: the debugger answers untyped.
  const { cssLayoutViewport } = (await ask("Page.getLayoutMetrics")) as {
    cssLayoutViewport?: { pageX: number; pageY: number };
  };
  if (!cssLayoutViewport) {
    return false;
  }
  // The one lookup by point that reaches into frames of another origin in the
  // same process. It takes whole pixels from the document's top left corner.
  const { backendNodeId } = (await ask("DOM.getNodeForLocation", {
    x: Math.round(point.x + cssLayoutViewport.pageX),
    y: Math.round(point.y + cssLayoutViewport.pageY),
  })) as { backendNodeId?: number };
  if (backendNodeId === undefined) {
    return false;
  }
  const objectGroup = nextObjectGroup();
  try {
    const { object } = (await ask("DOM.resolveNode", {
      backendNodeId,
      objectGroup,
    })) as { object: RemoteObject };
    const { result } = (await ask("Runtime.callFunctionOn", {
      arguments: [{ value: PRESS_ARRIVES_MS }],
      functionDeclaration: KEEP_MENU_CLOSED_SOURCE,
      objectId: objectIdOf(object),
      returnByValue: true,
    })) as { result: { value?: unknown } };
    return result.value === "menu";
  } finally {
    void ask("Runtime.releaseObjectGroup", { objectGroup }).catch(
      () => undefined,
    );
  }
}

/** Tells the session driving a tab of a picker its page was refused. */
export function noteRefusedPicker(entry: BrowserEntry, picker: PagePicker) {
  log.info(`picker refused for agent ${picker} targetId=${entry.targetId}`);
  notePageRefusedPicker(entry.targetId, picker);
}

function isPagePicker(value: unknown): value is PagePicker {
  return (
    value === "file" ||
    value === "folder" ||
    value === "menu" ||
    value === "open" ||
    value === "pictureInPicture" ||
    value === "print" ||
    value === "save"
  );
}

async function send(wc: WebContents, method: string, params?: object) {
  return (await wc.debugger.sendCommand(method, params)) as unknown;
}
