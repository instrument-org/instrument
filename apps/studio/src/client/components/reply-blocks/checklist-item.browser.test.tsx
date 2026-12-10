import { ChatIdSchema } from "@instrument-org/workspace/client";
import { renderInBrowser } from "@/tests/render-browser";
import { expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { Markdown } from "../markdown";

const tick = vi.fn();
vi.mock("@/client/hooks/use-checklist-ticks", () => ({
  useChecklistTicks: () => [
    {
      checked: true,
      item: "Order the cake",
      part: "prt_01M0000000000000000000000P",
      written: false,
    },
  ],
  useTickChecklistItem: () => tick,
}));

const LIST = "- [ ] Book the venue\n- [ ] Order the cake\n  - [x] Chocolate";

it("ticks a reply's checklist item in a chat, by its own words", async () => {
  await renderInBrowser(
    <Markdown
      assetVersion="prt_01M0000000000000000000000P"
      chatId={ChatIdSchema.parse("party-plan")}
      markdown={LIST}
    />,
  );
  // A tick from the records stands over how the reply wrote the item.
  await expect
    .element(page.getByRole("checkbox", { name: "Order the cake" }))
    .toBeChecked();

  await page.getByRole("checkbox", { name: "Book the venue" }).click();

  await expect
    .element(page.getByRole("checkbox", { name: "Book the venue" }))
    .toBeChecked();
  expect(tick).toHaveBeenCalledWith({
    checked: true,
    id: "party-plan",
    item: "Book the venue",
    part: "prt_01M0000000000000000000000P",
    written: false,
  });
});

it("leaves a checklist outside a chat as the author's marks", async () => {
  await renderInBrowser(<Markdown markdown={LIST} />);
  const boxes = page.getByRole("checkbox").elements();
  expect(boxes).toHaveLength(3);
  for (const box of boxes) {
    expect(box).toBeDisabled();
  }
});
