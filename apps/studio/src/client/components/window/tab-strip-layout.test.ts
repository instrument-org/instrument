import { describe, expect, it } from "vitest";
import { type TabSlot, tabStripLayout } from "./tab-strip-layout";

const open = (...keys: string[]): TabSlot[] =>
  keys.map((key) => ({ key, state: "open" }));
const boxes = (layout: ReturnType<typeof tabStripLayout>) =>
  layout.tabs.map(
    ({ density, key, left, width }) =>
      `${key} ${Math.round(left)}+${Math.round(width)} ${density}`,
  );

describe("tabStripLayout", () => {
  it("draws tabs whole in a row with no room measured", () => {
    const layout = tabStripLayout({
      room: 0,
      selectedKey: "a",
      slots: open("a", "b"),
    });
    expect(layout.scrolls).toBe(false);
    expect(boxes(layout)).toEqual(["a 0+240 full", "b 244+240 full"]);
  });

  it("caps tabs at 240px with room to spare", () => {
    const layout = tabStripLayout({
      room: 1000,
      selectedKey: "a",
      slots: open("a", "b"),
    });
    expect(boxes(layout)).toEqual(["a 0+240 full", "b 244+240 full"]);
    expect(layout.end).toBe(484);
    expect(layout.scrolls).toBe(false);
  });

  it("shares a crowded row equally while each still shows a name", () => {
    const layout = tabStripLayout({
      room: 412,
      selectedKey: "b",
      slots: open("a", "b", "c", "d"),
    });
    expect(boxes(layout)).toEqual([
      "a 0+100 full",
      "b 104+100 full",
      "c 208+100 full",
      "d 312+100 full",
    ]);
  });

  it("keeps the tab up wide enough for its name while the others narrow", () => {
    const layout = tabStripLayout({
      room: 228,
      selectedKey: "b",
      slots: open("a", "b", "c", "d"),
    });
    expect(boxes(layout)).toEqual([
      "a 0+45 icon",
      "b 49+80 full",
      "c 133+45 icon",
      "d 183+45 icon",
    ]);
  });

  it("scrolls icons with the tab up named once icons no longer fit", () => {
    const layout = tabStripLayout({
      room: 100,
      selectedKey: "c",
      slots: open("a", "b", "c", "d"),
    });
    expect(layout.scrolls).toBe(true);
    expect(boxes(layout)).toEqual([
      "a 0+32 icon",
      "b 36+32 icon",
      "c 72+100 full",
      "d 176+32 icon",
    ]);
  });

  it("gives a closing tab's room to the tabs staying, with the tabs after it closing up", () => {
    const layout = tabStripLayout({
      room: 412,
      selectedKey: "a",
      slots: [
        { key: "a", state: "open" },
        { key: "b", state: "closing" },
        { key: "c", state: "open" },
      ],
    });
    expect(boxes(layout)).toEqual([
      "a 0+204 full",
      "b 204+0 icon",
      "c 208+204 full",
    ]);
  });

  it("decides crowding from the tabs staying, not one on its way out", () => {
    // Five tabs would not fit as icons in 160px; four do.
    const layout = tabStripLayout({
      room: 160,
      selectedKey: "a",
      slots: [...open("a", "b", "c", "d"), { key: "e", state: "closing" }],
    });
    expect(layout.scrolls).toBe(false);
  });

  it("keeps every width through a close from under the pointer, then shares the row again", () => {
    const before = tabStripLayout({
      room: 412,
      selectedKey: "a",
      slots: open("a", "b", "c", "d"),
    });
    const closed = before.tabs[1];
    const heldRoom = before.end - (closed?.width ?? 0) - 4;
    const slots: TabSlot[] = [
      { key: "a", state: "open" },
      { key: "b", state: "closing" },
      { key: "c", state: "open" },
      { key: "d", state: "open" },
    ];
    expect(
      boxes(tabStripLayout({ heldRoom, room: 412, selectedKey: "a", slots })),
    ).toEqual([
      "a 0+100 full",
      "b 100+0 icon",
      "c 104+100 full",
      "d 208+100 full",
    ]);
    expect(
      boxes(tabStripLayout({ room: 412, selectedKey: "a", slots })),
    ).toEqual([
      "a 0+135 full",
      "b 135+0 icon",
      "c 139+135 full",
      "d 277+135 full",
    ]);
  });

  it("keeps the others' widths when the tab up is closed from under the pointer in a crowded row", () => {
    const before = tabStripLayout({
      room: 228,
      selectedKey: "b",
      slots: open("a", "b", "c", "d"),
    });
    const heldRoom = before.end - (before.tabs[0]?.width ?? 0) - 4;
    const layout = tabStripLayout({
      heldRoom,
      room: 228,
      selectedKey: "b",
      slots: [{ key: "a", state: "closing" }, ...open("b", "c", "d")],
    });
    expect(boxes(layout)).toEqual([
      "a 0+0 icon",
      "b 0+80 full",
      "c 84+45 icon",
      "d 133+45 icon",
    ]);
  });
});
