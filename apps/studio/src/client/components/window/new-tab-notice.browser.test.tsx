// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { renderAppWindow } from "@/tests/app-window";
import { draftsAtom } from "@/client/drafts/store";
import { sharedQueryClient } from "@/client/lib/tab-router";
import { rpcClient } from "@/client/rpc/client";
import { isUntouched } from "@/shared/drafts";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { runWindowCommand } from "./use-window-commands";

const row = page.getByRole("group", { name: "Your disk is filling up" });
const box = page.getByRole("textbox");
const top = (locator: typeof box) =>
  Math.round(locator.element().getBoundingClientRect().top);

it("keeps the box still as typing starts, gives it the row's room as words wrap, and writes the request on a press", async () => {
  await renderAppWindow();
  sharedQueryClient.setQueryData(
    rpcClient.notices.live.newTabDisk.experimental_liveOptions().queryKey,
    {
      body: "18 GB of 494 GB is free, down from 61 GB a month ago.",
      id: "disk-filling",
      isInHelp: false,
      prompt: "My disk is filling up.",
      title: "Your disk is filling up",
    },
  );
  runWindowCommand("newChat");
  await settled();
  await expect.element(row).toBeVisible();
  const heading = page.getByRole("heading", { name: "How can I help?" });
  // The screen slides up into place as it opens.
  await Promise.all(document.getAnimations().map(({ finished }) => finished));
  const before = { box: top(box), heading: top(heading) };

  await userEvent.click(box);
  await userEvent.keyboard("h");
  await settled();
  expect(row.query()).toBeNull();
  expect({ box: top(box), heading: top(heading) }).toEqual(before);

  await userEvent.keyboard("{Shift>}{Enter}{/Shift}more");
  await settled();
  expect(top(box) - top(heading)).toBeLessThan(before.box - before.heading);

  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await settled();
  await userEvent.click(row.getByRole("button", { name: "Free up space" }));
  await settled();
  await expect.element(box).toHaveTextContent("My disk is filling up.");
  // The words are the app's, so closing the tab leaves no draft behind.
  expect(getDefaultStore().get(draftsAtom).map(isUntouched)).toEqual([true]);
  expect(row.query()).toBeNull();
});
