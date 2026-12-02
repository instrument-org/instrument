import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProjectWellMenu } from "./project-menu";

describe("a pinned project's menu", () => {
  it("offers its page, its details, unpinning and deleting, each doing its own", async () => {
    const ways = {
      onDelete: vi.fn(),
      onEdit: vi.fn(),
      onOpen: vi.fn(),
      onUnpin: vi.fn(),
    };
    renderWithProviders(
      <ProjectWellMenu {...ways}>
        <button type="button">House</button>
      </ProjectWellMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));

    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((item) => item.textContent)).toMatchInlineSnapshot(`
      [
        "Open Project Page",
        "Edit Project…",
        "Unpin from Sidebar",
        "Delete Project",
      ]
    `);
    const unpin = rows.find(
      (item) => item.textContent === "Unpin from Sidebar",
    );
    if (unpin) {
      fireEvent.click(unpin);
    }
    expect(ways.onUnpin).toHaveBeenCalledOnce();
    expect(ways.onDelete).not.toHaveBeenCalled();
  });
});
