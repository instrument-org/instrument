import {
  PAGE_SIZE_ASK_CHANNEL,
  PAGE_SIZE_CHANNEL,
} from "@/shared/browser-guest-channels";
import { contextBridge, ipcRenderer } from "electron";

/** About what Chrome's tab strip and toolbar add to a page's height. */
const CHROME_TOOLBAR_HEIGHT = 85;

type Size = [width: number, height: number];

/**
 * Gives the page, and every frame in it, the window Chrome would: as wide as
 * the page, and a toolbar taller. A `<webview>` reports the app's whole
 * window as its page's, sidebar and splits included, and a page that reads a
 * window much wider or taller than itself as docked DevTools (the common
 * `outerWidth - innerWidth > 160` test) acts on it: Discord takes its sign-in
 * out of storage, and another tab finds the person signed out.
 *
 * The main frame reads its own size and tells main each time it changes;
 * main passes it on to the frames in the page, which no frame from another
 * site could read for itself, and answers a frame that asks before it has
 * heard. So every frame reports the one window, as frames in Chrome do,
 * except a blank frame a script makes, which Electron runs no preload in and
 * which reports the real window.
 */
export function sizeWindowAsPage() {
  const isMainFrame = window === window.top;
  let pageSize: Size | null = null;
  if (isMainFrame) {
    let told = "";
    const tell = () => {
      const size: Size = [window.innerWidth, window.innerHeight];
      if (size.join() !== told) {
        told = size.join();
        ipcRenderer.send(PAGE_SIZE_CHANNEL, ...size);
      }
    };
    tell();
    window.addEventListener("resize", tell);
  } else {
    ipcRenderer.on(
      PAGE_SIZE_CHANNEL,
      (_event, width: unknown, height: unknown) => {
        pageSize = sizeOf([width, height]);
      },
    );
  }
  const readPageSize = () => {
    if (!pageSize) {
      try {
        // oxlint-disable-next-line no-restricted-properties -- a page reads its window's size synchronously, and a frame that has not heard it yet asks once
        pageSize = sizeOf(ipcRenderer.sendSync(PAGE_SIZE_ASK_CHANNEL));
      } catch {
        return null;
      }
    }
    return pageSize;
  };
  try {
    contextBridge.executeInMainWorld({
      args: [CHROME_TOOLBAR_HEIGHT, isMainFrame ? null : readPageSize],
      func: sizeWindowAsPageInPage,
    });
  } catch {
    // A page with no main world to run in has no script to read the size.
  }
}

function sizeOf(value: unknown): Size | null {
  return Array.isArray(value) &&
    value.length === 2 &&
    value.every((each) => typeof each === "number" && each > 0)
    ? [value[0] as number, value[1] as number]
    : null;
}

/**
 * Runs in the page's world, so everything it uses is its own. The main frame
 * passes no `readPageSize` and reads its own size; a frame in it reads the
 * page's, and the window's own where that is not known.
 */
export function sizeWindowAsPageInPage(
  toolbarHeight: number,
  readPageSize: (() => unknown) | null,
) {
  const pageSize = (): [number, number] | null => {
    if (!readPageSize) {
      return [window.innerWidth, window.innerHeight];
    }
    const size = readPageSize();
    return Array.isArray(size) &&
      typeof size[0] === "number" &&
      typeof size[1] === "number"
      ? [size[0], size[1]]
      : null;
  };
  const outer = {
    outerHeight: 1,
    outerWidth: 0,
  } as const;
  for (const [name, index] of Object.entries(outer)) {
    const own = Object.getOwnPropertyDescriptor(window, name);
    const enumerable = own?.enumerable ?? true;
    // oxlint-disable-next-line typescript/unbound-method -- kept to call on the window with `Reflect.apply`, past the replacement
    const native = own?.get;
    Object.defineProperty(window, name, {
      configurable: true,
      enumerable,
      get: () => {
        const size = pageSize();
        if (size) {
          return size[index] + (index === 1 ? toolbarHeight : 0);
        }
        return native ? (Reflect.apply(native, window, []) as number) : 0;
      },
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
