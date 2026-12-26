// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";

/** A split group, the left side with two tabs and the right with one, the keyboard on the right. */
async function splitWithKeyboardOnRight() {
  await renderAppWindow();
  runWindowCommand("newTab");
  await settled();
  runWindowCommand("newTab");
  await settled();
  runWindowCommand("newTabInSplit");
  await settled();
  expect(keyboardSide()).toBe("Right side");
}

function keyboardSide() {
  return document
    .querySelector("[data-group-side][data-keyboard]")
    ?.getAttribute("aria-label");
}

it.each([
  ["middle", { button: "middle" }],
  ["right", { button: "right" }],
] as const)(
  "keeps the keyboard on its side when a tab on the other side is %s-clicked",
  async (_, options) => {
    await splitWithKeyboardOnRight();
    const left = page.getByRole("region", { name: "Left side" });
    await userEvent.click(left.getByRole("tab").first(), options);
    await settled();
    expect(keyboardSide()).toBe("Right side");
  },
);

it("keeps the keyboard on its side when a tab on the other side is closed from its menu", async () => {
  await splitWithKeyboardOnRight();
  const left = page.getByRole("region", { name: "Left side" });
  const tabs = left.getByRole("tab").all().length;
  await userEvent.click(left.getByRole("tab").first(), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: /^Close(?! )/ }));
  await settled();
  expect(left.getByRole("tab").all()).toHaveLength(tabs - 1);
  expect(keyboardSide()).toBe("Right side");
});

it("hands the keyboard to the other side when one of its tabs is clicked", async () => {
  await splitWithKeyboardOnRight();
  const left = page.getByRole("region", { name: "Left side" });
  await userEvent.click(left.getByRole("tab").first());
  await settled();
  expect(keyboardSide()).toBe("Left side");
});

it("puts the caret in the other side's composer only once a press there lets go", async () => {
  await splitWithKeyboardOnRight();
  // The press takes the caret out of this field, which ends no press.
  expect(document.activeElement?.getAttribute("aria-label")).toBe(
    "Search or enter address",
  );
  const left = page.getByRole("region", { name: "Left side" }).element();
  const isCaretInLeft = () =>
    left.contains(document.activeElement) &&
    document.activeElement?.closest(".prompt-editor") !== null;
  left.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }),
  );
  await settled();
  expect(keyboardSide()).toBe("Left side");
  // A caret taken now would unfold the box and move what was pressed.
  expect(isCaretInLeft()).toBe(false);
  left.dispatchEvent(
    new PointerEvent("pointerup", { bubbles: true, isPrimary: true }),
  );
  await expect.poll(isCaretInLeft).toBe(true);
});
