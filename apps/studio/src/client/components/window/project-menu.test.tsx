import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { type Project } from "./chats";
import { ProjectActionsButton, ProjectContextMenu } from "./project-menu";

const HOUSE: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  emoji: "🏠",
  id: "house",
  name: "House",
};

describe("a project's menus", () => {
  it.each([
    [
      "right-click",
      () => {
        renderWithProviders(
          <ProjectContextMenu onDetails={() => {}} project={HOUSE}>
            <button type="button">House</button>
          </ProjectContextMenu>,
        );
        fireEvent.contextMenu(screen.getByRole("button", { name: "House" }));
      },
    ],
    [
      "⋯",
      () => {
        renderWithProviders(
          <ProjectActionsButton onDetails={() => {}} project={HOUSE} />,
        );
        const dots = screen.getByRole("button", { name: "Actions for House" });
        fireEvent.pointerDown(dots, { button: 0, ctrlKey: false });
      },
    ],
  ])("offer the same rows on %s", async (_menu, raise) => {
    raise();

    const rows = (await screen.findAllByRole("menuitem")).map(
      (item) => item.textContent,
    );
    expect(rows).toMatchInlineSnapshot(`
      [
        "Project Details…",
        "Show in Finder",
        "Copy Path",
      ]
    `);
  });
});
