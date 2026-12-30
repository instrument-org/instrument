import { type Os } from "@/shared/os-conventions";
import { SHORTCUT_GUIDE_ENTRIES } from "@/shared/shortcut-guide";
import { type ShortcutAccelerator } from "@/shared/shortcuts";
import { describe, expect, it } from "vitest";

import { formatAcceleratorFor } from "./format-accelerator";

const OSES: Os[] = ["mac", "windows", "linux"];

/** An accelerator as each system writes it, Mac / Windows / Linux. */
const written = (accelerator: ShortcutAccelerator) =>
  OSES.map((os) => formatAcceleratorFor({ accelerator, os }).join(" ")).join(
    "  /  ",
  );

// One row per accelerator, every system, so a mapping change shows up as one
// readable diff instead of a snapshot per case (inline snapshots and `it.each`
// share a call site and overwrite each other).
const everySystem = (accelerators: string[]) =>
  accelerators.map(
    (accelerator) => `${accelerator}  ->  ${written(accelerator)}`,
  );

describe("formatAcceleratorFor", () => {
  it("formats the accelerator shapes the table uses", () => {
    expect(
      everySystem([
        "CmdOrCtrl+T",
        "CmdOrCtrl+Shift+T",
        "Ctrl+Shift+Tab",
        "CmdOrCtrl+Plus",
        "CmdOrCtrl+-",
        "CmdOrCtrl+,",
        "CmdOrCtrl+1…8",
        "Alt+Left",
        "Super+K",
        "?",
        "F11",
      ]),
    ).toMatchInlineSnapshot(`
      [
        "CmdOrCtrl+T  ->  ⌘ T  /  Ctrl T  /  Ctrl T",
        "CmdOrCtrl+Shift+T  ->  ⇧ ⌘ T  /  Ctrl Shift T  /  Ctrl Shift T",
        "Ctrl+Shift+Tab  ->  ⌃ ⇧ Tab  /  Ctrl Shift Tab  /  Ctrl Shift Tab",
        "CmdOrCtrl+Plus  ->  ⌘ +  /  Ctrl +  /  Ctrl +",
        "CmdOrCtrl+-  ->  ⌘ -  /  Ctrl -  /  Ctrl -",
        "CmdOrCtrl+,  ->  ⌘ ,  /  Ctrl ,  /  Ctrl ,",
        "CmdOrCtrl+1…8  ->  ⌘ 1…8  /  Ctrl 1…8  /  Ctrl 1…8",
        "Alt+Left  ->  ⌥ ←  /  Alt ←  /  Alt ←",
        "Super+K  ->  ⌘ K  /  Win K  /  Super K",
        "?  ->  ?  /  ?  /  ?",
        "F11  ->  F11  /  F11  /  F11",
      ]
    `);
  });

  it("picks the platform's chord when the two differ", () => {
    const accelerator = { darwin: "Control+Command+F", default: "F11" };
    expect(formatAcceleratorFor({ accelerator, os: "mac" }))
      .toMatchInlineSnapshot(`
      [
        "⌃",
        "⌘",
        "F",
      ]
    `);
    expect(formatAcceleratorFor({ accelerator, os: "windows" }))
      .toMatchInlineSnapshot(`
      [
        "F11",
      ]
    `);
  });

  it("writes modifiers in the platform's canonical order", () => {
    expect(
      formatAcceleratorFor({
        accelerator: "Shift+Alt+CmdOrCtrl+Control+K",
        os: "mac",
      }),
    ).toMatchInlineSnapshot(`
      [
        "⌃",
        "⌥",
        "⇧",
        "⌘",
        "K",
      ]
    `);
  });

  // The shortcut guide's whole table, which is every chord the app window
  // answers to, as each system shows it.
  it("renders every shortcut in the guide", () => {
    expect(
      SHORTCUT_GUIDE_ENTRIES.map(
        ({ accelerator, id }) => `${id}: ${written(accelerator)}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "pasteAsText: ⇧ ⌘ V  /  Ctrl Shift V  /  Ctrl Shift V",
        "stopChat: Esc  /  Esc  /  Esc",
        "newTabSearch: ⌘ ↩  /  Ctrl Enter  /  Ctrl Enter",
        "previousMessage: ↑  /  ↑  /  ↑",
        "nextMessage: ↓  /  ↓  /  ↓",
        "pageForward: →  /  →  /  →",
        "pageBack: ←  /  ←  /  ←",
        "pageScroll: Space  /  Space  /  Space",
        "pageClose: Esc  /  Esc  /  Esc",
        "pictureZoomIn: ⌘ +  /  Ctrl =  /  Ctrl =",
        "pictureZoomOut: ⌘ -  /  Ctrl -  /  Ctrl -",
        "pictureFit: ⌘ 0  /  Ctrl 0  /  Ctrl 0",
        "picturePan: ↑↓←→  /  ↑↓←→  /  ↑↓←→",
        "archiveChat: ⌃ ⌘ A  /  Alt Shift A  /  Alt Shift A",
        "allTabs: ⇧ ⌘ A  /  Ctrl Shift A  /  Ctrl Shift A",
        "back: ⌘ [  /  Alt ←  /  Alt ←",
        "bookmarkAllTabs: ⇧ ⌘ D  /  Ctrl Shift D  /  Ctrl Shift D",
        "bookmarkTab: ⌘ D  /  Ctrl D  /  Ctrl D",
        "closeSplit: ⌥ ⌘ W  /  Alt Shift W  /  Alt Shift W",
        "closeGroup: ⇧ ⌘ W  /  Ctrl Shift W  /  Ctrl Shift W",
        "closeTab: ⌘ W  /  Ctrl W  /  Ctrl W",
        "fileInfo: ⌘ I  /  Alt Enter  /  Alt Enter",
        "chooseModel: ⇧ ⌘ M  /  Ctrl Shift M  /  Ctrl Shift M",
        "dictate: ⌃ ⇧ D  /  Ctrl Shift Space  /  Ctrl Shift Space",
        "commandMenu: ⌘ K  /  Ctrl K  /  Ctrl K",
        "findInPage: ⌘ F  /  Ctrl F  /  Ctrl F",
        "findNext: ⌘ G  /  Ctrl G  /  Ctrl G",
        "findPrevious: ⇧ ⌘ G  /  Ctrl Shift G  /  Ctrl Shift G",
        "focusLeftSide: ⌥ ⌘ ←  /  Alt Shift ←  /  Alt Shift ←",
        "focusRightSide: ⌥ ⌘ →  /  Alt Shift →  /  Alt Shift →",
        "forward: ⌘ ]  /  Alt →  /  Alt →",
        "hardReload: ⇧ ⌘ R  /  Ctrl Shift R  /  Ctrl Shift R",
        "markUnread: ⇧ ⌘ U  /  Alt Shift U  /  Alt Shift U",
        "newChat: ⌘ N  /  Ctrl N  /  Ctrl N",
        "newTab: ⌘ T  /  Ctrl T  /  Ctrl T",
        "newTabInSplit: ⌥ ⌘ N  /  Alt Shift N  /  Alt Shift N",
        "nextChat: ⌥ ⌘ ↓  /  Alt Shift ↓  /  Alt Shift ↓",
        "nextTab: ⌃ Tab  /  Ctrl Tab  /  Ctrl Tab",
        "previousChat: ⌥ ⌘ ↑  /  Alt Shift ↑  /  Alt Shift ↑",
        "previousTab: ⌃ ⇧ Tab  /  Ctrl Shift Tab  /  Ctrl Shift Tab",
        "openShortcutGuide: ⌘ /  /  Ctrl /  /  Ctrl /",
        "printPage: ⌘ P  /  Ctrl P  /  Ctrl P",
        "savePage: ⌘ S  /  Ctrl S  /  Ctrl S",
        "reloadPage: ⌘ R  /  Ctrl R  /  Ctrl R",
        "reopenTab: ⇧ ⌘ T  /  Ctrl Shift T  /  Ctrl Shift T",
        "search: ⌘ L  /  Ctrl L  /  Ctrl L",
        "searchChats: ⇧ ⌘ F  /  Ctrl Shift F  /  Ctrl Shift F",
        "showBookmarks: ⌥ ⌘ B  /  Ctrl Shift O  /  Ctrl Shift O",
        "showActivity: ⌘ Y  /  Ctrl H  /  Ctrl H",
        "toggleSidebar: ⌘ B  /  Ctrl B  /  Ctrl B",
        "viewSource: ⌥ ⌘ U  /  Ctrl U  /  Ctrl U",
        "toggleSidePanel: ⇧ ⌘ B  /  Ctrl Shift B  /  Ctrl Shift B",
        "actualSize: ⌘ 0  /  Ctrl 0  /  Ctrl 0",
        "closeWindow: ⌃ ⇧ ⌘ W  /  Alt F4  /  Alt F4",
        "groupByPlace: ⌃ 1…9  /  Alt 1…9  /  Alt 1…9",
        "lastTab: ⌘ 9  /  Ctrl 9  /  Ctrl 9",
        "newWindow: ⇧ ⌘ N  /  Ctrl Shift N  /  Ctrl Shift N",
        "quit: ⌘ Q  /  Ctrl Q  /  Ctrl Q",
        "tabByPlace: ⌘ 1…8  /  Ctrl 1…8  /  Ctrl 1…8",
        "toggleFullScreen: ⌃ ⌘ F  /  F11  /  F11",
        "zoomIn: ⌘ +  /  Ctrl =  /  Ctrl =",
        "zoomOut: ⌘ -  /  Ctrl -  /  Ctrl -",
        "captureWindow: ⇧ ⌘ 2  /  Ctrl Shift 2  /  Ctrl Shift 2",
        "settings: ⌘ ,  /  Ctrl ,  /  Ctrl ,",
        "toggleTheme: ⇧ ⌘ L  /  Ctrl Shift L  /  Ctrl Shift L",
      ]
    `);
  });

  // The product guide writes one column for both, so a chord that differs
  // between them has to change how it is written there first.
  it("writes every guide chord alike on Windows and Linux", () => {
    const differ = SHORTCUT_GUIDE_ENTRIES.filter(
      ({ accelerator }) =>
        formatAcceleratorFor({ accelerator, os: "windows" }).join("+") !==
        formatAcceleratorFor({ accelerator, os: "linux" }).join("+"),
    );
    expect(differ).toEqual([]);
  });
});
