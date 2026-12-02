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
import { runWindowCommand } from "./use-window-commands";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

const TRAVEL: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  id: "travel",
  name: "Travel",
};

/** The window with the Travel project, its sidebar listing Travel's groups. */
async function inTravel() {
  await renderAppWindow();
  sharedQueryClient.setQueryData(rpcClient.workspace.projects.list.queryKey(), [
    TRAVEL,
  ]);
  await settled();
  await userEvent.click(
    page.getByRole("button", { exact: true, name: "Travel" }),
  );
  await settled();
  expect(window.__studioDrive?.look().project).toBe("travel");
}

/** The sidebar's New. */
function newRow() {
  return page
    .getByRole("navigation", { name: "Tab groups" })
    .getByRole("button", { name: /^New ⌘/ });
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

it("files a new chat from New in a project, which its box shows", async () => {
  await inTravel();
  await userEvent.click(newRow());
  await settled();
  expect(upGroupProject()).toBe("travel");
  await expect
    .element(page.getByRole("button", { name: "Project: Travel" }))
    .toBeInTheDocument();
  expect((await typed("flights to lisbon"))?.projectId).toBe("travel");
});

it("files no chat for a new tab in a project's group, whose box shows none", async () => {
  await inTravel();
  await userEvent.click(newRow());
  await settled();
  runWindowCommand("newTab");
  await settled();
  expect(upGroupProject()).toBe("travel");
  expect(window.__studioDrive?.look().project).toBe("travel");
  await expect
    .element(page.getByRole("button", { exact: true, name: "Project" }))
    .toBeInTheDocument();
  expect((await typed("hotels in porto"))?.projectId).toBeUndefined();
});

it("files no chat for New from the keyboard, which lists its group at the root", async () => {
  await inTravel();
  runWindowCommand("newChat");
  await settled();
  expect(upGroupProject()).toBeUndefined();
  expect(window.__studioDrive?.look().project).toBeNull();
  expect((await typed("train times"))?.projectId).toBeUndefined();
});
