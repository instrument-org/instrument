import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { isTypingInto } from "@/client/lib/is-typing-into";
import { currentOs } from "@/client/lib/utils";
import { type PageKey } from "@/shared/page-key";
import { atom, useSetAtom } from "jotai";
import { useEffect } from "react";

/**
 * Which numbers a held modifier puts up: the tab group's tabs while the tab
 * chord's modifier is held alone (⌘ on a Mac, Ctrl elsewhere), the sidebar's
 * groups while the group chord's is (⌃ on a Mac, Alt elsewhere, where Ctrl is
 * the tab key).
 */
export type HeldHint = "groups" | "tabs";

export const heldHintAtom = atom<HeldHint | undefined>(undefined);

/**
 * Whether the held group modifier slides a closed sidebar out over the
 * content to show its numbers: only for a hold begun with nothing taking
 * typing, since people hold Control to edit text.
 */
export const sidebarPeekAtom = atom(false);

/**
 * The sidebar's rows of groups in the order it shows them, for the group
 * chords to pick by place; undefined while no sidebar shows them.
 */
export const sidebarRowOrderAtom = atom<readonly string[] | undefined>(
  undefined,
);

/**
 * Each of the sidebar's wells as its groups, in its order, a folded well's
 * hidden ones included; undefined while no sidebar shows them.
 */
export const sidebarWellGroupsAtom = atom<
  readonly (readonly string[])[] | undefined
>(undefined);

/** How long a modifier is held alone before its numbers show, so a quick chord never flashes them. */
const HOLD_DELAY_MS = 500;

/** The hint a lone modifier key stands for on this system, if any. */
function hintOfKey(key: string, isMac: boolean): HeldHint | undefined {
  if (key === (isMac ? "Meta" : "Control")) {
    return "tabs";
  }
  if (key === (isMac ? "Control" : "Alt")) {
    return "groups";
  }
  return undefined;
}

type HoldKey = Pick<
  KeyboardEvent,
  "altKey" | "ctrlKey" | "key" | "metaKey" | "repeat" | "shiftKey"
>;

/** Whether the event's modifiers are its own key alone, with nothing joining it. */
function isAlone(event: HoldKey): boolean {
  const held = [
    event.altKey || event.key === "Alt",
    event.ctrlKey || event.key === "Control",
    event.metaKey || event.key === "Meta",
    event.shiftKey || event.key === "Shift",
  ].filter(Boolean).length;
  return held === 1;
}

/** Whether the key is a group chord's number with the group modifier alone held: ⌃1 on a Mac, Alt+1 elsewhere. */
function isGroupChord(event: HoldKey, isMac: boolean): boolean {
  const modifiers = [
    event.altKey,
    event.ctrlKey,
    event.metaKey,
    event.shiftKey,
  ].filter(Boolean).length;
  return (
    /^[1-9]$/.test(event.key) &&
    modifiers === 1 &&
    (isMac ? event.ctrlKey : event.altKey)
  );
}

/**
 * The hold's timing, apart from the DOM: a lone modifier pressed starts the
 * delay, and its hint shows once the delay runs out. Any other key, a second
 * modifier, any key let go, a pointer press, or the window's blur cancels the
 * delay and takes the hint down. A group chord pressed and let go while the
 * group numbers show keeps them up, so the next one can follow until the
 * modifier is let go, and so does a press in the peeked sidebar with the
 * modifier still down, which picks a group the same way.
 *
 * `onChange` also says whether the hint peeks the closed sidebar out
 * (`sidebarPeekAtom`): a "groups" hold whose key went somewhere that takes
 * no typing. A key whose landing is unknown, as one a browser page had,
 * counts as typing.
 *
 * Alt held with the pointer on an item an Alt-click opens outside the app
 * (`isOnOutsideItem`) starts no hold: there it shows only that item's line
 * (`OutsideHintTooltip`).
 */
