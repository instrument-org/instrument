// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { answerFilesSidebar, renderAppWindow } from "@/tests/app-window";
import { fileHref } from "@/shared/computer-href";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";

// The Info card a menu asks for is its tab's: the window's tabs, sides and
// groups are what it comes and goes with.

const open = async (name: string) => {
  window.__studioDrive?.goto(fileHref(`/Users/sam/${name}`));
  await settled();
};

/** Info on the open file, from its name in the address on its side. */
async function askInfo(name: string, side: 0 | 1 = 0) {
  const pane = document.querySelector(
    `[data-group-up] [data-side-page="${side}"]`,
  );
  if (!pane) {
    throw new Error(`no side ${side}`);
  }
  // The row measures a hidden copy of the name, after the one it shows.
  const shown = page.elementLocator(pane).getByText(name).first();
  await userEvent.click(shown, { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Info" }));
  await settled();
}

/** Each Info card up, by the side it stands over, with the file it is about. */
const cards = () =>
  [...document.querySelectorAll('aside[aria-label="Info"]')]
    .map((card) => {
      const box = card.getBoundingClientRect();
      const over = [
        ...document.querySelectorAll("[data-group-up] [data-group-side]"),
      ].findIndex((each) => {
        const around = each.getBoundingClientRect();
        return box.left >= around.left && box.right <= around.right;
      });
      return `${over} ${/^\w+\.txt/.exec(card.textContent)?.[0] ?? ""}`;
    })
    .toSorted();

it("goes with its tab as another tab group comes up, and comes back with it", async () => {
  await renderAppWindow();
  answerFilesSidebar();
  await open("one.txt");
  await askInfo("one.txt");
  expect(cards()).toEqual(["0 one.txt"]);

  runWindowCommand("newChat");
  await settled();
  expect(cards()).toEqual([]);

  runWindowCommand("nextChat");
  await settled();
  expect(cards()).toEqual(["0 one.txt"]);

  // Somewhere else in the same tab, it is not about anything there.
  await open("two.txt");
  expect(cards()).toEqual([]);
});

it("is each side's own in a split, put away by Escape on the side with the keyboard", async () => {
  await page.viewport(1600, 900);
  await renderAppWindow();
  answerFilesSidebar();
  await open("one.txt");
  runWindowCommand("newTabInSplit");
  await settled();
  await open("two.txt");
  await askInfo("one.txt", 0);
  await askInfo("two.txt", 1);
  expect(cards()).toEqual(["0 one.txt", "1 two.txt"]);

  runWindowCommand("focusLeftSide");
  await settled();
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(cards()).toEqual(["1 two.txt"]);
  await userEvent.keyboard("{Escape}");
  await settled();
  expect(cards()).toEqual(["1 two.txt"]);
});
