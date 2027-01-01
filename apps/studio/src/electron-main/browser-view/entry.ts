import type { NavigationEntry, WebContents, WebContentsView } from "electron";

import {
  type AgentsAtPage,
  noAgentsAtPage,
} from "@instrument-org/workspace/browser";
import {
  type AbsolutePath,
  type BrowserTargetId,
} from "@instrument-org/workspace/schemas";
import { noop } from "radashi";

import { clearGuestSurface } from "./guest-surface";
import { log } from "./log";

// Bumped per createEntry so each entry (even a recreate of a just-destroyed
// target id) gets a distinct generation the renderer pool can diff against.
let generationCounter = 0;

/**
 * Where an entry is in reaching a guest. `pending` from createTarget until the
 * host accepts a `<webview>` for it in `will-attach-webview`; `accepted` until
 * `did-attach-webview` hands over that guest; `bound` once the guest is set but
 * its first load has not settled; `live` after; `gone` once removed for any
 * reason.
 */
export type EntryPhase = "accepted" | "bound" | "gone" | "live" | "pending";

/** What moves an entry between phases: the host's two attach callbacks, the guest's first load settling, the attach deadline, and removal. */
export type EntryPhaseEvent =
  | "attachTimedOut"
  | "didAttach"
  | "loadSettled"
  | "removed"
  | "willAttach";

const PHASE_TRANSITIONS: Record<
  EntryPhase,
  Partial<Record<EntryPhaseEvent, EntryPhase>>
> = {
  // A second `<webview>` mounted before the first attached is accepted too;
  // whichever `did-attach-webview` arrives first binds and the other is
  // ignored.
  accepted: {
    attachTimedOut: "gone",
    didAttach: "bound",
    removed: "gone",
    willAttach: "accepted",
  },
  bound: { loadSettled: "live", removed: "gone" },
  gone: {},
  live: { removed: "gone" },
  pending: { attachTimedOut: "gone", removed: "gone", willAttach: "accepted" },
};

/** The phase an event moves an entry to, or undefined when the entry refuses it. */
export function nextEntryPhase(
  phase: EntryPhase,
  event: EntryPhaseEvent,
): EntryPhase | undefined {
  return PHASE_TRANSITIONS[phase][event];
}

/** Moves the entry for an event it accepts; false, leaving it as it was, when it refuses. */
export function advanceEntry(entry: BrowserEntry, event: EntryPhaseEvent) {
  const next = nextEntryPhase(entry.phase, event);
  if (next === undefined) {
    return false;
  }
  entry.phase = next;
  return true;
}

/** Whether the entry has a guest bound to it, settled or not. */
export function hasGuest(entry: BrowserEntry) {
  return entry.phase === "bound" || entry.phase === "live";
}

