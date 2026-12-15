import { describe, expect, it } from "vitest";

import { resolveInPage, SHORTCUTS } from "./shortcuts";
import { WINDOW_MENU_SHORTCUTS, WINDOW_SHORTCUTS } from "./window-shortcuts";

/** Every chord a page with the keyboard does not get first, by who takes it. */
function keptFromPages(isMac: boolean) {
  const rows = [
    ...Object.values(WINDOW_SHORTCUTS),
    ...Object.values(WINDOW_MENU_SHORTCUTS),
    ...Object.values(SHORTCUTS),
  ];
  const kept: Record<string, string[]> = {};
  for (const { inPage, label } of rows) {
    const owner = resolveInPage(inPage, { isMac });
    if (owner !== "page") {
      (kept[owner] ??= []).push(label);
    }
  }
  for (const labels of Object.values(kept)) {
    labels.sort();
  }
  return kept;
}

describe("shortcuts kept from pages", () => {
  it("on a Mac", () => {
    expect(keptFromPages(true)).toMatchInlineSnapshot(`
      {
        "app": [
          "All Tabs",
          "Close Split",
          "Close Tab",
          "Close Tab Group",
          "Close Window",
          "Focus Left Side",
          "Focus Right Side",
          "New Private Window",
          "New Tab",
          "New Tab Group",
          "New Tab in Split",
          "New Window",
          "Next Tab Group",
          "Previous Tab Group",
          "Reopen Closed Tab",
          "Settings…",
          "Tab Group 1 to 9",
        ],
        "app-always": [
          "Last Tab",
          "Quit",
          "Show Next Tab",
          "Show Previous Tab",
          "Tab 1 to 8",
        ],
        "app-passes-on": [
          "Command Menu",
        ],
        "page-then-app": [
          "Info",
          "Toggle Sidebar",
        ],
      }
    `);
  });

  it("elsewhere", () => {
    expect(keptFromPages(false)).toMatchInlineSnapshot(`
      {
        "app": [
          "All Tabs",
          "Close Tab",
          "Close Tab Group",
          "Close Window",
          "New Private Window",
          "New Tab",
          "New Tab Group",
          "New Window",
          "Reopen Closed Tab",
          "Settings…",
          "Tab Group 1 to 9",
        ],
        "app-always": [
          "Last Tab",
          "Quit",
          "Show Next Tab",
          "Show Previous Tab",
          "Tab 1 to 8",
        ],
        "app-passes-on": [
          "Command Menu",
        ],
        "page-then-app": [
          "Toggle Sidebar",
        ],
      }
    `);
  });
});
