import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createDockIcon } from "./dock-icon";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** A Dock that ignores the first `ignored` hides, as Electron's does just after a show. */
function setUp({ ignored = 0 } = {}) {
  const state = { needed: true, visible: true };
  let left = ignored;
  const icon = createDockIcon({
    dock: {
      hide: () => {
        if (left > 0) {
          left -= 1;
        } else {
          state.visible = false;
        }
      },
      isVisible: () => state.visible,
      show: () => {
        state.visible = true;
      },
    },
    isNeeded: () => state.needed,
  });
  return { icon, state };
}

it("stays while the menu is open, and goes once it closes", () => {
  const { icon, state } = setUp();
  state.needed = false;
  icon.sync();
  icon.setMenuOpen(true);
  vi.advanceTimersByTime(10_000);
  expect(state.visible).toBe(true);

  icon.setMenuOpen(false);
  vi.advanceTimersByTime(10_000);
  expect(state.visible).toBe(false);
});

it("stays when a window opens as another closes", () => {
  const { icon, state } = setUp();
  state.needed = false;
  icon.sync();
  state.needed = true;
  vi.advanceTimersByTime(10_000);
  expect(state.visible).toBe(true);
});

it("asks again when the system ignores the hide", () => {
  const { icon, state } = setUp({ ignored: 1 });
  state.needed = false;
  icon.sync();
  vi.advanceTimersByTime(10_000);
  expect(state.visible).toBe(false);
});
