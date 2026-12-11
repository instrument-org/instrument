import { contextBridge } from "electron";

/**
 * Sites that take a window a good deal wider or taller than their page for
 * docked DevTools (`outerWidth - innerWidth > 160`), and act on it. A tab's
 * page is beside the sidebar or a split, so to them DevTools is always open:
 * Discord takes its sign-in out of storage while it thinks so, and a second
 * tab, or a launch after a crash, finds the person signed out.
 */
const SITES_READING_DEVTOOLS = ["discord.com"];

/** About what Chrome's tab strip and toolbar add to a page's height. */
const CHROME_TOOLBAR_HEIGHT = 85;

/** Whether `hostname` is one of the sites or below one. */
export function readsDevToolsFromWindowSize(hostname: string) {
  return SITES_READING_DEVTOOLS.some(
    (site) => hostname === site || hostname.endsWith(`.${site}`),
  );
}

/**
 * Gives the page, on a site that reads DevTools from the window's size, the
 * window Chrome would: as wide as the page, and a toolbar taller.
 */
export function sizeWindowAsPage() {
  if (
    window !== window.top ||
    !readsDevToolsFromWindowSize(location.hostname)
  ) {
    return;
  }
  try {
    contextBridge.executeInMainWorld({
      args: [CHROME_TOOLBAR_HEIGHT],
      func: sizeWindowAsPageInPage,
    });
  } catch {
    // A page with no main world to run in has no script to read the size.
  }
}

/** Runs in the page's world, so everything it uses is its own. */
export function sizeWindowAsPageInPage(toolbarHeight: number) {
  const outer = {
    outerHeight: () => window.innerHeight + toolbarHeight,
    outerWidth: () => window.innerWidth,
  };
  for (const [name, get] of Object.entries(outer)) {
    const enumerable =
      Object.getOwnPropertyDescriptor(window, name)?.enumerable ?? true;
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable,
      get,
      // As Chromium's own does: a page's assignment takes the property's place.
      set: (value: unknown) => {
        Object.defineProperty(window, name, {
          configurable: true,
          enumerable,
          value,
          writable: true,
        });
      },
    });
  }
}
