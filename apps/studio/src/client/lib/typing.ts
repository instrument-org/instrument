import { isModifierKey } from "@/shared/page-key";

const listeners = new Set<() => void>();

/**
 * Runs `listener` as the person types in the window or in one of its pages,
 * whose keys the window never sees: at each key, a modifier alone excepted,
 * and at text put in a field with no key, as macOS dictation does.
 */
export function onTyped(listener: () => void) {
  const onKeyDown = ({ key }: KeyboardEvent) => {
    if (!isModifierKey(key)) {
      listener();
    }
  };
  listeners.add(listener);
  window.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("beforeinput", listener, { capture: true });
  return () => {
    listeners.delete(listener);
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("beforeinput", listener, { capture: true });
  };
}

/** The person typed in one of the window's pages, as main reports it. */
export function pageTyped() {
  for (const listener of listeners) {
    listener();
  }
}
