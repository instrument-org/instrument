import { type Menu } from "electron";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ Menu: {}, webContents: {} }));

const { menuBarRowsOf } = await import("./menu-bar");

/** A built menu's items as Electron gives them, as far as the rows read. */
function menu(items: Record<string, unknown>[]): Menu {
  // Only the fields `menuBarRowsOf` reads; a real `Menu` needs Electron.
  return {
    items: items.map((item, index) => ({
      accelerator: undefined,
      checked: false,
      commandId: index + 1,
      enabled: true,
      label: "",
      submenu: undefined,
      type: "normal",
      visible: true,
      ...item,
    })),
  } as unknown as Menu;
}

describe("the window's menu as rows for the bar a window draws", () => {
  it("leaves out hidden rows and the separators they strand, and keeps checks and submenus", () => {
    const rows = menuBarRowsOf(
      menu([
        {
          label: "&View",
          submenu: menu([
            { label: "Hide Sidebar", accelerator: "CmdOrCtrl+B" },
          ]),
        },
        { type: "separator" },
        { label: "Find Again", visible: false },
        { type: "separator" },
        { label: "Q3 hiring plan", type: "checkbox", checked: true },
        { label: "Merge All Windows", enabled: false },
        { type: "separator" },
      ]),
    );
    expect(
      rows.map((row) =>
        row.type === "separator"
          ? "---"
          : `${row.label} ${row.type}${row.checked ? " ✓" : ""}${row.enabled ? "" : " gray"}${row.accelerator ? ` ${row.accelerator}` : ""}${row.submenu ? ` [${row.submenu.length}]` : ""}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "&View submenu [1]",
        "---",
        "Q3 hiring plan checkbox ✓",
        "Merge All Windows normal gray",
      ]
    `);
  });
});
