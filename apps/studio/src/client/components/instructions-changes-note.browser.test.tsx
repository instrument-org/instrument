import { rpcClient } from "@/client/rpc/client";
import { page } from "vitest/browser";
import { describe, expect, it } from "vitest";

import { renderInBrowser } from "../../tests/render-browser";
import { InstructionsChangesNote } from "./instructions-changes-note";

const gaming = { emoji: "🎮", id: "gaming", name: "Gaming" };

describe("InstructionsChangesNote", () => {
  it("lists each place that changed, a project opening its details", async () => {
    const { container, queryClient } = await renderInBrowser(
      <div className="w-[640px] bg-background p-4">
        <InstructionsChangesNote
          changes={[
            {
              foldersAdded: 1,
              foldersRemoved: 0,
              instructions: "updated",
              kind: "project",
              project: gaming,
            },
            { instructions: "updated", kind: "workspace" },
          ]}
        />
        <InstructionsChangesNote
          changes={[{ kind: "filed", project: { id: "gone", name: "Old" } }]}
        />
        <InstructionsChangesNote
          changes={[
            { instructions: "cleared", kind: "workspace" },
            {
              foldersAdded: 0,
              foldersRemoved: 1,
              kind: "project",
              project: { id: "gone", name: "Old" },
            },
          ]}
        />
      </div>,
    );
    queryClient.setQueryData(
      rpcClient.workspace.projects.list.queryOptions().queryKey,
      [{ ...gaming, created: new Date("2026-11-01") }],
    );
    await expect
      .element(page.getByRole("button", { name: /Gaming/ }))
      .toBeVisible();
    const cards = [
      ...container.querySelectorAll('[data-slot="instructions-changes"]'),
    ];
    // The one project that changed is its card's title.
    expect(
      cards.map((card) =>
        [
          card.querySelector("div.font-medium"),
          ...card.querySelectorAll("li"),
        ].map((line) => line?.textContent),
      ),
    ).toEqual([
      [
        "Changed 2 instructions",
        "🎮GamingInstructions updated1 folder added",
        "Instructions for every chatUpdated",
      ],
      ["Old"],
      [
        "Changed instructions and project",
        "Instructions for every chatCleared",
        "OOld1 folder removed",
      ],
    ]);
    await expect
      .element(page.getByText("Chat added to this project"))
      .toBeVisible();
    // A row's own mark starts where the title does, so the heading's icon is
    // the only one at the card's left edge.
    const left = (element: Element | null | undefined) =>
      element?.getBoundingClientRect().left;
    const title = left(cards[0]?.querySelector("div.font-medium"));
    expect(left(cards[0]?.querySelector(".project-tint"))).toBe(title);
    expect(left(page.getByText("Updated", { exact: true }).element())).toBe(
      title,
    );
  });
});
