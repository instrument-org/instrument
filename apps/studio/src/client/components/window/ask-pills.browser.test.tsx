import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import { SentAsksNote } from "./ask-pills";

it("shortens a comment's words to one line in a narrow chat, its place whole", async () => {
  const { container } = await renderInBrowser(
    <div style={{ width: "260px" }}>
      <SentAsksNote
        data={{
          asks: [
            {
              file: { name: "launch-plan.md", path: "/work/launch-plan.md" },
              instruction:
                "Say what happens to people who already pay for the year, before anything else",
              target: "Paragraph · lines 105-117",
            },
          ],
        }}
      />
    </div>,
  );
  const chip = container.querySelector('[data-slot="ask-chip"]');
  const [words, place] = chip?.querySelectorAll(".truncate") ?? [];
  if (!chip || !words || !place) {
    throw new Error("no chip");
  }
  expect(words.scrollWidth).toBeGreaterThan(words.clientWidth);
  expect(words.clientWidth).toBeGreaterThan(60);
  expect(place.textContent).toBe("lines 105-117");
  expect(place.scrollWidth).toBe(place.clientWidth);
  expect(chip.getBoundingClientRect().width).toBeLessThanOrEqual(260);
  expect(place.getBoundingClientRect().right).toBeLessThanOrEqual(
    chip.getBoundingClientRect().right,
  );
});
