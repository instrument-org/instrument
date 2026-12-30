import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { toastList } from "./toast-list";

const up = () =>
  toastList.getToasts().filter((shown) => shown.leaving === undefined);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  toastList.dismiss();
  vi.runAllTimers();
  vi.useRealTimers();
});

const line = { isFile: true, text: "order-sheet.xlsx" };

it("shows a toast again where one already up says the same", () => {
  const first = toastList.show("success", "Copied", { line });
  toastList.show("success", "Saved");
  const again = toastList.show("success", "Copied", { line });

  expect(again).toBe(first);
  expect(up().map(({ showings, title }) => [title, showings])).toEqual([
    ["Saved", 1],
    ["Copied", 2],
  ]);
});

const undo = { label: "Undo", onClick: () => {} };

it.each([
  ["names another thing", { line }, { line: "prices.csv" }],
  ["has a button of its own", { action: undo, line }, { action: undo, line }],
  [
    "tells its caller when it goes",
    { line, onDismiss: () => {} },
    { line, onDismiss: () => {} },
  ],
])("keeps a toast apart that %s", (_, first, second) => {
  toastList.show("success", "Copied", first);
  toastList.show("success", "Copied", second);
  expect(up()).toHaveLength(2);
});

it("starts over from one on its way out", () => {
  toastList.dismiss(toastList.show("success", "Copied"));
  toastList.show("success", "Copied");
  expect(up().map(({ showings }) => showings)).toEqual([1]);
});
