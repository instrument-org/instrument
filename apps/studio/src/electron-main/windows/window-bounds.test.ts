import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const appEvents = await vi.hoisted(async () => {
  const events = await import("node:events");
  return new events.EventEmitter();
});
vi.mock("electron", () => ({ app: appEvents }));

const setWindowState = vi.hoisted(() => vi.fn());
vi.mock("@/electron-main/stores/workspace/window-state", () => ({
  isWindowBoundsVisible: () => true,
  rememberWorkAreaFromMaximized: () => {},
  setWindowState,
  shrinkBelowAutoMaximize: (bounds: unknown) => bounds,
}));

const { returnToFullScreen } = await import("./full-screen-return");
const { noteMadeAt, trackWindowBounds } = await import("./window-bounds");

// Setup opens the app window at a size of its own. That size must never
// become the one the window comes back to, whichever way the window goes
// while setup is up: a resize or move, a close, or a quit.

const SCREEN = { height: 1200, width: 1920, x: 0, y: 0 };

function fakeWindow() {
  const events = new EventEmitter();
  let bounds = { height: 720, width: 1080, x: 100, y: 80 };
  const is = { fullScreen: false, maximized: false };
  return {
    events,
    is,
    resize(next: typeof bounds) {
      bounds = next;
    },
    window: {
      getBounds: () => (is.fullScreen ? SCREEN : bounds),
      isDestroyed: () => false,
      isFocused: () => false,
      isFullScreen: () => is.fullScreen,
      // Full screen reports a maximized window as not.
      isMaximized: () => is.maximized && !is.fullScreen,
      isMinimized: () => false,
      off: (event: string, listener: () => void) => events.off(event, listener),
      on: (event: string, listener: () => void) => events.on(event, listener),
      once: (event: string, listener: () => void) =>
        events.once(event, listener),
      setFullScreen: () => {},
    },
  };
}

beforeEach(() => {
  setWindowState.mockClear();
  appEvents.removeAllListeners();
});

describe("trackWindowBounds", () => {
  it.each([
    [
      "the window closes",
      (f: ReturnType<typeof fakeWindow>) => f.events.emit("close"),
    ],
    [
      "the window is gone",
      (f: ReturnType<typeof fakeWindow>) => f.events.emit("closed"),
    ],
    ["the app quits", () => appEvents.emit("before-quit")],
  ])("saves nothing while held when %s", (_, end) => {
    const fake = fakeWindow();
    const tracked = trackWindowBounds(fake.window, "app", {
      isHeld: () => true,
    });
    tracked.saveNow();
    end(fake);
    expect(setWindowState).not.toHaveBeenCalled();
  });

  it("saves nothing settled while held, even once held no more", () => {
    vi.useFakeTimers();
    let held = true;
    const fake = fakeWindow();
    const tracked = trackWindowBounds(fake.window, "app", {
      isHeld: () => held,
    });
    tracked.saveSoon();
    vi.advanceTimersByTime(1000);
    expect(setWindowState).not.toHaveBeenCalled();

    held = false;
    fake.resize({ height: 840, width: 1240, x: 20, y: 20 });
    fake.events.emit("close");
    expect(setWindowState).toHaveBeenCalledWith("app", {
      bounds: { height: 840, width: 1240, x: 20, y: 20 },
      isFullScreen: false,
      isMaximized: false,
    });
    vi.useRealTimers();
  });

  it("saves on close and quit when nothing holds it", () => {
    const fake = fakeWindow();
    trackWindowBounds(fake.window, "app");
    fake.events.emit("close");
    appEvents.emit("before-quit");
    expect(setWindowState).toHaveBeenCalledTimes(2);
  });

  // In the order each system says it: Windows the window's own event first,
  // macOS the page's.
  const goFullScreen = (
    { events, is }: ReturnType<typeof fakeWindow>,
    by: "page" | "person",
    first: "page" | "window" = "window",
  ) => {
    if (by === "page" && first === "page") {
      events.emit("enter-html-full-screen");
    }
    is.fullScreen = true;
    events.emit("enter-full-screen");
    if (by === "page" && first === "window") {
      events.emit("enter-html-full-screen");
    }
    return new Promise((resolve) => setImmediate(resolve));
  };
  const saved = () => setWindowState.mock.lastCall?.[1] as unknown;
  const ORDINARY = { height: 720, width: 1080, x: 100, y: 80 };

  it("keeps full screen with the size and maximized state under it", async () => {
    const fake = fakeWindow();
    const tracked = trackWindowBounds(fake.window, "app");
    fake.is.maximized = true;
    tracked.saveNow();
    await goFullScreen(fake, "person");
    appEvents.emit("before-quit");
    expect(saved()).toEqual({
      bounds: ORDINARY,
      isFullScreen: true,
      isMaximized: true,
    });
  });

  it("does not keep full screen the person was leaving as they quit", async () => {
    const fake = fakeWindow();
    trackWindowBounds(fake.window, "app");
    await goFullScreen(fake, "person");
    // The animation is still running, so `leave-full-screen` is yet to come.
    fake.is.fullScreen = false;
    appEvents.emit("before-quit");
    expect(saved()).toMatchObject({ isFullScreen: false });
  });

  it.each(["page", "window"] as const)(
    "does not keep a page's own full screen, the %s's event first",
    async (first) => {
      const fake = fakeWindow();
      trackWindowBounds(fake.window, "app");
      await goFullScreen(fake, "page", first);
      appEvents.emit("before-quit");
      expect(saved()).toMatchObject({ isFullScreen: false });
    },
  );

  it("keeps the person's full screen while a page is full screen in it", async () => {
    const fake = fakeWindow();
    trackWindowBounds(fake.window, "app");
    await goFullScreen(fake, "person");
    fake.events.emit("enter-html-full-screen");
    appEvents.emit("before-quit");
    expect(saved()).toMatchObject({ isFullScreen: true });
  });

  it("keeps full screen for a window quit before it went back to it", () => {
    const fake = fakeWindow();
    returnToFullScreen(fake.window);
    trackWindowBounds(fake.window, "app");
    appEvents.emit("before-quit");
    expect(saved()).toMatchObject({ isFullScreen: true });
  });

  it("keeps the size under a window already maximized when tracking begins", () => {
    const fake = fakeWindow();
    fake.is.maximized = true;
    fake.resize(SCREEN);
    trackWindowBounds(fake.window, "app", {
      opened: { bounds: ORDINARY, isMaximized: true },
    });
    appEvents.emit("before-quit");
    expect(saved()).toMatchObject({ bounds: ORDINARY, isMaximized: true });
  });

  // As Windows does at 150%: made 1240 by 840, the window says 1243 by 843.
  it("keeps the size it was made with until the person changes it", () => {
    const made = { height: 840, width: 1240, x: 100, y: 80 };
    const fake = fakeWindow();
    fake.resize({ height: 843, width: 1243, x: 100, y: 80 });
    noteMadeAt(fake.window, made);
    const tracked = trackWindowBounds(fake.window, "app");
    tracked.saveNow();
    expect(saved()).toMatchObject({ bounds: made });

    fake.resize({ height: 843, width: 1243, x: 300, y: 80 });
    tracked.saveNow();
    expect(saved()).toMatchObject({ bounds: { ...made, x: 300 } });

    fake.resize({ height: 843, width: 1000, x: 300, y: 80 });
    tracked.saveNow();
    expect(saved()).toMatchObject({
      bounds: { height: 843, width: 1000, x: 300, y: 80 },
    });
  });
});
