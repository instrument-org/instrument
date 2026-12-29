import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import { FileSystemInformation } from "./file-system-information";

// What fits is a question of drawn widths, which jsdom does not have.

/** The table in a pane `width` wide, and what its rows read once it settles. */
async function valuesAt(width: number) {
  const pane = document.querySelector<HTMLElement>("[data-pane]");
  if (!pane) {
    throw new Error("the pane was not rendered");
  }
  pane.style.width = `${width}px`;
  // The table fits again from its resize observer, a frame after the width.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  return [...pane.querySelectorAll("dd")].map((value) =>
    [...value.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent)
      .join(""),
  );
}

it("writes a file's dates shorter as its pane narrows, both rows the same way", async () => {
  await renderInBrowser(
    <div data-pane>
      <FileSystemInformation
        entry={{
          // No zone, so it is this time wherever the test runs.
          createdAt: "2024-08-12T12:37:00",
          key: "List.md",
          kind: "file",
          name: "List.md",
          parentPath: "",
          path: "List.md",
          updatedAt: "2025-03-24T18:26:00",
        }}
        index={{ children: new Map(), files: new Map(), folders: new Map() }}
      />
    </div>,
  );

  expect(await valuesAt(600)).toEqual([
    "Aug 12, 2024 at 12:37 PM",
    "Mar 24, 2025 at 6:26 PM",
  ]);

  // The room the tighter row needs for its date in numbers with the time,
  // to the pixel: its label, the gap between them, and that form.
  const enough = Math.ceil(
    Math.max(
      ...[...document.querySelectorAll("dl > div")].map(
        (row) =>
          (row.querySelector("dt")?.getBoundingClientRect().width ?? 0) +
          Number.parseFloat(getComputedStyle(row).columnGap) +
          (row.querySelectorAll("[data-form]")[1]?.getBoundingClientRect()
            .width ?? 0),
      ),
    ),
  );

  expect(await valuesAt(enough)).toEqual([
    "8/12/24, 12:37 PM",
    "3/24/25, 6:26 PM",
  ]);
  // One row no longer fits with its time, so the other drops it too.
  expect(await valuesAt(enough - 2)).toEqual(["8/12/24", "3/24/25"]);
});
