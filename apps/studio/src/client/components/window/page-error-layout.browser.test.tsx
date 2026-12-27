import { renderInBrowser } from "@/tests/render-browser";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { PageErrorLayout } from "./page-error-layout";

/**
 * A pane as the window draws one: a row with the address field, and under it
 * the page's area the layout fills.
 */
function Pane({ fieldLeft }: { fieldLeft: number }) {
  return (
    <div data-tab-pane="" style={{ width: 900 }}>
      <div style={{ display: "flex", height: 40 }}>
        <div style={{ flex: "none", width: fieldLeft }} />
        <div data-address-field="" style={{ flex: "none", width: 400 }} />
      </div>
      <div style={{ height: 500, position: "relative" }}>
        <PageErrorLayout
          actions={[{ children: "Reload", key: "reload" }]}
          heading="This site can’t be reached"
          icon={WarningCircleIcon}
        />
      </div>
    </div>
  );
}

it("starts the column on the address field's left edge", async () => {
  await renderInBrowser(<Pane fieldLeft={180} />);
  const field = document.querySelector("[data-address-field]");
  const heading = page.getByRole("heading").element();
  expect(heading.getBoundingClientRect().left).toBeCloseTo(
    field?.getBoundingClientRect().left ?? Number.NaN,
    0,
  );
});
