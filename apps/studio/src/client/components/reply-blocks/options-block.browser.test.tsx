import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import { Markdown } from "../markdown";

// The table's frame scrolls sideways, so it clips anything drawn past its
// top. jsdom lays nothing out, so only a browser shows the pick's hairline
// standing above the frame.

const PROSE = "prose prose-custom font-sans text-sm/relaxed dark:prose-invert";

const OPTIONS = [
  "```options",
  "pick: Download link after the ask",
  "| Placement | How it reads |",
  "|---|---|",
  "| Download link after the ask | “If you need a fresh download, it’s here.” |",
  "| Homepage after the ask | “We redid the site too.” |",
  "```",
].join("\n");

describe("an options block's pick", () => {
  it("is drawn whole inside the frame as one record per option", async () => {
    await renderInBrowser(
      <div
        className={PROSE}
        style={{ containerType: "inline-size", maxWidth: "none", width: 400 }}
      >
        <Markdown markdown={OPTIONS} />
      </div>,
    );
    const tag = page.getByText("Pick").element();
    const frame = tag.closest(".markdown-table-frame");
    if (!frame) throw new Error("the pick is not in a table frame");
    expect(tag.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      frame.getBoundingClientRect().top,
    );
  });
});
