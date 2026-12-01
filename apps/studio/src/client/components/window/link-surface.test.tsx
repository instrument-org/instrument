// What the rows of a link's menu do in text being edited.
import { renderWithProviders } from "@/tests/render";
import { fileHref } from "@/shared/computer-href";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { PageOpenContext } from "../page-open-context";
import { WindowContext, type WindowContextValue } from "./context";
import { LinkSurface } from "./link-surface";
import { openMenuLink } from "./menu-link";

function renderEditor(href: string) {
  const context = {
    ask: vi.fn(),
    browser: null,
    openPage: vi.fn(),
    openPath: vi.fn(),
    openScreen: vi.fn(),
  } satisfies WindowContextValue;
  renderWithProviders(
    <WindowContext value={context}>
      {/* The window's place for a page, which a plain open uses. */}
      <PageOpenContext value={vi.fn()}>
        <LinkSurface>
          <div contentEditable="true" suppressContentEditableWarning>
            <a href={href}>the link</a>
          </div>
        </LinkSurface>
      </PageOpenContext>
    </WindowContext>,
  );
  fireEvent.contextMenu(screen.getByText("the link"));
  return context;
}

it("opens a website from the editor's Open Link in a new tab in front", () => {
  const { openPage } = renderEditor("https://example.com/");
  openMenuLink({ id: "open" });
  expect(openPage).toHaveBeenCalledWith("https://example.com/", {
    gesture: "newTab",
  });
});

it("opens a file from the editor's Open Link in a new tab in front", () => {
  const { openScreen } = renderEditor("file:///Users/mac-user/notes.md");
  openMenuLink({ id: "open" });
  expect(openScreen).toHaveBeenCalledWith(
    fileHref("/Users/mac-user/notes.md"),
    { gesture: "newTab" },
  );
});
