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
