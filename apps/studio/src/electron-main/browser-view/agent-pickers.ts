import type { WebContents } from "electron";

import {
  notePageRefusedPicker,
  type PagePicker,
} from "@instrument-org/workspace/electron";

import type { BrowserEntry } from "./entry";

import { log } from "./log";

/**
 * The binding a page's wrapped picker calls when it refuses, naming which;
 * main hears it as `Runtime.bindingCalled`.
 */
const REFUSED_BINDING = "__instrumentRefusedPicker";

// The page's own pickers, wrapped so that while an agent drives the tab each
// refuses as a person's Cancel would, and tells main which it was. The state
// sits under a symbol of the page's global; a page that reaches it can only
// open its own pickers or refuse them.
const PAGE_SCRIPT = `(() => {
  const key = Symbol.for("instrument.agentHoldsPickers");
  if (globalThis[key]) { globalThis[key].hold(); return; }
  let held = true;
  const tell = (picker) => { try { globalThis[${JSON.stringify(REFUSED_BINDING)}]?.(picker); } catch {} };
  const canceled = () => Promise.reject(new DOMException("The user aborted a request.", "AbortError"));
  const wrap = (name, picker, refuse) => {
    const real = globalThis[name];
    if (typeof real !== "function") return;
    const wrapped = { [name](...args) {
      if (!held) return Reflect.apply(real, this, args);
      tell(picker);
      return refuse();
    } }[name];
    Object.defineProperty(globalThis, name, { configurable: true, enumerable: true, value: wrapped, writable: true });
  };
  wrap("print", "print", () => undefined);
  wrap("showSaveFilePicker", "save", canceled);
  wrap("showOpenFilePicker", "open", canceled);
  wrap("showDirectoryPicker", "folder", canceled);
  Object.defineProperty(globalThis, key, { value: { hold() { held = true; }, release() { held = false; } } });
})()`;

const RELEASE_SCRIPT = `globalThis[Symbol.for("instrument.agentHoldsPickers")]?.release()`;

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
 * over the debugger, so Chromium never shows it), and the print dialog and
 * the save, open and folder pickers (wrapped in the page). Each is refused
 * and told to the session driving the tab (`notePageRefusedPicker`), until
 * the person's own input in the tab gives them back
 * (`releasePickersToPerson`). A tab already held is left as it is.
 */
export async function holdPickersForAgent(entry: BrowserEntry) {
  const wc = entry.webContents;
  if (holds.has(entry) || !wc || wc.isDestroyed()) {
    return;
  }
  const hold: PickerHold = { released: false, scriptId: undefined };
  holds.set(entry, hold);
  try {
    await send(wc, "Page.enable");
    await send(wc, "Page.setInterceptFileChooserDialog", { enabled: true });
    await send(wc, "Runtime.addBinding", { name: REFUSED_BINDING });
    // Cast: the debugger answers untyped.
    const added = (await send(wc, "Page.addScriptToEvaluateOnNewDocument", {
      source: PAGE_SCRIPT,
    })) as { identifier?: string } | undefined;
    hold.scriptId = added?.identifier;
    await send(wc, "Runtime.evaluate", { expression: PAGE_SCRIPT });
  } catch (error) {
    // The next command tries again, so nothing set up so far stays behind.
    if (holds.get(entry) === hold) {
      holds.delete(entry);
    }
    log.warn(`Could not hold pickers targetId=${entry.targetId}`, error);
    unhold(entry, hold);
    return;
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
 * Undoes what a hold set up in a tab, as far as it got. A newer hold already
 * under way keeps the tab held, so only this hold's own page script goes.
 */
function unhold(entry: BrowserEntry, { scriptId }: PickerHold) {
  const wc = entry.webContents;
  if (!wc || wc.isDestroyed() || !wc.debugger.isAttached()) {
    return;
  }
  const newer = holds.has(entry);
  void Promise.all([
    newer
      ? undefined
      : send(wc, "Page.setInterceptFileChooserDialog", { enabled: false }),
    newer
      ? undefined
      : send(wc, "Runtime.evaluate", { expression: RELEASE_SCRIPT }),
    scriptId === undefined
      ? undefined
      : send(wc, "Page.removeScriptToEvaluateOnNewDocument", {
          identifier: scriptId,
        }),
  ]).catch((error: unknown) => {
    log.warn(`Could not release pickers targetId=${entry.targetId}`, error);
  });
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
    refused(entry, "file");
    return true;
  }
  if (method !== "Runtime.bindingCalled") {
    return false;
  }
  // Cast: debugger events arrive untyped.
  const { name, payload } = params as { name?: string; payload?: string };
  if (name !== REFUSED_BINDING) {
    return false;
  }
  if (isPagePicker(payload)) {
    refused(entry, payload);
  }
  return true;
}

function refused(entry: BrowserEntry, picker: PagePicker) {
  log.info(`picker refused for agent ${picker} targetId=${entry.targetId}`);
  notePageRefusedPicker(entry.targetId, picker);
}

function isPagePicker(value: unknown): value is PagePicker {
  return (
    value === "file" ||
    value === "folder" ||
    value === "open" ||
    value === "print" ||
    value === "save"
  );
}

async function send(wc: WebContents, method: string, params?: object) {
  return (await wc.debugger.sendCommand(method, params)) as unknown;
}
