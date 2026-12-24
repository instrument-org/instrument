import { type TabView } from "@/shared/tabs";

/** How long a view is waited for: what the tab loads comes in behind its route. */
export const RESTORE_LIMIT_MS = 1200;
const RESTORE_EVERY_MS = 50;

/**
 * The longest a view is waited for where the person's own scroll, click or
 * key ends the wait: past a slow load, and short of holding a page at its
 * end that came back shorter than it was.
 */
export const RESTORE_LONGEST_MS = 15_000;

/** What a tab draws into, in the window that holds it. */
export function tabViewRoot(id: string) {
  return document.querySelector<HTMLElement>(`[data-app-tab-view="${id}"]`);
}

/** The way down to an element from the root, as the place it stands at each step. */
function pathTo(root: Element, element: Element) {
  const path: number[] = [];
  let at = element;
  while (at !== root) {
    const parent = at.parentElement;
    if (!parent) {
      return null;
    }
    path.unshift([...parent.children].indexOf(at));
    at = parent;
  }
  return path;
}

function elementAt(root: Element, path: readonly number[]) {
  let at: Element | undefined = root;
  for (const step of path) {
    at = at?.children[step];
  }
  return at;
}

/**
 * Where the keyboard and the scrolling stand in a tab, in terms another window
 * drawing the same tab can follow, since it starts with none of this one's
 * elements.
 */
export function captureTabView(root: HTMLElement | null): TabView | undefined {
  if (!root) {
    return undefined;
  }
  const scrolls = [...root.querySelectorAll("*")].flatMap((element) => {
    const { scrollLeft: left, scrollTop: top } = element;
    const path = left !== 0 || top !== 0 ? pathTo(root, element) : null;
    return path ? [{ left, path, top }] : [];
  });
  const { activeElement } = document;
  const focus =
    activeElement && root.contains(activeElement)
      ? pathTo(root, activeElement)
      : null;
  return focus || scrolls.length > 0 ? { focus, scrolls } : undefined;
}

/**
 * Where the scrolling stands in a tab, from the offsets its elements last
 * reported as they scrolled, so a tab on its way out is read without laying
 * the page out again. An element no longer in the tab is passed over.
 */
export function scrollsOf(
  root: Element,
  offsets: ReadonlyMap<Element, { left: number; top: number }>,
): TabView["scrolls"] {
  return [...offsets].flatMap(([element, { left, top }]) => {
    const path = left !== 0 || top !== 0 ? pathTo(root, element) : null;
    return path ? [{ left, path, top }] : [];
  });
}

/**
 * Puts a tab's keyboard and scrolling back as what they stand on comes in, and
 * says when that is done or no longer worth waiting for: `RESTORE_LIMIT_MS`
 * after the last change to what is drawn, once all it stood on is there, or
 * `longestMs` after it started. Gives back how to stop.
 */
export function restoreTabView(
  root: HTMLElement,
  view: TabView,
  onDone: () => void,
  { longestMs = RESTORE_LIMIT_MS }: { longestMs?: number } = {},
) {
  let scrolls = view.scrolls;
  let focus = view.focus;
  const started = performance.now();
  let changedAt = started;
  const step = () => {
    scrolls = scrolls.filter(({ left, path, top }) => {
      const element = elementAt(root, path);
      if (!element) {
        return true;
      }
      element.scrollTo({ behavior: "instant", left, top });
      return element.scrollTop !== top || element.scrollLeft !== left;
    });
    if (focus) {
      const element = elementAt(root, focus);
      if (element instanceof HTMLElement) {
        element.focus({ preventScroll: true });
        focus = null;
      }
    }
    return (
      (scrolls.length === 0 && focus === null) ||
      performance.now() - started > longestMs ||
      (performance.now() - changedAt > RESTORE_LIMIT_MS &&
        scrolls.every(({ path }) => elementAt(root, path)))
    );
  };
  if (step()) {
    onDone();
    return () => undefined;
  }
  const changes = new MutationObserver(() => {
    changedAt = performance.now();
  });
  changes.observe(root, { childList: true, subtree: true });
  const stop = () => {
    clearInterval(timer);
    changes.disconnect();
  };
  const timer = setInterval(() => {
    if (step()) {
      stop();
      onDone();
    }
  }, RESTORE_EVERY_MS);
  return stop;
}

/** Resolves once what was just rendered is on screen, or soon anyway in a window not drawing. */
export function afterNextPaint() {
  return new Promise<void>((resolve) => {
    const limit = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        clearTimeout(limit);
        resolve();
      });
    });
  });
}
