import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { ProjectMarkPicker } from "./project-mark-picker";

function Picker() {
  return (
    <ProjectMarkPicker color="blue" onEmoji={() => {}} onIcon={() => {}}>
      <button type="button">Mark</button>
    </ProjectMarkPicker>
  );
}

it("puts the caret in the icon search as the picker opens", async () => {
  await renderInBrowser(<Picker />);
  await userEvent.click(page.getByRole("button", { name: "Mark" }));
  await expect.element(page.getByPlaceholder("Search icons")).toHaveFocus();
});

it("puts the caret in the emoji search when Emoji is pressed", async () => {
  await renderInBrowser(<Picker />);
  await userEvent.click(page.getByRole("button", { name: "Mark" }));
  await userEvent.click(page.getByRole("tab", { name: "Emoji" }));
  await expect.element(page.getByPlaceholder("Search emoji")).toHaveFocus();
});
