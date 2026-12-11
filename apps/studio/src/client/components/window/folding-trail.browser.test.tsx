import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { FoldingTrail } from "./folding-trail";

afterEach(() => {
  document.body.replaceChildren();
});

const LABELS = [
  "Files",
  "mac-user",
  "Documents",
  "Clients",
  "Pricing research",
];

it("lists the folders a ··· folded in a menu, opening the one chosen, with nothing growing under the pointer", async () => {
  const opened: string[] = [];
  const screen = await renderInBrowser(
    <div style={{ display: "flex", width: "220px" }}>
      <FoldingTrail
        foldedMenu={(indexes) =>
          indexes.map((at) => (
            <DropdownMenuItem
              key={at}
              onSelect={() => {
                opened.push(LABELS[at] ?? "");
              }}
            >
              {LABELS[at]}
            </DropdownMenuItem>
          ))
        }
        foldsUnmarked
        labelClassName="px-1"
        labels={LABELS}
        mark={() => null}
        part={(_, content) => (
          <span className="flex items-center">{content}</span>
        )}
        separator={<span className="mx-0.5">/</span>}
      />
    </div>,
  );
  const dots = page.getByRole("button", { name: /Documents/ });
  await vi.waitFor(() => dots.element());
  const trail = screen.container.querySelector<HTMLElement>(
    "[data-folding-trail]",
  );
  const before = trail?.textContent;
  await userEvent.hover(dots);
  expect(trail?.textContent).toBe(before);
  const folded = dots.element().getAttribute("aria-label")?.split(" › ");
  expect(folded?.length).toBeGreaterThan(1);
  await userEvent.click(dots);
  const items = page.getByRole("menuitem");
  await vi.waitFor(() => {
    expect(items.elements().map((item) => item.textContent)).toEqual(folded);
  });
  await userEvent.click(page.getByRole("menuitem", { name: "Documents" }));
  expect(opened).toEqual(["Documents"]);
  await screen.unmount();
});
