import { formatAcceleratorFor } from "@/shared/format-accelerator";
import {
  SHORTCUT_GUIDE_ENTRIES,
  SHORTCUT_GUIDE_GROUPS,
} from "@/shared/shortcut-guide";
import { describe, expect, it } from "vitest";

import { matchShortcuts } from "./shortcut-search";

// Labels with the matched characters bracketed, so a ranking or highlight
// change reads directly.
const highlighted = (query: string) =>
  matchShortcuts(SHORTCUT_GUIDE_ENTRIES, query).map(
    ({ entry: { label }, labelRanges }) => {
      if (!labelRanges) {
        return label;
      }
      let out = "";
      let cursor = 0;
      for (let i = 0; i < labelRanges.length; i += 2) {
        const start = labelRanges[i] ?? 0;
        const end = labelRanges[i + 1] ?? 0;
        out += `${label.slice(cursor, start)}[${label.slice(start, end)}]`;
        cursor = end;
      }
      return out + label.slice(cursor);
    },
  );

describe("SHORTCUT_GUIDE_ENTRIES", () => {
  it("lists every chord the app window answers to, by group", () => {
    const lines = SHORTCUT_GUIDE_GROUPS.flatMap((group) =>
      SHORTCUT_GUIDE_ENTRIES.filter((entry) => entry.group === group)
        .toSorted((a, b) => a.label.localeCompare(b.label))
        .map(
          ({ accelerator, label }) =>
            `${group}: ${label}  ${formatAcceleratorFor({ accelerator, os: "mac" }).join("")}`,
        ),
    );
    expect(lines).toMatchInlineSnapshot(`
      [
        "General: Archive  ⌃⌘A",
        "General: Bookmark Manager  ⌥⌘B",
        "General: Choose Model  ⇧⌘M",
        "General: Close Window  ⌃⇧⌘W",
        "General: Command Menu  ⌘K",
        "General: Dictate  ⌃⇧D",
        "General: Find  ⌘F",
        "General: Find Next  ⌘G",
        "General: Find Previous  ⇧⌘G",
        "General: Keyboard Shortcuts  ⌘/",
        "General: Mark as Unread  ⇧⌘U",
        "General: New Tab Group  ⌘N",
        "General: New Window  ⇧⌘N",
        "General: Next Message  ↓",
        "General: Open Location…  ⌘L",
        "General: Paste as Text  ⇧⌘V",
        "General: Previous Message  ↑",
        "General: Quit  ⌘Q",
        "General: Search Chats  ⇧⌘F",
        "General: Settings…  ⌘,",
        "General: Show History  ⌘Y",
        "General: Stop Chat  Esc",
        "Tab Groups: All Tabs  ⇧⌘K",
        "Tab Groups: Close Tab Group  ⇧⌘W",
        "Tab Groups: Next Tab Group  ⌥⌘↓",
        "Tab Groups: Previous Tab Group  ⌥⌘↑",
        "Tab Groups: Tab Group 1 to 9  ⌃1…9",
        "Tab Groups: Toggle Sidebar  ⌘B",
        "Files: Back in Page  ←",
        "Files: Close Page Dialog  Esc",
        "Files: Fit Picture  ⌘0",
        "Files: Forward in Page  →",
        "Files: Info  ⌘I",
        "Files: Move Around Zoomed Picture  ↑↓←→",
        "Files: Scroll File  Space",
        "Files: Zoom In on Picture  ⌘+",
        "Files: Zoom Out of Picture  ⌘-",
        "Tabs: Close Split  ⌥⌘W",
        "Tabs: Close Tab  ⌘W",
        "Tabs: Focus Left Side  ⌥⌘←",
        "Tabs: Focus Right Side  ⌥⌘→",
        "Tabs: Last Tab  ⌘9",
        "Tabs: New Tab  ⌘T",
        "Tabs: New Tab in Split  ⌥⌘N",
        "Tabs: Reopen Closed Tab  ⇧⌘T",
        "Tabs: Search the Web from New Tab  ⌘↩",
        "Tabs: Show Next Tab  ⌃Tab",
        "Tabs: Show Previous Tab  ⌃⇧Tab",
        "Tabs: Tab 1 to 8  ⌘1…8",
        "Pages: Back  ⌘[",
        "Pages: Bookmark All Tabs…  ⇧⌘D",
        "Pages: Bookmark This Tab…  ⌘D",
        "Pages: Forward  ⌘]",
        "Pages: Hard Reload  ⇧⌘R",
        "Pages: Print…  ⌘P",
        "Pages: Reload Page  ⌘R",
        "Pages: Save Page As…  ⌘S",
        "Pages: View Page Source  ⌥⌘U",
        "View: Actual Size  ⌘0",
        "View: Toggle Full Screen  ⌃⌘F",
        "View: Toggle Side Panel  ⇧⌘B",
        "View: Zoom In  ⌘+",
        "View: Zoom Out  ⌘-",
        "Developer: Capture Window  ⇧⌘2",
        "Developer: Toggle Theme  ⇧⌘L",
      ]
    `);
  });

  it("gives every entry an id of its own", () => {
    const ids = SHORTCUT_GUIDE_ENTRIES.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("matchShortcuts", () => {
  it("keeps every shortcut, unhighlighted, for an empty query", () => {
    const matches = matchShortcuts(SHORTCUT_GUIDE_ENTRIES, "");
    expect(matches).toHaveLength(SHORTCUT_GUIDE_ENTRIES.length);
    expect(matches.every(({ labelRanges }) => labelRanges === null)).toBe(true);
  });

  it("highlights what the query matched in the label", () => {
    expect(highlighted("tab")).toMatchInlineSnapshot(`
      [
        "[Tab] 1 to 8",
        "[Tab] Group 1 to 9",
        "New [Tab] Group",
        "New [Tab]",
        "New [Tab] in Split",
        "Last [Tab]",
        "Next [Tab] Group",
        "Close [Tab] Group",
        "Close [Tab]",
        "Previous [Tab] Group",
        "Show Next [Tab]",
        "Bookmark This [Tab]…",
        "Reopen Closed [Tab]",
        "Show Previous [Tab]",
        "Toggle Sidebar",
        "Search the Web from New [Tab]",
        "All [Tab]s",
        "Close Split",
        "Bookmark All [Tab]s…",
        "Focus Left Side",
        "Focus Right Side",
      ]
    `);
  });

  it("matches on the group a shortcut belongs to", () => {
    expect(highlighted("developer")).toMatchInlineSnapshot(`
      [
        "Toggle Theme",
        "Capture Window",
      ]
    `);
  });

  it("returns nothing when the query matches nothing", () => {
    expect(highlighted("qqq")).toMatchInlineSnapshot(`[]`);
  });
});
