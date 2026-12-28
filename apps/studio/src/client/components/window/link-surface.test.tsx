// What the rows of a link's menu do in text being edited.
import { renderWithProviders } from "@/tests/render";
import { fileHref } from "@/shared/computer-href";
import { type MenuLinkRow } from "@/shared/link-menu";
import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { PageOpenContext } from "../page-open-context";
import { WindowContext, type WindowContextValue } from "./context";
import { GroupTabContext } from "./group-tab";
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

it("offers a file link the rows every link to a file has", () => {
  const menuLinkRows = vi.fn<(rows: MenuLinkRow[]) => void>();
  Object.assign(window.api, { menuLinkRows, windowType: "app" });
  renderEditor("file:///Users/mac-user/notes.md");
  expect(
    menuLinkRows.mock.lastCall?.[0].map((row) =>
      "label" in row ? row.label : "separator",
    ),
  ).toMatchInlineSnapshot(`
    [
      "Open Link",
      "Open Link in New Tab",
      "Open Link in New Window",
      "Open Link in Split",
      "Open Link in New Tab Group",
      "separator",
      "Preview",
      "Info",
      "separator",
      "Add Link to Bookmarks…",
      "Copy Path",
      "Show in Files",
      "Show in Finder",
      "Share…",
    ]
  `);
});

it("opens a file link's new tab from the group's tab it is drawn in", () => {
  const context = {
    ask: vi.fn(),
    browser: null,
    openPage: vi.fn(),
    openPath: vi.fn(),
    openScreen: vi.fn(),
  } satisfies WindowContextValue;
  renderWithProviders(
    <WindowContext value={context}>
      <GroupTabContext
        value={{
          close: () => {},
          id: "tab-right",
          isShown: true,
          showPage: () => {},
          step: () => {},
          versionsOf: undefined,
        }}
      >
        <LinkSurface>
          <a href="file:///Users/mac-user/notes.md">the link</a>
        </LinkSurface>
      </GroupTabContext>
    </WindowContext>,
  );
  fireEvent(
    screen.getByText("the link"),
    new MouseEvent("auxclick", { bubbles: true, button: 1 }),
  );
  expect(context.openScreen).toHaveBeenCalledWith(
    fileHref("/Users/mac-user/notes.md"),
    { from: { kind: "tab", tab: "tab-right" }, gesture: "background" },
  );
});
