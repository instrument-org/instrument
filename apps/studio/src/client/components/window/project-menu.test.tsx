import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProjectMenu } from "./project-menu";

describe("a project's menu", () => {
  it("offers its page, its details, unpinning and deleting, each doing its own", async () => {
    const ways = {
      onDelete: vi.fn(),
      onEdit: vi.fn(),
      onOpen: vi.fn(),
      onTogglePin: vi.fn(),
    };
    renderWithProviders(
      <ProjectMenu isPinned {...ways}>
        <button type="button">House</button>
      </ProjectMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));

    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((item) => item.textContent)).toMatchInlineSnapshot(`
      [
        "Open Project Page",
        "Edit Project…",
        "Unpin from Sidebar",
        "Delete Project…",
      ]
    `);
    const unpin = rows.find(
      (item) => item.textContent === "Unpin from Sidebar",
    );
    if (unpin) {
      fireEvent.click(unpin);
    }
    expect(ways.onTogglePin).toHaveBeenCalledOnce();
    expect(ways.onDelete).not.toHaveBeenCalled();
  });

  it("offers Pin to Sidebar for a project not pinned", async () => {
    const onTogglePin = vi.fn();
    renderWithProviders(
      <ProjectMenu
        isPinned={false}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        onOpen={vi.fn()}
        onTogglePin={onTogglePin}
      >
        <button type="button">House</button>
      </ProjectMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));
    const pin = await screen.findByRole("menuitem", { name: "Pin to Sidebar" });
    fireEvent.click(pin);
    expect(onTogglePin).toHaveBeenCalledOnce();
  });
});
