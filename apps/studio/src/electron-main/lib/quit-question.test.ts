import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  QUESTION_WINDOW_MS,
  type QuestionWindow,
  windowForQuitQuestion,
} from "./quit-question";

/** A window that comes on screen when the test says so. */
function fakeWindow(visible: boolean) {
  const listeners = new Map<string, Set<() => void>>();
  const window: QuestionWindow & {
    closed: boolean;
    emit: (event: "closed" | "show") => void;
    listening: () => number;
    visible: boolean;
  } = {
    closed: false,
    emit(event: "closed" | "show") {
      if (event === "show") {
        window.visible = true;
      } else {
        window.closed = true;
      }
      for (const listener of listeners.get(event) ?? []) {
        listener();
      }
      listeners.delete(event);
    },
    isDestroyed: () => window.closed,
    isVisible: () => window.visible,
    listening: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    once: (event: string, listener: () => void) => {
      listeners.set(event, (listeners.get(event) ?? new Set()).add(listener));
    },
    removeListener: (event: string, listener: () => void) => {
      listeners.get(event)?.delete(listener);
    },
    visible,
  };
  return window;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("windowForQuitQuestion on macOS", () => {
  it("asks on the window up, bringing none up", async () => {
    const up = fakeWindow(true);
    const bringUpWindow = vi.fn(() => fakeWindow(false));

    await expect(
      windowForQuitQuestion({
        bringUpWindow,
        platform: "darwin",
        visibleWindow: () => up,
      }),
    ).resolves.toBe(up);
    expect(bringUpWindow).not.toHaveBeenCalled();
  });

  // With no window under it the question is an app-wide alert, whose modal
  // loop holds main's thread until it is answered.
  it("with no window up, brings one up and asks on it once it is on screen", async () => {
    const brought = fakeWindow(false);
    const asked = windowForQuitQuestion({
      bringUpWindow: () => brought,
      platform: "darwin",
      visibleWindow: () => null,
    });
    let settled = false;
    void asked.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(QUESTION_WINDOW_MS / 2);
    expect(settled).toBe(false);

    brought.emit("show");
    await expect(asked).resolves.toBe(brought);
    expect(brought.listening()).toBe(0);
  });

  it("asks with no window when the one brought up never comes on screen", async () => {
    const brought = fakeWindow(false);
    const asked = windowForQuitQuestion({
      bringUpWindow: () => brought,
      platform: "darwin",
      visibleWindow: () => null,
    });
    await vi.advanceTimersByTimeAsync(QUESTION_WINDOW_MS);

    await expect(asked).resolves.toBeNull();
    expect(brought.listening()).toBe(0);
  });

  it("asks with no window when the one brought up closes first", async () => {
    const brought = fakeWindow(false);
    const asked = windowForQuitQuestion({
      bringUpWindow: () => brought,
      platform: "darwin",
      visibleWindow: () => null,
    });
    brought.emit("closed");

    await expect(asked).resolves.toBeNull();
  });
});

describe("windowForQuitQuestion elsewhere", () => {
  // Windows asks on a thread of its own and GTK alongside main's loop, so
  // the question needs no window.
  it("asks with no window up as it is, bringing none up", async () => {
    const bringUpWindow = vi.fn(() => fakeWindow(false));

    await expect(
      windowForQuitQuestion({
        bringUpWindow,
        platform: "win32",
        visibleWindow: () => null,
      }),
    ).resolves.toBeNull();
    expect(bringUpWindow).not.toHaveBeenCalled();
  });
});
