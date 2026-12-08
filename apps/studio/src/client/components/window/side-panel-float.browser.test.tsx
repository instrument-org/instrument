// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";

const float = () =>
  [...document.querySelectorAll("aside[aria-label='Side Panel']")].find(
    (panel) => getComputedStyle(panel).position === "absolute",
  );

it("puts the floating side panel away on Escape ahead of what it floats over", async () => {
  await renderAppWindow();
  // Two sides leave no room for the panel beside them, so it floats.
  runWindowCommand("newTabInSplit");
  await settled();
  runWindowCommand("toggleSidePanel");
  await settled();
  expect(float()).toBeDefined();

  // A field under the panel that takes Escape itself, as a chat's box does.
  const field = document.createElement("input");
  const heard = vi.fn((event: KeyboardEvent) => {
    event.preventDefault();
  });
  field.addEventListener("keydown", heard);
  document.body.append(field);
  field.focus();

  // A menu up over both keeps the press.
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  menu.dataset.state = "open";
  document.body.append(menu);
  await userEvent.keyboard("{Escape}");
  await settled();
  expect([float() !== undefined, heard.mock.calls.length]).toEqual([true, 1]);

  menu.remove();
  await userEvent.keyboard("{Escape}");
  await settled();
  expect([float() !== undefined, heard.mock.calls.length]).toEqual([false, 1]);
  field.remove();
});
