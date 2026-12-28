// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { chatHref } from "@/shared/window/window-href";
import { BROWSER_HREF } from "@/shared/window/window-tab";

import { runWindowCommand } from "./use-window-commands";
import { windowTabsAtom } from "./window-tabs";

it("opens the browser beside a chat, and goes while the group is split", async () => {
  await renderAppWindow();
  const chat = chatHref(ChatIdSchema.parse("roofer-quotes"));
  window.__studioDrive?.goto(chat);
  await settled();
  const browser = page.getByRole("button", { exact: true, name: "Browser" });
  await userEvent.click(browser);
  await settled();

  const { tabs } = getDefaultStore().get(windowTabsAtom);
  const right = tabs.find(
    (tab) => tab.kind === "screen" && tab.href === BROWSER_HREF,
  );
  expect(right).toBeDefined();
  expect(
    page.getByRole("region", { name: "Left side" }).elements(),
  ).toHaveLength(1);
  expect(browser.elements()).toEqual([]);

  runWindowCommand("closeSplit");
  await settled();
  await expect.element(browser).toBeVisible();
});
