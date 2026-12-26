// First: React reads the counter's hook as it loads.
import { settled } from "@/tests/render-count";
import { reportDialogAtom } from "@/client/atoms/report-dialog";
import { renderAppWindow } from "@/tests/app-window";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { getDefaultStore } from "jotai";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { sidebarWidthAtom } from "@/client/atoms/tab-groups";
import { chatHref } from "@/shared/window/window-href";

const feedback = () =>
  page.getByRole("button", { exact: true, name: "Feedback" });

it("sends feedback about the chat in front, and about none on another screen", async () => {
  await renderAppWindow();
  getDefaultStore().set(sidebarWidthAtom, 300);
  const chatId = ChatIdSchema.parse("roofer-quotes");
  window.__studioDrive?.goto(chatHref(chatId));
  await settled();
  await userEvent.click(feedback());
  expect(getDefaultStore().get(reportDialogAtom)).toMatchObject({
    chatId,
    kind: "feedback",
    surface: "sidebar",
  });

  getDefaultStore().set(reportDialogAtom, null);
  await settled();
  window.__studioDrive?.goto("/release-notes");
  await settled();
  await userEvent.click(feedback());
  expect(getDefaultStore().get(reportDialogAtom)).not.toHaveProperty("chatId");
});

it("leaves the foot in a sidebar too narrow for it", async () => {
  await renderAppWindow();
  getDefaultStore().set(sidebarWidthAtom, 240);
  await expect.poll(() => feedback().elements()).toEqual([]);
  getDefaultStore().set(sidebarWidthAtom, 300);
  await expect.element(feedback()).toBeVisible();
});
