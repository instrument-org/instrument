/** Where the scrolling stands in a tab: each path is the place an element stands at each step down from what the tab draws into. */
export type TabScrolls = { left: number; path: number[]; top: number }[];

/** How long a view is waited for: what the tab loads comes in behind its route. */
export const RESTORE_LIMIT_MS = 1200;
const RESTORE_EVERY_MS = 50;

/**
 * The longest a view is waited for where the person's own scroll, click or
 * key ends the wait: past a slow load, and short of holding a page at its
 * end that came back shorter than it was.
 */
const RESTORE_LONGEST_MS = 15_000;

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
 * Where the scrolling stands in a tab, from the offsets its elements last
 * reported as they scrolled, so a tab on its way out is read without laying
 * the page out again. An element no longer in the tab is passed over.
 */
export function scrollsOf(
  root: Element,
  offsets: ReadonlyMap<Element, { left: number; top: number }>,
): TabScrolls {
  return [...offsets].flatMap(([element, { left, top }]) => {
    const path = left !== 0 || top !== 0 ? pathTo(root, element) : null;
    return path ? [{ left, path, top }] : [];
  });
}

/**
 * Puts a tab's scrolling back as what it stands on comes in, and says when that
 * is done or no longer worth waiting for: `RESTORE_LIMIT_MS` after the last
 * change to what is drawn, once all it stood on is there, or
 * `RESTORE_LONGEST_MS` after it started. Gives back how to stop.
 */
export function restoreTabScrolls(
  root: HTMLElement,
  kept: TabScrolls,
  onDone: () => void,
) {
  let scrolls = kept;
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
    return (
      scrolls.length === 0 ||
      performance.now() - started > RESTORE_LONGEST_MS ||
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