export function createModifierHold({
  delayMs = HOLD_DELAY_MS,
  isMac,
  onChange,
  // Called through, never as `timers.set`: the browser's own refuses a
  // `this` other than the window.
  timers = {
    clear: (handle) => {
      clearTimeout(handle);
    },
    set: (run, ms) => setTimeout(run, ms),
  },
}: {
  delayMs?: number;
  isMac: boolean;
  onChange: (hint: HeldHint | undefined, peeks: boolean) => void;
  timers?: {
    clear: (handle: ReturnType<typeof setTimeout>) => void;
    set: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  };
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let held: { hint: HeldHint; key: string; peeks: boolean } | undefined;
  let shown: HeldHint | undefined;
  const reset = () => {
    if (timer !== undefined) {
      timers.clear(timer);
      timer = undefined;
    }
    held = undefined;
    if (shown !== undefined) {
      shown = undefined;
      onChange(undefined, false);
    }
  };
  return {
    blur: reset,
    /** A group chord the main process answered, whose key the window never saw. */
    groupChord: () => {
      if (shown !== "groups") {
        reset();
      }
    },
    keydown: (
      event: HoldKey,
      {
        isOnOutsideItem = false,
        isTyping = true,
      }: { isOnOutsideItem?: boolean; isTyping?: boolean } = {},
    ) => {
      // The modifier's own repeat while it is still held alone.
      if (event.repeat && held?.key === event.key) {
        return;
      }
      if (shown === "groups" && isGroupChord(event, isMac)) {
        return;
      }
      reset();
      const hint = hintOfKey(event.key, isMac);
      if (
        hint === undefined ||
        !isAlone(event) ||
        (event.key === "Alt" && isOnOutsideItem)
      ) {
        return;
      }
      held = { hint, key: event.key, peeks: hint === "groups" && !isTyping };
      timer = timers.set(() => {
        timer = undefined;
        if (held) {
          shown = held.hint;
          onChange(shown, held.peeks);
        }
      }, delayMs);
    },
    keyup: (event?: Pick<KeyboardEvent, "key">) => {
      if (event && shown === "groups" && /^[1-9]$/.test(event.key)) {
        return;
      }
      reset();
    },
    pointerdown: ({ isInPeek = false }: { isInPeek?: boolean } = {}) => {
      if (isInPeek && shown === "groups") {
        return;
      }
      reset();
    },
  };
}

/**
 * The tab chords' numbers by tab: each of the first nine by place, with 9
 * only on a ninth tab that is also the last, since 9 picks the last tab
 * wherever it is (`tabAtChord`).
 */
export function tabChordNumbers(ids: readonly string[]): Map<string, number> {
  const numbers = new Map<string, number>();
  ids.slice(0, 9).forEach((id, index) => {
    if (index < 8 || ids.length === 9) {
      numbers.set(id, index + 1);
    }
  });
  return numbers;
}

/** The tab a tab chord's number picks: 1 to 8 by place, 9 the last. */
export function tabAtChord<T>(
  tabs: readonly T[],
  index: number,
): T | undefined {
  return index === 9 ? tabs.at(-1) : tabs[index - 1];
}

/** The group chords' numbers by group, the first nine rows by place. */
export function groupChordNumbers(
  groups: readonly string[],
): Map<string, number> {
  return new Map(groups.slice(0, 9).map((group, index) => [group, index + 1]));
}

/** A tab chord's keys as this system writes them: ⌘1, Ctrl+1. */
export function tabChordLabel(number: number): string {
  return formatAcceleratorText(`CmdOrCtrl+${number}`);
}

/** A group chord's keys as this system writes them: ⌃1, Alt+1. */
export function groupChordLabel(number: number): string {
  return formatAcceleratorText({
    darwin: `Control+${number}`,
    default: `Alt+${number}`,
  });
}

/** The window's hold, while one is listening, for keys only the main process saw. */
let windowHold: ReturnType<typeof createModifierHold> | undefined;

/**
 * Cancels the hold for a chord the main process answered before the window
 * saw its key (Cmd+T, Cmd+1), which counts as another key pressed.
 */
export function interruptHeldHints() {
  windowHold?.blur();
}

/** Tells the hold of a group chord the main process answered, which keeps the group numbers up (`createModifierHold`). */
export function holdGroupChord() {
  windowHold?.groupChord();
}

/** Hands the window's hold a key a browser page had the keyboard for (`PageKey`). */
export function holdPageKey(key: PageKey) {
  if (key.type === "blur") {
    windowHold?.blur();
  } else if (key.type === "keyDown") {
    windowHold?.keydown(key);
  } else {
    windowHold?.keyup(key);
  }
}

/** Puts the held modifier's numbers up and down as the window's keys go (`heldHintAtom`). */
export function useHeldChordHints() {
  const setHint = useSetAtom(heldHintAtom);
  const setPeek = useSetAtom(sidebarPeekAtom);
  useEffect(() => {
    const isMac = currentOs() === "mac";
    const hold = createModifierHold({
      isMac,
      onChange: (hint, peeks) => {
        setHint(hint);
        setPeek(peeks);
      },
    });
    windowHold = hold;
    const onKeyDown = (event: KeyboardEvent) => {
      hold.keydown(event, {
        isOnOutsideItem:
          event.key === "Alt" &&
          document.querySelector("[data-opens-outside]:hover") !== null,
        isTyping: isTypingInto(event.target),
      });
    };
    const onBlur = () => {
      hold.blur();
    };
    // A ⌃-click is a right click on a Mac, and a ⌘-click another key
    // joining, so a press of the pointer ends the hold, except a press in
    // the peeked sidebar with the group modifier still down.
    const isInPeek = (event: MouseEvent) =>
      (isMac ? event.ctrlKey : event.altKey) &&
      event.target instanceof Element &&
      event.target.closest("[data-peek]") !== null;
    const onPointerDown = (event: PointerEvent) => {
      hold.pointerdown({ isInPeek: isInPeek(event) });
    };
    // There a ⌃-click is a click, so a row can be picked with ⌃ still held.
    // A right click (button 2) still opens the menu.
    const onContextMenu = (event: MouseEvent) => {
      if (!isMac || event.button !== 0 || !isInPeek(event)) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.target?.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
          screenX: event.screenX,
          screenY: event.screenY,
          view: window,
        }),
      );
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", hold.keyup, { capture: true });
    window.addEventListener("blur", onBlur);
    window.addEventListener("pointerdown", onPointerDown, { capture: true });
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", hold.keyup, { capture: true });
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("pointerdown", onPointerDown, {
        capture: true,
      });
      window.removeEventListener("contextmenu", onContextMenu, {
        capture: true,
      });
      hold.blur();
      if (windowHold === hold) {
        windowHold = undefined;
      }
    };
  }, [setHint, setPeek]);
}
