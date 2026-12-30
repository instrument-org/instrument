// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { chatListOptions } from "./chat-list-query";
import { runWindowCommand } from "./use-window-commands";

const TITLES = ["Bread for Saturday", "Flour prices", "Oven repair"];

/** The side panel over a window, with three chats, the newest first. */
async function panelWithChats() {
  await renderAppWindow();
  sharedQueryClient.setQueryData(
    chatListOptions().queryKey,
    TITLES.map((title, at) => ({
      archived: false,
      holds: { apps: [], files: [], sites: [] },
      id: `cht_${String(at)}`,
      lastUserMessageAt: Date.now() - at * 60_000,
      status: "idle",
      title,
      unread: false,
      updatedAt: new Date(),
    })) as never,
  );
  // Two sides leave no room beside them, so the panel floats over them.
  runWindowCommand("newTabInSplit");
  await settled();
  runWindowCommand("toggleSidePanel");
  await settled();
}

const listed = () => {
  const text = document.querySelector("[data-side-panel]")?.textContent ?? "";
  return TITLES.filter((title) => text.includes(title));
};
const heading = () =>
  page
    .getByRole("complementary", { name: "Side Panel" })
    .getByRole("button", { exact: true, name: "Chats" });

it("folds a section to its first row from its heading, and opens it again", async () => {
  await panelWithChats();
  await expect.poll(listed).toEqual(TITLES);
  await heading().click();
  await expect.poll(listed).toEqual(TITLES.slice(0, 1));
  await expect.element(heading()).toHaveAttribute("aria-expanded", "false");
  await heading().click();
  await expect.poll(listed).toEqual(TITLES);
});

it("opens every chat from See all while the section is folded", async () => {
  await panelWithChats();
  await heading().click();
  await expect.poll(listed).toEqual(TITLES.slice(0, 1));
  await page.getByRole("button", { name: "See all chats" }).click();
  await expect.poll(listed).toEqual(TITLES);
});
