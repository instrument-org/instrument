import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  goBackToFullScreen,
  isReturningToFullScreen,
  returnToFullScreen,
} from "./full-screen-return";

/** `lands` is whether the system grants a request, as macOS does not while the screen is locked. */
function fakeWindow() {
  const events = new EventEmitter();
  const state = { asked: 0, focused: false, lands: true };
  const window = {
    isDestroyed: () => false,
    isFocused: () => state.focused,
    off: (event: string, listener: () => void) => events.off(event, listener),
    on: (event: string, listener: () => void) => events.on(event, listener),
    once: (event: string, listener: () => void) => events.once(event, listener),
    setFullScreen: () => {
      state.asked += 1;
      if (state.lands) {
        events.emit("enter-full-screen");
      }
    },
  };
  const focus = () => {
    state.focused = true;
    events.emit("focus");
    vi.advanceTimersByTime(1000);
  };
  return { events, focus, state, window };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a window going back to full screen", () => {
  it("waits for the person to get to it, then goes once", () => {
    const { focus, state, window } = fakeWindow();
    returnToFullScreen(window);
    goBackToFullScreen(window);
    vi.advanceTimersByTime(1000);
    expect(state.asked).toBe(0);
    expect(isReturningToFullScreen(window)).toBe(true);

    focus();
    expect(state.asked).toBe(1);
    expect(isReturningToFullScreen(window)).toBe(false);

    // Left again by the person, it stays out.
    focus();
    goBackToFullScreen(window);
    vi.advanceTimersByTime(1000);
    expect(state.asked).toBe(1);
  });

  it("stays where it is while what the person came to open arrives", () => {
    const { events, state, window } = fakeWindow();
    returnToFullScreen(window);
    state.focused = true;
    events.emit("focus");
    expect(state.asked).toBe(0);
    // What they opened is in another window, which has the focus.
    state.focused = false;
    vi.advanceTimersByTime(1000);
    expect(state.asked).toBe(0);
    expect(isReturningToFullScreen(window)).toBe(true);
  });

  it("asks again at the next focus when the system turned it down", () => {
    const { focus, state, window } = fakeWindow();
    state.lands = false;
    returnToFullScreen(window);
    focus();
    expect(isReturningToFullScreen(window)).toBe(true);

    state.lands = true;
    focus();
    expect(state.asked).toBe(2);
    expect(isReturningToFullScreen(window)).toBe(false);
  });

  it("holds while other windows are coming up, then goes with the focus it has", () => {
    const { focus, state, window } = fakeWindow();
    let held = true;
    returnToFullScreen(window, { isHeld: () => held });
    focus();
    expect(state.asked).toBe(0);

    held = false;
    goBackToFullScreen(window);
    vi.advanceTimersByTime(1000);
    expect(state.asked).toBe(1);
  });
});
