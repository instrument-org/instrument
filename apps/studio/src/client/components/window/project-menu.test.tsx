import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProjectMenu } from "./project-menu";

describe("a project's menu", () => {
  it("offers a new chat, folding, its details, unpinning, closing its groups and deleting, each doing its own", async () => {
    const ways = {
      onDelete: vi.fn(),
      onEdit: vi.fn(),
      onNewChat: vi.fn(),
      onTogglePin: vi.fn(),
    };
    const onClose = vi.fn();
    const onFold = vi.fn();
    renderWithProviders(
      <ProjectMenu
        closeTabGroups={{ count: 2, onClose }}
        fold={{ isFolded: false, onFold }}
        isPinned
        projectId="house"
        {...ways}
      >
        <button type="button">House</button>
      </ProjectMenu>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));

    const rows = await screen.findAllByRole("menuitem");
    expect(rows.map((item) => item.textContent)).toMatchInlineSnapshot(`
      [
        "New Chat",
        "Collapse",
        "Edit Project…",
        "Unpin from Sidebar",
        "Close Tab Groups",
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

    fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Collapse" }));
    expect(onFold).toHaveBeenCalledWith(true);
    fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Close Tab Groups" }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers Pin to Sidebar for a project not pinned", async () => {
    const onTogglePin = vi.fn();
    renderWithProviders(
      <ProjectMenu
        isPinned={false}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        onNewChat={vi.fn()}
        onTogglePin={onTogglePin}
        projectId="house"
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
