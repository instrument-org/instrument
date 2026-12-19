// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { commandMenuOpenAtom } from "@/client/atoms/command-menu";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { type Project } from "./chats";
import { seedProjectWellsAtom } from "./project-wells";
import { tabsIn } from "@/shared/window/tab-model";
import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

const TRAVEL: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  id: "travel",
  name: "Travel",
};

function up() {
  return getDefaultStore().get(groupOnScreenAtom);
}

function tabIds(group: string | undefined) {
  return tabsIn(getDefaultStore().get(windowTabsAtom), group).map(
    (tab) => tab.id,
  );
}

/**
 * A window with a loose group of two tabs up, and a group in Travel's
 * well, folded, which the sidebar lists first.
 */
async function twoGroups() {
  await renderAppWindow();
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    TRAVEL,
  ]);
  getDefaultStore().set(seedProjectWellsAtom, [{ id: "travel" }]);
  await settled();
  await userEvent.click(
    page.getByRole("button", { name: "New chat in “Travel”" }),
  );
  await settled();
  const trip = up();
  runWindowCommand("newChat");
  await settled();
  const here = up();
  runWindowCommand("newTab");
  await settled();
  getDefaultStore().set(seedProjectWellsAtom, [{ folded: true, id: "travel" }]);
  await settled();
  return { here, trip };
}

it("moves a strip's tab to another group from its menu, the window staying where it is", async () => {
  const { here, trip } = await twoGroups();
  const [, moving] = tabIds(here);
  await userEvent.click(page.getByRole("tab").last(), { button: "right" });
  await userEvent.click(
    page.getByRole("menuitem", { name: "Move to Tab Group" }),
  );
  const offered = page.getByRole("menu").last().getByRole("menuitem");
  // A new group first, then the window's other groups in the sidebar's
  // order: the one in Travel's folded well, then the one the window opened
  // with, loose under New.
  await expect.element(offered.first()).toHaveTextContent("New Tab Group");
  expect(offered.all().map((each) => each.element().textContent)).toEqual([
    "New Tab Group",
    expect.stringContaining("Travel"),
    "New Tab",
  ]);
  await userEvent.click(offered.nth(1));
  await settled();

  expect(up()).toBe(here);
  expect(tabIds(trip).at(-1)).toBe(moving);
  expect(tabIds(here)).not.toContain(moving);
});

it("moves the tab in front to a group picked in the command menu, found by typing", async () => {
  const { here, trip } = await twoGroups();
  const [, moving] = tabIds(here);
  getDefaultStore().set(commandMenuOpenAtom, true);
  await settled();
  await userEvent.keyboard("Move Tab to Tab Group");
  await expect
    .element(page.getByRole("option", { selected: true }))
    .toMatchTextContent(/^Move Tab to Tab Group…/);
  await userEvent.keyboard("{Enter}");
  await settled();
  expect(getDefaultStore().get(commandMenuOpenAtom)).toBe(true);
  await userEvent.keyboard("trav");
  await settled();
  const options = page.getByRole("option");
  expect(options.all()).toHaveLength(1);
  await userEvent.keyboard("{Enter}");
  await settled();

  expect(getDefaultStore().get(commandMenuOpenAtom)).toBe(false);
  expect(up()).toBe(here);
  expect(tabIds(trip).at(-1)).toBe(moving);
});