export interface BrowserEntry {
  // The folders on this computer each agent attached to this guest can read,
  // by its attachment. See `mayPageNavigateTo`.
  agentFileRoots: Map<string, readonly string[]>;
  // The agents attached to this guest, and what each one's commands left on it.
  // They go with the entry: a page another window takes is a fresh guest,
  // with nothing on it to put back.
  agents: AgentsAtPage;
  // Whether the guest is asleep: hidden in the pool and throttled, drawing
  // nothing until a command or a slot wakes it (`guest-sleep.ts`).
  asleep: boolean;
  // Resolves when the guest attaches, rejects if the entry is removed first.
  attach: AttachSignal;
  // Whether the entry is being taken down: set before anything watching it
  // hears it go, so nothing they send in answer wakes or reaches the guest.
  closing: boolean;
  authorizedDownloadPath: null | string;
  /**
   * The name the agent's authorized download is saved under in
   * `authorizedDownloadPath`; null for the GUID agent-browser's own
   * `download` names it by.
   */
  authorizedDownloadName: null | string;
  /**
   * When the agent last authorized a download (`Date.now()`). A person's input
   * in the guest after it makes the next download theirs: agent-browser sends
   * the authorization ahead of its own click, and a click of theirs that
   * starts nothing would otherwise leave it to claim the person's.
   */
  authorizedDownloadAt: number;
  // Listeners notified once when the entry is removed from the manager (for
  // any reason: explicit close, detach, renderer crash). Drained as part of
  // the disposer chain so they never fire more than once. Used to surface
  // "view destroyed" to higher layers (e.g. the window browser machine).
  /** Captures of the guest in several pieces that have not finished, each by its hold with the attachment of the agent taking it, which keep it awake to draw each piece. */
  captureHolds: Map<number, string>;
  destructionListeners: Set<() => void>;
  detachListeners: Set<() => void>;
  // Disposers run once when the entry is torn down (either via explicit close
  // or detach). Each disposer must be idempotent-safe; it will be called at
  // most once because the set is cleared after draining.
  disposers: Set<() => void>;
  /** Downloads the guest started that have not finished, which keep it from being discarded. */
  downloadsRunning: number;
  /** Every event of the guest's debugger; `frameSession` names the frame session one came from, and is absent on the page's own. */
  eventListeners: Set<
    (method: string, params: unknown, frameSession?: string) => void
  >;
  /** The session the guest's debugger attached each frame in a process of its own under, by the frame's id. */
  frameSessions: Map<string, string>;
  // Monotonic per-entry id, bumped on every createEntry. The renderer pool keys
  // its `<webview>` by targetId, which is stable across a destroy+recreate of
  // the same tab; the generation lets the pool notice that recreate
  // (even when the two events coalesce into one stream snapshot) and remount a
  // fresh guest instead of stranding the destroyed one.
  generation: number;
  // Whether a main-frame navigation to a real URL has started on this guest.
  // False for the whole life of a target that only ever held `about:blank` --
  // agent-browser mints a page for any command that needs one, including
  // commands that only read existing state, so an entry existing does not mean
  // anything asked for a browser to be shown.
  navigated: boolean;
  // An agent has clicked or typed in it, which leaves state a reload loses.
  hasAgentInput: boolean;
  // CDP focus emulation is on for the debugger attached now, so the page
  // keeps believing it has focus when an agent's click hands it back.
  focusEmulated: boolean;
  // When an agent's command last reached the guest, which keeps another window
  // from taking the page out from under it.
  lastAgentCommandAt: number;
  // When an agent last sent the page anything, one that only reads it
  // included, which keeps the page drawing in a covered window.
  lastSentByAgentAt: number;
  // The window whose renderer mounts this guest, by its web contents; none
  // until there is a window to ask.
  hostId: null | number;
  phase: EntryPhase;
  /**
   * Answers a link its page followed that no web page answers (`slack://`,
   * the app's own `instrument://`), asked for by the document at `from`:
   * true once it has opened the link or refused it for an agent, and false
   * where the person is to be asked. Set as a guest attaches.
   */
  takeAppLink?: (url: string, from: string | undefined) => boolean;
  // Whether its tab was closed (`closeTarget`), so its guest going before it
  // attached is no failure.
  closeAsked: boolean;
  // The history the guest is given whole, coming up on the page at its index
  // as Chromium kept it: brought over from another window, back from being
  // discarded, or returned to by a tab's step. Its element loads nothing,
  // since that load would land on top. Null once the guest has come up on a
  // page: until then this is all there is of the tab's history.
  returnTo: null | { entries: NavigationEntry[]; index: number };
  // Workspace browser profile directory, threaded through BrowserConfig so the
  // task lifecycle can correlate a target with its storage without re-deriving
  // the path.
  partitionDir: AbsolutePath;
  // Maps download URL -> GUID from Page.downloadWillBegin, consumed by will-download.
  pendingDownloadGuids: Map<string, string>;
  // GUIDs of the agent's downloads not yet reported finished, whose finish
  // only `downloads.ts` reports (`holdsDownloadEvent`).
  agentDownloads: Set<string>;
  // Whether the tabs keep this page only as a step of a tab's history, back
  // or forward from what the tab shows (`tab-guests.ts`). Such a page is
  // closed once it makes sound (`put-away-sound.ts`).
  putAway: boolean;
  // Whether the guest is throttled where it is shown, its window covered or
  // minimized, until the window is back or a command wakes it
  // (`covered-pages.ts`).
  resting: boolean;
  // Whether a slot in the window shows this guest rather than parking it, as
  // the renderer pool last reported (`placeGuest` in `browser-pool.ts`).
  // Main cannot see the pool's slots, and a parked guest is still laid out
  // and painted, so nothing on the guest itself says which it is.
  shown: boolean;
  // Whether the guest is a spare, started ahead in a window under the id its
  // next page tab takes (`spare-guests.ts`). It is no tab's page until a tab
  // opens under that id, so nothing that lists the person's pages counts it.
  spare: boolean;
  // When the pool last parked it, 0 before it ever was.
  parkedAt: number;
  // Stable, externally-meaningful target id: the id of the tab it is drawn in.
  // Used as the manager Map key, the CDP URL path component, and the wire
  // identifier in BrowserConfig. Independent of webContents.id (which becomes
  // undefined after destruction in Electron 41+, electron/electron#50249).
  targetId: BrowserTargetId;
  // The tab whose page opened this one as a popup, and the name it gave it
  // (`window.open(url, name)`, empty for none). Null for every other tab.
  openedAs: null | { name: string; opener: BrowserTargetId };
  // The view a page's popup is drawn in, in its opener's window: a tab whose
  // page is a popup has no `<webview>`, and main places the view where the
  // renderer shows the tab (`placePopup`). Null for every other tab.
  popupView: null | WebContentsView;
  // The slot showing the popup's tab, as the renderer last placed it, kept
  // while its page in full screen stands over the whole window instead.
  popupSlot: null | { height: number; width: number; x: number; y: number };
  // The guest `<webview>`'s WebContents, bound in `did-attach-webview`. Null
  // between createTarget (which records the entry + asks the renderer to mount
  // a guest) and the attach completing.
  webContents: null | WebContents;
}

