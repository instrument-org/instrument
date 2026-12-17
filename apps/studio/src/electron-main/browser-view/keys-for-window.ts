import type { Protocol } from "devtools-protocol";
import type { Input, KeyboardInputEvent, WebContents } from "electron";

import { type BrowserTargetId } from "@instrument-org/workspace/electron";

import {
  ALT,
  CONTROL,
  electronKeyEvents,
  META,
  SHIFT,
} from "./keyboard-without-focus";

/**
 * The keys a person types into a page just after a chord pressed there gave
 * the keyboard to the window (⌘N, ⌘T, the Command menu). Main runs the chord
 * at once, but the page keeps the keyboard until the window has drawn what the
 * chord brought up and moved its own focus there, which a busy window takes
 * long to do, and only DOM focus in the window takes the keyboard from the
 * page: `webContents.focus()` on the window does not. Every key typed
 * meanwhile would land in the page, so its keys are held from the chord on.
 *
 * Once the page lets go of the keyboard or leaves the screen, or after
 * `HOLD_MS` either way, the held keys wait for the window's focus to be in a
 * field and then go there in order.
 *
 * A page off screen that still has the keyboard (the window can miss the page
 * taking it, so it never hands it back) passes each further key to the window
 * as it comes, after such a chord or on any key of the person's that reaches
 * it, until the page is shown again or the person presses in it.
 */

/** The window a page's held keys go to. */
type KeyTarget = {
  copy: () => void;
  cut: () => void;
  /** Whether the window's focus is in a field that takes typing. */
  hasFieldFocused: () => Promise<boolean>;
  isDestroyed: () => boolean;
  paste: () => void;
  redo: () => void;
  selectAll: () => void;
  sendInputEvent: (event: KeyboardInputEvent) => void;
  undo: () => void;
};

type Hold = {
  /** The page's contents went: nothing passes on after what was held. */
  gone: boolean;
  queue: Input[];
  /**
   * Holding keys for the chord to settle; waiting for the window's field;
   * passing keys on as they come, the page off screen with the keyboard.
   */
  stage: "holding" | "passing" | "settling";
  target: KeyTarget;
  timer: ReturnType<typeof setTimeout> | undefined;
};

/**
 * How long keys wait for the page to let go or leave the screen before they
 * go to the window anyway: a chord that brings something up beside the page
 * (a new side, the Command menu) leaves it on screen.
 */
const HOLD_MS = 3000;
/** How long held keys wait for the window's focus to reach a field. */
const SETTLE_MS = 2000;
/** How often the window is asked whether its focus is in a field. */
const SETTLE_POLL_MS = 50;

export function createKeysForWindow({
  holdMs = HOLD_MS,
  isMac = process.platform === "darwin",
  isShown,
  note,
  settleMs = SETTLE_MS,
}: {
  holdMs?: number;
  isMac?: boolean;
  /** Whether a slot shows the page. */
  isShown: (targetId: BrowserTargetId) => boolean;
  /** A line for the log as held keys go to the window. */
  note?: (line: string) => void;
  settleMs?: number;
}) {
  const holds = new Map<BrowserTargetId, Hold>();

  const send = (target: KeyTarget, input: Input) => {
    if (target.isDestroyed()) {
      return;
    }
    const edit = editCommand(input, isMac);
    if (edit) {
      if (input.type === "keyDown") {
        target[edit]();
      }
      return;
    }
    for (const event of windowKeyEvents(input)) {
      target.sendInputEvent(event);
    }
  };

  const drop = (targetId: BrowserTargetId, hold: Hold) => {
    clearTimeout(hold.timer);
    if (holds.get(targetId) === hold) {
      holds.delete(targetId);
    }
  };

  const fieldFocused = async (target: KeyTarget) => {
    const deadline = Date.now() + settleMs;
    while (Date.now() < deadline && !target.isDestroyed()) {
      if (await target.hasFieldFocused().catch(() => false)) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, SETTLE_POLL_MS));
    }
    return false;
  };

  /**
   * Once the window's focus is in a field, hands it what was held; then a
   * page still on screen gets its keys back, and one off screen passes them
   * on.
   */
  const settle = (targetId: BrowserTargetId, hold: Hold) => {
    if (hold.stage !== "holding") {
      return;
    }
    clearTimeout(hold.timer);
    hold.stage = "settling";
    const settleStart = Date.now();
    void fieldFocused(hold.target).then((focused) => {
      if (holds.get(targetId) !== hold || hold.stage !== "settling") {
        return;
      }
      const keys = hold.queue.splice(0);
      for (const input of keys) {
        send(hold.target, input);
      }
      const passing = !hold.gone && !isShown(targetId);
      note?.(
        `keys for window sent targetId=${targetId} keys=${keys.filter(({ type }) => type === "keyDown").length} fieldFocused=${String(focused)} waitedMs=${Date.now() - settleStart} passing=${String(passing)}`,
      );
      if (passing) {
        hold.stage = "passing";
      } else {
        drop(targetId, hold);
      }
    });
  };

  return {
    /** Holds the page's keys for the window from now on. */
    hold(targetId: BrowserTargetId, target: KeyTarget) {
      const hold: Hold = holds.get(targetId) ?? {
        gone: false,
        queue: [],
        stage: "holding",
        target,
        timer: undefined,
      };
      clearTimeout(hold.timer);
      hold.stage = "holding";
      hold.target = target;
      hold.timer = setTimeout(() => {
        settle(targetId, hold);
      }, holdMs);
      holds.set(targetId, hold);
    },

    /**
     * Takes a key the page was about to get, for the window. True when it was
     * taken, and the page must not have it.
     */
    take(targetId: BrowserTargetId, input: Input): boolean {
      const hold = holds.get(targetId);
      if (!hold || (input.type !== "keyDown" && input.type !== "keyUp")) {
        return false;
      }
      if (hold.stage === "passing") {
        send(hold.target, input);
      } else {
        hold.queue.push(input);
      }
      return true;
    },

    /** The page let go of the keyboard or left the screen. */
    letGo(targetId: BrowserTargetId) {
      const hold = holds.get(targetId);
      if (hold) {
        settle(targetId, hold);
      }
    },

    /**
     * The page is off screen with the keyboard: its keys go to the window,
     * held until the window's focus is in a field and then as they come. A
     * hold already under way passes them on once it settles. True when this
     * started passing them on.
     */
    passOn(targetId: BrowserTargetId, target: KeyTarget): boolean {
      if (holds.has(targetId)) {
        return false;
      }
      note?.(
        `keys for window passed on from a page off screen targetId=${targetId}`,
      );
      const hold: Hold = {
        gone: false,
        queue: [],
        stage: "holding",
        target,
        timer: undefined,
      };
      holds.set(targetId, hold);
      settle(targetId, hold);
      return true;
    },

    /**
     * The page is in front of the person again, or they pressed in it: further
     * keys are the page's.
     */
    returned(targetId: BrowserTargetId) {
      const hold = holds.get(targetId);
      if (hold) {
        drop(targetId, hold);
      }
    },

    /** The page's contents went: what was held still goes to the window. */
    gone(targetId: BrowserTargetId) {
      const hold = holds.get(targetId);
      if (!hold) {
        return;
      }
      hold.gone = true;
      if (hold.stage === "holding") {
        settle(targetId, hold);
      } else if (hold.stage === "passing") {
        drop(targetId, hold);
      }
    },
  };
}

