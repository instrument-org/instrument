import { renderWithProviders } from "@/tests/render";
import { expect, it, vi } from "vitest";

import { SentChips } from "./context-chip";

vi.mock("./apps-by-slug", () => ({ useAppsBySlug: () => new Map() }));

/** The icons before a chip's words: a folder's picture as "folder", a file's by its symbol. */
function iconsOf(...names: string[]) {
  const { container } = renderWithProviders(
    <SentChips
      chips={[
        {
          items: names.map((name) => ({
            kind: name.endsWith("/") ? "folder" : "file",
            path: `/offsite/${name}`,
          })),
          kind: "paths",
        },
      ]}
    />,
  );
  const chip = container.querySelector("[data-slot=sent-chip]");
  return {
    icons: [...(chip?.querySelectorAll("img, use") ?? [])].map((icon) =>
      icon.tagName === "IMG" ? "folder" : icon.getAttribute("href"),
    ),
    words: chip?.textContent,
  };
}

it("marks several sent files with one icon for each kind, up to three", () => {
  expect(iconsOf("a.jpg", "b.png", "c.jpg")).toMatchInlineSnapshot(`
    {
      "icons": [
        "#file-tree-builtin-image",
      ],
      "words": "3 items",
    }
  `);
  expect(iconsOf("agenda.md", "Invoices/", "contract.pdf", "a.jpg", "b.jpg"))
    .toMatchInlineSnapshot(`
    {
      "icons": [
        "#file-tree-builtin-image",
        "#file-tree-builtin-markdown",
        "folder",
      ],
      "words": "5 items",
    }
  `);
});
