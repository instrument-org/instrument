// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { draftsAtom } from "@/client/drafts/store";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { type Project } from "./chats";
import { seedProjectWellsAtom } from "./project-wells";
import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

const TRAVEL: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  id: "travel",
  name: "Travel",
};

/** The window with the Travel project pinned to its sidebar as a well. */
async function withTravel() {
  await renderAppWindow();
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    TRAVEL,
  ]);
  getDefaultStore().set(seedProjectWellsAtom, [{ id: "travel" }]);
  await settled();
}

/** The + of Travel's well. */
function newInTravel() {
  return page.getByRole("button", { name: "New chat in “Travel”" });
}

/** Words typed into the box up, and the draft they settle into. */
async function typed(words: string) {
  const box = page.getByRole("textbox");
  await userEvent.click(box);
  await userEvent.keyboard(words);
  await expect
    .poll(() =>
      getDefaultStore()
        .get(draftsAtom)
        .find((draft) => draft.words === words),
    )
    .toBeDefined();
  return getDefaultStore()
    .get(draftsAtom)
    .find((draft) => draft.words === words);
}

/** The project the group up is listed in. */
function upGroupProject() {
  const store = getDefaultStore();
  const up = store.get(groupOnScreenAtom);
  return up === undefined
    ? undefined
    : store.get(windowTabsAtom).groups?.[up]?.project;
}

it("files a new chat from a well's +, the project's page, which has no Project button", async () => {
  await withTravel();
  await userEvent.click(newInTravel());
  await settled();
  expect(upGroupProject()).toBe("travel");
  await expect
    .element(page.getByRole("button", { name: "Project: Travel" }))
    .not.toBeInTheDocument();
  expect((await typed("flights to lisbon"))?.projectId).toBe("travel");
});

it("files a new tab's chat in a well's group, the project's page", async () => {
  await withTravel();
  await userEvent.click(newInTravel());
  await settled();
  runWindowCommand("newTab");
  await settled();
  expect(upGroupProject()).toBe("travel");
  expect(
    page.getByRole("button", { exact: true, name: "Project" }).query(),
  ).toBeNull();
  expect((await typed("hotels in porto"))?.projectId).toBe("travel");
});

it("files no chat for New from the keyboard, which lists its group loose", async () => {
  await withTravel();
  runWindowCommand("newChat");
  await settled();
  expect(upGroupProject()).toBeUndefined();
  expect((await typed("train times"))?.projectId).toBeUndefined();
});

it("offers a new project from a new chat's Project button when none is found, on Return", async () => {
  await renderAppWindow();
  await settled();
  runWindowCommand("newChat");
  await settled();
  await userEvent.click(
    page.getByRole("button", { exact: true, name: "Project" }),
  );
  await expect
    .element(page.getByRole("option", { name: "New Project…" }))
    .toBeVisible();
  await userEvent.keyboard("garden{Enter}");
  const name = page.getByPlaceholder("Project name");
  await expect.element(name).toHaveValue("garden");
  // The list gives the caret back to the prompt as it goes, but not from under
  // the dialog, whose name is selected to type over.
  await settled();
  await userEvent.keyboard("roses");
  await expect.element(name).toHaveValue("roses");
});
