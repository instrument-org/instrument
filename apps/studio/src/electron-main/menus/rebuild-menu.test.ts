import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createMenuRebuilder } from "./rebuild-menu";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("builds once for every ask in a tick, and only a menu that differs", () => {
  let title = "One";
  const applied: string[] = [];
  const menu = createMenuRebuilder({
    apply: (made: string) => applied.push(made),
    read: () => ({ key: title, made: title }),
  });
  menu.now();
  menu.soon();
  title = "Two";
  menu.soon();
  title = "Three";
  expect(applied).toEqual(["One"]);
  vi.runAllTimers();
  expect(applied).toEqual(["One", "Three"]);

  menu.soon();
  vi.runAllTimers();
  expect(applied).toEqual(["One", "Three"]);

  title = "Four";
  menu.soon();
  vi.runAllTimers();
  expect(applied).toEqual(["One", "Three", "Four"]);
});
