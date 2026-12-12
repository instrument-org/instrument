import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { OutsideHintTooltip } from "./outside-hint";

vi.mock("@/client/hooks/use-open-in-app", () => ({
  useOpenInApp: () => ({
    appName: "Safari",
    iconUrl: null,
    isPending: false,
  }),
}));

const LINE = "Open in Safari";

async function renderLink({ hasTooltip = true } = {}) {
  await renderInBrowser(
    <div className="p-20">
      <OutsideHintTooltip
        app={{ url: "https://example.com/pricing" }}
        {...(hasTooltip ? { content: "example.com/pricing" } : {})}
        detail="pricing"
      >
        <button type="button">pricing</button>
      </OutsideHintTooltip>
    </div>,
  );
  return page.getByRole("button", { name: "pricing" });
}

afterEach(async () => {
  await userEvent.keyboard("{/Alt}{/Shift}");
});

describe("OutsideHintTooltip", () => {
  it("adds the line at once for Option pressed over the item, and takes it off on release", async () => {
    const link = await renderLink();
    await userEvent.hover(link);
    expect(page.getByText(LINE).query()).toBeNull();
    await userEvent.keyboard("{Alt>}");
    // Well inside the 700 ms a tooltip takes on its own.
    await expect.element(page.getByText(LINE), { timeout: 300 }).toBeVisible();
    await expect.element(page.getByText("example.com/pricing")).toBeVisible();
    await userEvent.keyboard("{/Alt}");
    await expect.element(page.getByText(LINE)).not.toBeInTheDocument();
  });

  it("takes the line off when another key joins Option", async () => {
    const link = await renderLink();
    await userEvent.hover(link);
    await userEvent.keyboard("{Alt>}");
    await expect.element(page.getByText(LINE)).toBeVisible();
    await userEvent.keyboard("{Shift>}");
    await expect.element(page.getByText(LINE)).not.toBeInTheDocument();
  });

  it("shows an item with no tooltip of its own only while Option is held", async () => {
    const link = await renderLink({ hasTooltip: false });
    await userEvent.hover(link);
    expect(page.getByRole("tooltip").query()).toBeNull();
    await userEvent.keyboard("{Alt>}");
    await expect.element(page.getByText(LINE)).toBeVisible();
    await userEvent.keyboard("{/Alt}");
    await expect.element(page.getByText(LINE)).not.toBeInTheDocument();
    expect(page.getByText("pricing", { exact: true }).elements()).toHaveLength(
      1,
    );
  });
});