/** The window's keys for a page, sent to the app window's web contents. */
export function windowKeyTarget(host: WebContents): KeyTarget {
  return {
    copy: () => {
      host.copy();
    },
    cut: () => {
      host.cut();
    },
    hasFieldFocused: async () =>
      (await host.executeJavaScript(FIELD_FOCUSED)) === true,
    isDestroyed: () => host.isDestroyed(),
    paste: () => {
      host.paste();
    },
    redo: () => {
      host.redo();
    },
    selectAll: () => {
      host.selectAll();
    },
    sendInputEvent: (event) => {
      host.sendInputEvent(event);
    },
    undo: () => {
      host.undo();
    },
  };
}

const FIELD_FOCUSED = `(() => {
  const el = document.activeElement;
  if (!el || el.tagName === "WEBVIEW") return false;
  if (el.isContentEditable) return true;
  return (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && !el.readOnly && !el.disabled;
})()`;

/**
 * The window's own command for an editing chord, which acts on the field the
 * window's focus is in: a sent ⌘V reaches no menu, so it would paste nothing.
 */
function editCommand(
  input: Input,
  isMac: boolean,
): "copy" | "cut" | "paste" | "redo" | "selectAll" | "undo" | undefined {
  const primary = isMac ? input.meta : input.control;
  const other = isMac ? input.control : input.meta;
  if (!primary || other || input.alt) {
    return undefined;
  }
  switch (input.key.toLowerCase()) {
    case "a": {
      return input.shift ? undefined : "selectAll";
    }
    case "c": {
      return input.shift ? undefined : "copy";
    }
    case "v": {
      return input.shift ? undefined : "paste";
    }
    case "x": {
      return input.shift ? undefined : "cut";
    }
    case "y": {
      return isMac || input.shift ? undefined : "redo";
    }
    case "z": {
      return input.shift ? "redo" : "undo";
    }
  }
  return undefined;
}

/**
 * A key that types itself: one character, or anything beyond ASCII (an emoji
 * or a composed character), where the names of keys that type nothing
 * ("Backspace", "Dead") are ASCII words.
 */
const TYPED_KEY = /^(?:.|.*[^\x20-\x7e].*)$/u;

/**
 * The input events that carry a held key to the window as typed: a key
 * focus-free typing has a translation for, or a character beyond it (é, an
 * emoji) as the `char` that types it. Anything else is dropped.
 */
export function windowKeyEvents(input: Input): KeyboardInputEvent[] {
  const chord = input.control || input.alt || input.meta;
  const typed = chord
    ? undefined
    : input.key === "Enter"
      ? "\r"
      : TYPED_KEY.test(input.key)
        ? input.key
        : undefined;
  const params: Protocol.Input.DispatchKeyEventRequest = {
    key: input.key,
    modifiers:
      (input.alt ? ALT : 0) |
      (input.control ? CONTROL : 0) |
      (input.meta ? META : 0) |
      (input.shift ? SHIFT : 0),
    ...(typed === undefined ? {} : { text: typed }),
    type: input.type === "keyUp" ? "keyUp" : "keyDown",
  };
  const events = electronKeyEvents(params);
  if (events) {
    return events;
  }
  if (typed !== undefined && input.type === "keyDown") {
    return [{ keyCode: typed, modifiers: [], type: "char" }];
  }
  return [];
}
