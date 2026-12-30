import { applyBookmarkOpsAtom } from "@/client/bookmarks/store";
import { BookmarksPage } from "@/client/components/bookmarks/bookmarks-page";
import { renderWithDefaultStore } from "@/tests/render";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeAll, expect, it } from "vitest";

import { BookmarkContextMenu, BookmarksBarMenuContent } from "./bookmark-menu";
import { FolderEditor } from "./bookmark-editor";
import { FolderContextMenu } from "./bookmark-folders";
import { ContextMenu, ContextMenuTrigger } from "../ui/context-menu";
import { type ComponentProps, type ReactElement, useState } from "react";

import { WindowContext } from "./context";
import { RowSlotsContext } from "./row-slots";

const store = getDefaultStore();
// The rest is read only as something in a menu is opened, which nothing here does.
const appWindow = {} as ComponentProps<typeof WindowContext>["value"];
const slots = { field: null, menu: document.body, reload: null, tail: null };
const renderInWindow = (ui: ReactElement) =>
  renderWithDefaultStore(
    <WindowContext value={appWindow}>
      <RowSlotsContext value={slots}>{ui}</RowSlotsContext>
    </WindowContext>,
  );
const recipes = {
  id: "recipes",
  order: 0,
  title: "Recipes",
  url: "https://recipes.example/",
};
const trips = { id: "trips", order: 1, title: "Trips" };

beforeAll(() =>
  store.set(applyBookmarkOpsAtom, [
    { bookmark: recipes, type: "add" },
    { folder: trips, type: "addFolder" },
  ]),
);

/** The bar's three menus, each making a folder in the dialog the bar opens. */
function Menus() {
  const [isNaming, setNaming] = useState(false);
  const onNewFolder = () => {
    setNaming(true);
  };
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger>The bar</ContextMenuTrigger>
        <BookmarksBarMenuContent onNewFolder={onNewFolder} />
      </ContextMenu>
      <BookmarkContextMenu
        bookmark={recipes}
        onNewFolder={onNewFolder}
        open={() => undefined}
      >
        <button type="button">A bookmark</button>
      </BookmarkContextMenu>
      <FolderContextMenu
        folder={trips}
        onNewFolder={onNewFolder}
        onRename={() => undefined}
      >
        <button type="button">A folder</button>
      </FolderContextMenu>
      {isNaming && (
        <FolderEditor
          onClose={() => {
            setNaming(false);
          }}
        />
      )}
    </>
  );
}

const pick = async (item: string) => {
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
  await screen.findByRole("dialog");
  // The dialog and the menu each settle who has the keyboard on a timer.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};

const selectedWords = () => {
  const field = document.activeElement;
  return field instanceof HTMLInputElement
    ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0)
    : `nothing, the keyboard is on ${field?.getAttribute("role") ?? "the page"}`;
};

it.each(["The bar", "A bookmark", "A folder"])(
  "puts the keyboard in the new folder's name, selected, from the menu over: %s",
  async (over) => {
    renderInWindow(<Menus />);
    fireEvent.contextMenu(screen.getByText(over));
    await pick("New Folder…");
    expect(selectedWords()).toBe("New folder");
  },
);

it("puts the keyboard in the field of each dialog the Bookmarks page's menus open", async () => {
  renderInWindow(<BookmarksPage onSearch={() => undefined} q="" />);
  const pageMenu = () => {
    fireEvent.keyDown(screen.getByRole("button", { name: "More" }), {
      key: "Enter",
    });
  };
  const rowMenu = (name: string) => () => {
    fireEvent.contextMenu(screen.getByText(name));
  };
  const seen: string[] = [];
  for (const [openMenu, item] of [
    [pageMenu, "Add New Folder…"],
    [rowMenu("Recipes"), "Edit…"],
    [rowMenu("Trips"), "Rename…"],
  ] as const) {
    openMenu();
    await pick(item);
    seen.push(selectedWords());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  }
  expect(seen).toEqual(["New folder", "Recipes", "Trips"]);
});
