import { useEffect, useState } from "react";

/**
 * Whether the window's pages take the pointer. A page runs in a process of
 * its own, which takes a pointer that crosses it, and the release with it,
 * so pages let it pass while a press may become a drag (`pressing`) and
 * while a tab or the split gutter is held (`tab-held`). Each is an attribute
 * on the root, `data-pressing` and `data-tab-held`, which the stylesheet
 * reads (`globals.css`) and only this module writes.
 *
 * A modal layer (a menu, a dialog) turns presses off for what is beneath it
 * through an inline `pointer-events: none` on the body or on the layers under
 * it. A page stands on the body, outside the tree of the slot it is drawn
 * over, so it follows both through its owner, which reads `slotTakesPointer`
 * whenever `subscribePagePointer` says either changed.
 */

type PointerHold = "pressing" | "tab-held";

const ROOT_ATTRIBUTES: Record<PointerHold, string> = {
  pressing: "data-pressing",
  "tab-held": "data-tab-held",
};

/** On the body while an overlay stands over the whole of `#root`. */
const ROOT_COVERED_ATTRIBUTE = "data-root-covered";
let rootCovers = 0;

const holds: Record<PointerHold, number> = { pressing: 0, "tab-held": 0 };
const listeners = new Set<() => void>();
let layers: MutationObserver | undefined;

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Lets the pointer pass through every page until the returned function is
 * called. Holds of one kind count, so the hold stays on until the last of
 * them lets go.
 */
export function holdPointerFromPages(hold: PointerHold): () => void {
  holds[hold] += 1;
  document.documentElement.toggleAttribute(ROOT_ATTRIBUTES[hold], true);
  notify();
  let isHeld = true;
  return () => {
    if (!isHeld) {
      return;
    }
    isHeld = false;
    holds[hold] -= 1;
    if (holds[hold] > 0) {
      return;
    }
    document.documentElement.removeAttribute(ROOT_ATTRIBUTES[hold]);
    notify();
  };
}

/** Whether a hold of this kind is on. */
export function isPointerHeld(hold: PointerHold): boolean {
  return holds[hold] > 0;
}

/**
 * Says an overlay stands over the whole of `#root` and takes every press meant
 * for it, until `uncoverRoot`. A modal dialog turns presses off on the body,
 * which `#root` and everything in it would inherit, so opening one restyled
 * the whole window. The stylesheet leaves them on under `#root` while it is
 * covered. Covers count, as dialogs open over dialogs.
 */
export function coverRoot() {
  rootCovers += 1;
  document.body.toggleAttribute(ROOT_COVERED_ATTRIBUTE, true);
}

export function uncoverRoot() {
  // Once the closing dialog has turned presses back on for the body too:
  // taken off before, `#root` would be restyled for the moment between.
  queueMicrotask(() => {
    rootCovers -= 1;
    if (rootCovers === 0) {
      document.body.removeAttribute(ROOT_COVERED_ATTRIBUTE);
      notify();
    }
  });
}

/**
 * Whether a press over a slot reaches the page drawn over it: never while a
 * tab or the gutter is held or an overlay covers it, and otherwise as the
 * slot's own `pointer-events` says. Radix turns presses off on every layer below the
 * top modal one, so a slot inside a modal dialog (Quick Look) still takes
 * them while one beneath it does not.
 */
export function slotTakesPointer(slot: Element): boolean {
  return (
    !isPointerHeld("tab-held") &&
    !(rootCovers > 0 && slot.closest("#root")) &&
    getComputedStyle(slot).pointerEvents !== "none"
  );
}

/** The `pointer-events` an inline style attribute's text sets, or "" for none. */
function pointerEventsIn(style: null | string): string {
  return (
    /(?:^|;)\s*pointer-events\s*:\s*([^;!]+)/.exec(style ?? "")?.[1]?.trim() ??
    ""
  );
}

/**
 * Calls `listener` whenever a hold goes on or off, or a modal layer turns
 * presses on or off for what is beneath it.
 */
export function subscribePagePointer(listener: () => void): () => void {
  listeners.add(listener);
  layers ??= new MutationObserver((records) => {
    if (
      records.some(
        ({ oldValue, target }) =>
          target instanceof HTMLElement &&
          pointerEventsIn(oldValue) !== target.style.pointerEvents,
      )
    ) {
      notify();
    }
  });
  if (listeners.size === 1) {
    layers.observe(document.documentElement, {
      attributeFilter: ["style"],
      attributeOldValue: true,
      subtree: true,
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      layers?.disconnect();
    }
  };
}

/**
 * A hold a component takes and lets go of in separate handlers (a drag's
 * start and end), let go as well when the component unmounts mid-hold,
 * where the end never comes.
 */
export function usePointerHold(hold: PointerHold): {
  hold: () => void;
  letGo: () => void;
} {
  const [held] = useState(() => {
    let letGo: (() => void) | undefined;
    return {
      hold: () => {
        letGo?.();
        letGo = holdPointerFromPages(hold);
      },
      letGo: () => {
        letGo?.();
        letGo = undefined;
      },
    };
  });
  useEffect(() => held.letGo, [held]);
  return held;
}