/** What waits for a guest to attach is refused with once its tab was closed, as asked: nothing went wrong. */
export class TargetClosedError extends Error {
  constructor(targetId: BrowserTargetId) {
    super(`agent browser target closed before attach: ${targetId}`);
    this.name = "TargetClosedError";
  }
}

// One-shot signal for "the guest attached (and its first load settled)". Created
// with the entry, resolved in bindGuest's did-finish-load, and rejected by
// fireDestruction if the entry is removed first (for any reason). Lets
// createTarget await attachment without a separate waiter registry, and fixes
// the hang where a createTarget racing a teardown/close would block until its
// own timeout instead of failing immediately.
interface AttachSignal {
  promise: Promise<void>;
  reject: (error: Error) => void;
  resolve: () => void;
  settled: boolean;
}

export function createEntry({
  hostId = null,
  partitionDir,
  returnTo = null,
  spare = false,
  targetId,
}: {
  hostId?: null | number;
  partitionDir: AbsolutePath;
  returnTo?: BrowserEntry["returnTo"];
  spare?: boolean;
  targetId: BrowserTargetId;
}): BrowserEntry {
  return {
    agentFileRoots: new Map(),
    agents: noAgentsAtPage(),
    asleep: false,
    attach: createAttachSignal(),
    closeAsked: false,
    closing: false,
    authorizedDownloadAt: 0,
    authorizedDownloadName: null,
    authorizedDownloadPath: null,
    captureHolds: new Map(),
    destructionListeners: new Set(),
    detachListeners: new Set(),
    disposers: new Set(),
    downloadsRunning: 0,
    eventListeners: new Set(),
    focusEmulated: false,
    frameSessions: new Map(),
    generation: ++generationCounter,
    hostId,
    hasAgentInput: false,
    lastAgentCommandAt: 0,
    lastSentByAgentAt: 0,
    navigated: false,
    partitionDir,
    parkedAt: 0,
    pendingDownloadGuids: new Map(),
    agentDownloads: new Set(),
    phase: "pending",
    openedAs: null,
    popupView: null,
    popupSlot: null,
    putAway: false,
    returnTo,
    resting: false,
    shown: false,
    spare,
    targetId,
    webContents: null,
  };
}

