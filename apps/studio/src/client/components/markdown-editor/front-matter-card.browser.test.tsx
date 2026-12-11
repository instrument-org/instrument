import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { FrontMatterCard } from "./front-matter-card";

const FM = "---\ntitle: Garden plan\n---\n";

async function openCard() {
  await renderInBrowser(<FrontMatterCard fm={FM} onChange={() => {}} />);
  await userEvent.click(page.getByText("Properties"));
}

it("puts the caret in the name of the property Add property made", async () => {
  await openCard();
  await userEvent.click(page.getByRole("button", { name: "+ Add property" }));
  const names = page.getByRole("textbox", { name: "Property name" });
  await expect.element(names.nth(1)).toHaveFocus();
});

it("puts the caret in the YAML when Edit as YAML is pressed", async () => {
  await openCard();
  await userEvent.click(page.getByRole("button", { name: "Edit as YAML" }));
  await expect.element(page.getByRole("textbox")).toHaveFocus();
});
