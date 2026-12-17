import type { Input, KeyboardInputEvent } from "electron";

import { browserTargetOf, StoreId } from "@instrument-org/workspace/electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createKeysForWindow, windowKeyEvents } from "./keys-for-window";

const TARGET_ID = browserTargetOf(StoreId.newTabId());

function key(
  name: string,
  type: "keyDown" | "keyUp" = "keyDown",
  mods: Partial<Pick<Input, "alt" | "control" | "meta" | "shift">> = {},
): Input {
  return {
    alt: false,
    code: "",
    control: false,
    isAutoRepeat: false,
    isComposing: false,
    key: name,
    location: 0,
    meta: false,
    modifiers: [],
    shift: false,
    type,
    ...mods,
  } as Input;
}

/** A window whose focus reaches a field once `focusField()` is called. */
function fakeWindow() {
  let field = false;
  const sent: KeyboardInputEvent[] = [];
  const commands: string[] = [];
  const command = (name: string) => () => {
    commands.push(name);
  };
  return {
    commands,
    focusField: () => {
      field = true;
    },
    target: {
      copy: command("copy"),
      cut: command("cut"),
      hasFieldFocused: async () => field,
      isDestroyed: () => false,
      paste: command("paste"),
      redo: command("redo"),
      selectAll: command("selectAll"),
      sendInputEvent: (event: KeyboardInputEvent) => {
        sent.push(event);
      },
      undo: command("undo"),
    },
    /** The characters the window was sent, in order. */
    typed: () =>
      sent
        .filter(({ type }) => type === "char")
        .map(({ keyCode }) => keyCode)
        .join(""),
  };
}

function setup({ shown = false } = {}) {
  const state = { shown };
  const keys = createKeysForWindow({
    holdMs: 3000,
    isMac: true,
    isShown: () => state.shown,
    settleMs: 2000,
  });
  const window = fakeWindow();
  return { keys, state, window };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createKeysForWindow", () => {
  it("leaves a page's keys alone until a chord holds them", () => {
    const { keys } = setup();
    expect(keys.take(TARGET_ID, key("a"))).toBe(false);
  });

  it("hands held keys to the window's field once the page is parked", async () => {
    const { keys, window } = setup({ shown: true });
    keys.hold(TARGET_ID, window.target);
    for (const name of ["h", "i"]) {
      expect(keys.take(TARGET_ID, key(name))).toBe(true);
      keys.take(TARGET_ID, key(name, "keyUp"));
    }
    keys.letGo(TARGET_ID);
    // The window has not put its focus in the new box yet.
    await vi.advanceTimersByTimeAsync(200);
    expect(window.typed()).toBe("");
    window.focusField();
    await vi.advanceTimersByTimeAsync(100);
    expect(window.typed()).toBe("hi");
  });

  it("passes later keys on for a parked page that keeps the keyboard", async () => {
    const { keys, state, window } = setup({ shown: true });
    keys.hold(TARGET_ID, window.target);
    keys.take(TARGET_ID, key("a"));
    state.shown = false;
    keys.letGo(TARGET_ID);
    window.focusField();
    await vi.advanceTimersByTimeAsync(100);
    expect(keys.take(TARGET_ID, key("b"))).toBe(true);
    expect(window.typed()).toBe("ab");
    keys.returned(TARGET_ID);
    expect(keys.take(TARGET_ID, key("c"))).toBe(false);
  });

  it("gives a page still on screen its keys back once the window has them", async () => {
    const { keys, window } = setup({ shown: true });
    keys.hold(TARGET_ID, window.target);
    keys.take(TARGET_ID, key("a"));
    window.focusField();
    // Neither let go nor parked: the hold runs out.
    await vi.advanceTimersByTimeAsync(3100);
    expect(window.typed()).toBe("a");
    expect(keys.take(TARGET_ID, key("b"))).toBe(false);
  });

  it("sends what was held after the settle wait when no field takes focus", async () => {
    const { keys, window } = setup({ shown: true });
    keys.hold(TARGET_ID, window.target);
    keys.take(TARGET_ID, key("a"));
    keys.letGo(TARGET_ID);
    await vi.advanceTimersByTimeAsync(1900);
    expect(window.typed()).toBe("");
    await vi.advanceTimersByTimeAsync(200);
    expect(window.typed()).toBe("a");
  });

  it("drops what was held when the person presses in the page", async () => {
    const { keys, window } = setup({ shown: true });
    keys.hold(TARGET_ID, window.target);
    keys.take(TARGET_ID, key("a"));
    keys.returned(TARGET_ID);
    keys.letGo(TARGET_ID);
    window.focusField();
    await vi.advanceTimersByTimeAsync(3100);
    expect(window.typed()).toBe("");
  });

  it("sends what was held when the page's contents go, and nothing after", async () => {
    const { keys, window } = setup({ shown: false });
    keys.hold(TARGET_ID, window.target);
    keys.take(TARGET_ID, key("a"));
    keys.gone(TARGET_ID);
    window.focusField();
    await vi.advanceTimersByTimeAsync(100);
    expect(window.typed()).toBe("a");
    expect(keys.take(TARGET_ID, key("b"))).toBe(false);
  });

  it("passes keys from a page off screen to the window's field until it returns", async () => {
    const { keys, window } = setup({ shown: false });
    expect(keys.passOn(TARGET_ID, window.target)).toBe(true);
    expect(keys.take(TARGET_ID, key("a"))).toBe(true);
    // The window has yet to take the keyboard back from the page.
    expect(window.typed()).toBe("");
    window.focusField();
    await vi.advanceTimersByTimeAsync(100);
    keys.take(TARGET_ID, key("b"));
    expect(window.typed()).toBe("ab");
    keys.returned(TARGET_ID);
    expect(keys.take(TARGET_ID, key("c"))).toBe(false);
  });

  it("leaves a chord's hold to settle before passing keys on", async () => {
    const { keys, window } = setup({ shown: false });
    keys.hold(TARGET_ID, window.target);
    expect(keys.passOn(TARGET_ID, window.target)).toBe(false);
    keys.take(TARGET_ID, key("a"));
    expect(window.typed()).toBe("");
    keys.letGo(TARGET_ID);
    window.focusField();
    await vi.advanceTimersByTimeAsync(100);
    keys.take(TARGET_ID, key("b"));
    expect(window.typed()).toBe("ab");
  });

  it("runs an editing chord as the window's own command", async () => {
    const { keys, window } = setup({ shown: true });
    keys.hold(TARGET_ID, window.target);
    keys.take(TARGET_ID, key("v", "keyDown", { meta: true }));
    keys.take(TARGET_ID, key("v", "keyUp", { meta: true }));
    keys.take(TARGET_ID, key("z", "keyDown", { meta: true, shift: true }));
    keys.letGo(TARGET_ID);
    window.focusField();
    await vi.advanceTimersByTimeAsync(100);
    expect(window.commands).toEqual(["paste", "redo"]);
  });
});

describe("windowKeyEvents", () => {
  it.each([
    ["a letter", key("a"), "keyDown:a, char:a"],
    ["Enter", key("Enter"), "keyDown:Enter, char:\r"],
    ["a key that types nothing", key("Backspace"), "keyDown:Backspace"],
    ["a character beyond the table", key("é"), "char:é"],
    ["a chord", key("b", "keyDown", { meta: true }), "keyDown:b"],
    ["a key it cannot carry", key("MediaPlayPause"), ""],
  ])("%s", (_name, input, events) => {
    expect(
      windowKeyEvents(input)
        .map(({ keyCode, type }) => `${type}:${keyCode}`)
        .join(", "),
    ).toBe(events);
  });
});