export function destroyEntry(
  entries: Map<BrowserTargetId, BrowserEntry>,
  targetId: BrowserTargetId,
) {
  const entry = entries.get(targetId);
  if (!entry) {
    return;
  }
  entry.closing = true;
  drainDisposers(entry);
  fireDestruction(entry);
  entries.delete(targetId);
  clearGuestSurface(targetId);
}

/**
 * Tells everything watching an entry's guest that it has gone, and stops
 * sending them its events. A guest replaced by one in another window has gone
 * too: what an agent switched on in the old one is not on in the new one, so a
 * watcher has to attach again.
 */
export function tellDetached(entry: BrowserEntry) {
  for (const listener of entry.detachListeners) {
    listener();
  }
  entry.detachListeners.clear();
  entry.eventListeners.clear();
}

export function handleDetach(
  entries: Map<BrowserTargetId, BrowserEntry>,
  targetId: BrowserTargetId,
) {
  const entry = entries.get(targetId);
  if (!entry) {
    return;
  }

  entry.closing = true;
  tellDetached(entry);
  drainDisposers(entry);
  fireDestruction(entry);
  entries.delete(targetId);
  clearGuestSurface(targetId);
}

export function subscribeEvents({
  ensureDebuggerAttached,
  entries,
  onDetach,
  onEvent,
  targetId,
}: {
  ensureDebuggerAttached: (entry: BrowserEntry) => void;
  entries: Map<BrowserTargetId, BrowserEntry>;
  onDetach: () => void;
  onEvent: (method: string, params: unknown, frameSession?: string) => void;
  targetId: BrowserTargetId;
}): () => void {
  const entry = entries.get(targetId);
  if (!entry) {
    onDetach();
    return noop;
  }

  ensureDebuggerAttached(entry);

  entry.eventListeners.add(onEvent);
  entry.detachListeners.add(onDetach);

  return () => {
    entry.eventListeners.delete(onEvent);
    entry.detachListeners.delete(onDetach);
    // Keep the debugger attached so subsequent connections (e.g. a second
    // agent-browser invocation in the same session) can reuse the target
    // without the entry being destroyed by the detach event.
  };
}

function createAttachSignal(): AttachSignal {
  let resolveFn: () => void = noop;
  let rejectFn: (error: Error) => void = noop;
  const promise = new Promise<void>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  // Swallow "unhandled rejection" if the entry is torn down before anything
  // awaits attachment; real awaiters (createTarget) still observe the rejection.
  promise.catch(noop);
  const signal: AttachSignal = {
    promise,
    reject: (error) => {
      if (!signal.settled) {
        signal.settled = true;
        rejectFn(error);
      }
    },
    resolve: () => {
      if (!signal.settled) {
        signal.settled = true;
        resolveFn();
      }
    },
    settled: false,
  };
  return signal;
}

function drainDisposers(entry: BrowserEntry) {
  for (const dispose of entry.disposers) {
    try {
      dispose();
    } catch (error) {
      log.warn(
        `disposer threw targetId=${entry.targetId} err=${String(error)}`,
      );
    }
  }
  entry.disposers.clear();
}

// Notify listeners that the entry is gone (any reason: explicit close, detach,
// renderer crash, or a handshake that timed out before the guest attached).
// Fired after disposers so cleanup runs first; drained so each fires at most
// once. Centralized here so it runs even for entries that never bound a guest.
function fireDestruction(entry: BrowserEntry) {
  advanceEntry(entry, "removed");
  // Fail any in-flight createTarget immediately instead of leaving it to time
  // out; a no-op once the guest has already attached.
  entry.attach.reject(
    entry.closeAsked
      ? new TargetClosedError(entry.targetId)
      : new Error(
          `agent browser target removed before attach: ${entry.targetId}`,
        ),
  );
  for (const listener of entry.destructionListeners) {
    try {
      listener();
    } catch (error) {
      log.warn(
        `destruction listener threw targetId=${entry.targetId} err=${String(error)}`,
      );
    }
  }
  entry.destructionListeners.clear();
}
