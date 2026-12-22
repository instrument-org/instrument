import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createMenuAhead } from "./menu-ahead";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(waitsWhileOpen = true) {
  let rows = "first";
  const menus: { emit: (event: string) => void; rows: string }[] = [];
  const ahead = createMenuAhead({
    onOpenChange: () => {},
    read: () => ({
      build: () => {
        const listeners = new Map<string, () => void>();
        return {
          emit: (event: string) => listeners.get(event)?.(),
          on: (event: string, go: () => void) => listeners.set(event, go),
          rows,
        };
      },
      shows: rows,
    }),
    set: (menu) => menus.push(menu),
    waitsWhileOpen,
  });
  ahead.refresh();
  return {
    ahead,
    change: (to: string) => {
      rows = to;
      ahead.refresh();
    },
    emit: (event: string) => menus.at(-1)?.emit(event),
    set: () => menus.map((menu) => menu.rows),
  };
}

it("replaces the menu only when what it shows changes", () => {
  const { change, set } = setup();
  change("first");
  change("second");
  expect(set()).toEqual(["first", "second"]);
});

it("leaves an open menu alone, and one just chosen from, then catches up", () => {
  const { change, emit, set } = setup();
  emit("menu-will-show");
  change("second");
  emit("menu-will-close");
  change("third");
  expect(set()).toEqual(["first"]);
  vi.runAllTimers();
  expect(set()).toEqual(["first", "third"]);
});

it("leaves a menu opened again right after it closed alone", () => {
  const { change, emit, set } = setup();
  emit("menu-will-show");
  emit("menu-will-close");
  emit("menu-will-show");
  change("second");
  vi.runAllTimers();
  expect(set()).toEqual(["first"]);
});
