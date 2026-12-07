import { renderInBrowser } from "@/tests/render-browser";
import { useRef, useState } from "react";
import { describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import { BarSearchField } from "./bar-search-field";

/** A tab's row `width` px wide, with a page's search at its end. */
function Row({ width }: { width: number }) {
  const [value, setValue] = useState("");
  const anchor = useRef<HTMLDivElement>(null);
  return (
    <div className="flex flex-col" data-find-surface ref={anchor}>
      <div className="@container/tabrow flex items-center" style={{ width }}>
        <span className="flex-1" />
        <BarSearchField
          anchor={anchor}
          onChange={setValue}
          placeholder="Search history"
          value={value}
        />
      </div>
      <button type="button">Row</button>
    </div>
  );
}

const field = () => page.getByPlaceholder("Search history");
const icon = () => page.getByRole("button", { name: "Search", exact: true });

describe("a page's search on its tab's bar", () => {
  it("is a field at the end of a wide row", async () => {
    await renderInBrowser(<Row width={800} />);
    await expect.element(field()).toBeVisible();
    await expect.element(icon()).not.toBeInTheDocument();
  });

  it("folds to its icon in a narrow row, opens in place from it, and folds again once left empty", async () => {
    await renderInBrowser(<Row width={500} />);
    await expect.element(field()).not.toBeVisible();

    await userEvent.click(icon());
    await expect.element(field()).toBeVisible();
    await expect.element(field()).toHaveFocus();

    await userEvent.keyboard("zoom");
    await userEvent.click(page.getByRole("button", { name: "Row" }));
    // Words in it keep it open.
    await expect.element(field()).toBeVisible();

    await userEvent.click(field());
    await userEvent.keyboard("{Escape}{Escape}");
    await expect.element(field()).not.toBeVisible();
    await expect.element(icon()).toBeVisible();
  });
});
