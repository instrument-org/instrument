import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { REST_MS, type Span, type Steady, steadyPick } from "./drag/landing";
import {
  type DropCarry,
  PINNED_SLOT,
  sidebarDropAt,
  WELLS_SLOT,
} from "./sidebar-drop";

/** Where the list starts down the window: the sidebar's top row stands above it. */
const LIST_TOP = 40;

/**
 * The sidebar as `GroupSidebar` lays it out, at fixed heights: a pinned row,
 * the divider, New, two rows, and the empty list under them. In the list's
 * px, the items stand at pinned 0-52, divider 54-67, New 69-105, b 107-159,
 * c 161-213, and the empty list from 215.
 */
function layOut() {
  document.body.innerHTML = `
    <nav aria-label="Tab groups" style="position: fixed; left: 0; top: 0; width: 240px; height: 600px; display: flex; flex-direction: column;">
      <div style="height: ${LIST_TOP}px; flex-shrink: 0;"></div>
      <div data-group-list="" style="position: relative; display: flex; flex-direction: column; gap: 2px; flex: 1; min-height: 0; overflow-y: auto;">
        <div data-drop-item="row:chat-a" data-drop-group="chat-a" data-drop-section="pinned" style="height: 52px; flex-shrink: 0;"></div>
        <div data-drop-item=":divider" style="height: 13px; flex-shrink: 0;"></div>
        <div data-drop-item=":new" style="height: 36px; flex-shrink: 0;"></div>
        <div data-drop-item="row:draft:b" data-drop-group="draft:b" data-drop-section="rest" style="height: 52px; flex-shrink: 0;"></div>
        <div data-drop-item="row:draft:c" data-drop-group="draft:c" data-drop-section="rest" style="height: 52px; flex-shrink: 0;"></div>
        <div data-drop-empty="" style="flex: 1; min-height: 0;"></div>
      </div>
    </nav>
  `;
}

const TAB: DropCarry = { carries: "tab", from: undefined };

/** A point over the list, at a height in the list's own px. */
const at = (y: number) => [120, LIST_TOP + y] as const;

beforeEach(layOut);
afterEach(() => {
  document.body.innerHTML = "";
});

/** The line a tab lands at between items, `top` its middle in the list's px. */
const line = (
  before: string | undefined,
  top: number,
  place: {
    after?: string;
    before?: string;
    pinned?: boolean;
    project?: null | string;
  },
) => ({
  before,
  gap: 0,
  kind: "between",
  place: { pinned: false, project: null, ...place },
  top,
});

/** The pick of a pointer that has rested where it is. */
function rested(y: number, spans: readonly Span[]) {
  const { next } = steadyPick({ at: y, now: 0, spans });
  return steadyPick({ at: y, now: REST_MS, spans, was: next }).pick;
}

describe("a tab over the sidebar", () => {
  // Rows' middles: chat-a 26, New 87, draft:b 133, draft:c 187; the line
  // moves on 6px past each.
  it.each([
    [
      "a pinned row's top half",
      20,
      line("row:chat-a", -1, { before: "chat-a", pinned: true }),
    ],
    [
      "a pinned row, just past its middle",
      30,
      line("row:chat-a", -1, { before: "chat-a", pinned: true }),
    ],
    [
      "a pinned row's bottom edge",
      48,
      line(":divider", 53, { after: "chat-a", pinned: true }),
    ],
    [
      "the divider",
      60,
      line(":divider", 53, { after: "chat-a", pinned: true }),
    ],
    [
      "New's top half",
      80,
      line(":divider", 53, { after: "chat-a", pinned: true }),
    ],
    ["New's bottom half", 100, line("row:draft:b", 106, { before: "draft:b" })],
    ["a row's middle", 130, line("row:draft:b", 106, { before: "draft:b" })],
    [
      "a row's bottom half",
      150,
      line("row:draft:c", 160, { after: "draft:b", before: "draft:c" }),
    ],
    [
      "the gap between two rows",
      160,
      line("row:draft:c", 160, { after: "draft:b", before: "draft:c" }),
    ],
    [
      "the last row's bottom half",
      210,
      line(undefined, 214, { after: "draft:c" }),
    ],
    [
      "the empty list under the rows",
      400,
      line(undefined, 214, { after: "draft:c" }),
    ],
  ])("over %s lands at %j", (_, y, drop) => {
    expect(sidebarDropAt(...at(y), TAB)).toEqual({ drop, isOver: true });
  });

  it.each([
    ["a pinned row's middle", 26, { group: "chat-a", kind: "into" }],
    ["a row's middle", 133, { group: "draft:b", kind: "into" }],
    [
      "New's middle, which takes nothing",
      87,
      line(":divider", 53, { after: "chat-a", pinned: true }),
    ],
    [
      "a row, outside its middle 44%",
      145,
      line("row:draft:c", 160, { after: "draft:b", before: "draft:c" }),
    ],
  ])("rested on %s lands at %j", (_, y, drop) => {
    expect(sidebarDropAt(...at(y), { ...TAB, pick: rested })).toEqual({
      drop,
      isOver: true,
    });
  });

  it("keeps the line where it was until the pointer is 6px past a row's middle", () => {
    let was: Steady = {};
    const carry: DropCarry = {
      ...TAB,
      pick: (y, spans) => {
        const { next, pick } = steadyPick({ at: y, now: 0, spans, was });
        was = next;
        return pick;
      },
    };
    const below = line("row:draft:c", 160, {
      after: "draft:b",
      before: "draft:c",
    });
    expect(sidebarDropAt(...at(150), carry).drop).toEqual(below);
    expect(sidebarDropAt(...at(130), carry).drop).toEqual(below);
    expect(sidebarDropAt(...at(126), carry).drop).toEqual(
      line("row:draft:b", 106, { before: "draft:b" }),
    );
  });

  it("never goes into its own group's row, however long it rests there", () => {
    const own: DropCarry = { carries: "tab", from: "draft:b", pick: rested };
    expect(sidebarDropAt(...at(133), own)).toEqual({
      drop: line("row:draft:b", 106, { before: "draft:b" }),
      isOver: true,
    });
  });

  it("is over the sidebar but lands nowhere above the list", () => {
    expect(sidebarDropAt(120, 20, TAB)).toEqual({
      drop: undefined,
      isOver: true,
    });
  });

  it("is off the sidebar beside it", () => {
    expect(sidebarDropAt(400, LIST_TOP + 130, TAB)).toEqual({
      drop: undefined,
      isOver: false,
    });
  });
});

describe("a whole group over the sidebar", () => {
  const GROUP: DropCarry = { carries: "group", gap: 54 };

  it.each([
    [
      "at the top, among the pinned rows",
      0,
      {
        before: "row:chat-a",
        gap: 54,
        kind: "between",
        place: { before: "chat-a", pinned: true, project: null },
        top: 0,
      },
    ],
    [
      "under the pinned rows",
      56,
      {
        before: ":divider",
        gap: 54,
        kind: "between",
        place: { after: "chat-a", pinned: true, project: null },
        top: 54,
      },
    ],
    [
      "under New",
      100,
      {
        before: "row:draft:b",
        gap: 54,
        kind: "between",
        place: { before: "draft:b", pinned: false, project: null },
        top: 107,
      },
    ],
    [
      "between two rows",
      165,
      {
        before: "row:draft:c",
        gap: 54,
        kind: "between",
        place: {
          after: "draft:b",
          before: "draft:c",
          pinned: false,
          project: null,
        },
        top: 161,
      },
    ],
    [
      "at the end, over the empty list",
      400,
      {
        before: undefined,
        gap: 54,
        kind: "between",
        place: { after: "draft:c", pinned: false, project: null },
        top: 215,
      },
    ],
  ])("%s lands in the room nearest", (_, y, drop) => {
    expect(sidebarDropAt(...at(y), GROUP)).toEqual({
      drop,
      isOver: true,
    });
  });

  it.each([
    ["New's top half", 30, ":divider", { pinned: true, project: null }, 0],
    [
      "New's bottom half",
      40,
      "row:draft:b",
      { before: "draft:b", pinned: false, project: null },
      53,
    ],
  ])(
    "with nothing pinned, over %s, lands in the room nearest New's middle",
    (_, y, before, place, top) => {
      // The main list draws the line with nothing pinned: the line 0-13, New
      // 15-51, b 53-105.
      document.querySelector("[data-drop-item='row:chat-a']")?.remove();
      expect(sidebarDropAt(...at(y), GROUP)).toEqual({
        drop: { before, gap: 54, kind: "between", place, top },
        isOver: true,
      });
    },
  );

  it.each([
    ["its bottom edge, past it", 45, "pinned"],
    ["the line's bottom, nearer the first loose row", 60, "loose"],
  ])(
    "with nothing pinned and the empty pinned place shown, over %s, lands %s",
    (_, y, where) => {
      // The empty place 0-40, the line 42-55, New 57-93, b 95-147.
      const pinned = document.querySelector("[data-drop-item='row:chat-a']");
      const slot = document.createElement("div");
      slot.dataset.dropItem = PINNED_SLOT;
      slot.style.cssText = "height: 40px; flex-shrink: 0;";
      pinned?.replaceWith(slot);
      expect(sidebarDropAt(...at(y), GROUP).drop).toEqual(
        where === "pinned"
          ? {
              before: PINNED_SLOT,
              gap: 0,
              kind: "between",
              place: { pinned: true, project: null },
              top: 0,
            }
          : {
              before: "row:draft:b",
              gap: 54,
              kind: "between",
              place: { before: "draft:b", pinned: false, project: null },
              top: 95,
            },
      );
    },
  );

  it("takes no measure of a lifted row", () => {
    document
      .querySelector("[data-drop-item='row:draft:c']")
      ?.toggleAttribute("data-lifted", true);
    expect(sidebarDropAt(...at(400), GROUP)).toEqual({
      drop: {
        before: undefined,
        gap: 54,
        kind: "between",
        place: { after: "draft:b", pinned: false, project: null },
        top: 161,
      },
      isOver: true,
    });
  });
});

describe("a list with wells", () => {
  /**
   * The Projects heading, Travel's well open with one row, Garden's well
   * folded, a pinned row, the divider, New and a loose row. In the list's
   * px: heading 0-28, Travel's well 30-124 (its head 30-66, t1 68-120),
   * Garden's 126-166 (its head 126-162), pinned 168-220, divider 222-235,
   * New 237-273, x 275-327.
   */
  beforeEach(() => {
    const list = document.querySelector("[data-group-list]");
    if (list) {
      const well = (id: string, rows: string, folded: boolean) => `
        <div data-drop-item="well:${id}" data-project="${id}" data-well="${id}" style="position: relative; display: flex; flex-direction: column; gap: 2px; padding-bottom: 4px; flex-shrink: 0;">
          <div data-drop-item="head:${id}" data-well-head="" ${folded ? 'data-folded=""' : ""} style="height: 36px; flex-shrink: 0;"></div>
          ${rows}
        </div>`;
      list.innerHTML = `
        <div data-drop-item=":projects" style="height: 28px; flex-shrink: 0;"></div>
        ${well("travel", '<div data-drop-item="row:t1" data-drop-group="t1" data-drop-section="rest" style="height: 52px; flex-shrink: 0;"></div>', false)}
        ${well("garden", "", true)}
        <div data-drop-item="row:chat-a" data-drop-group="chat-a" data-drop-section="pinned" style="height: 52px; flex-shrink: 0;"></div>
        <div data-drop-item=":divider" style="height: 13px; flex-shrink: 0;"></div>
        <div data-drop-item=":new" style="height: 36px; flex-shrink: 0;"></div>
        <div data-drop-item="row:x" data-drop-group="x" data-drop-section="rest" style="height: 52px; flex-shrink: 0;"></div>
        <div data-drop-empty="" style="flex: 1; min-height: 0;"></div>
      `;
    }
  });

  // Marks' middles: Travel's head 48, t1 94, Garden's head 144, Garden's
  // bottom edge 166 (it takes no room), chat-a 194, New 255; the line moves
  // on 6px past each.
  it.each([
    ["the heading", 10, { pinned: false, project: "travel" }],
    [
      "a well's row's top half",
      80,
      { before: "t1", pinned: false, project: "travel" },
    ],
    [
      "a well's last row's bottom half",
      110,
      { after: "t1", pinned: false, project: "travel" },
    ],
    [
      "a folded well's head's bottom half",
      155,
      { pinned: false, project: "garden" },
    ],
    ["the last well's bottom edge", 166, { pinned: false, project: "garden" }],
    [
      "the pinned row just under the last well",
      175,
      { before: "chat-a", pinned: true, project: null },
    ],
    [
      "the pinned row's bottom half",
      210,
      { after: "chat-a", pinned: true, project: null },
    ],
    ["New's bottom half", 262, { before: "x", pinned: false, project: null }],
  ])("lands a tab over %s in that place", (_, y, place) => {
    expect(sidebarDropAt(...at(y), TAB).drop).toMatchObject({
      kind: "between",
      place,
    });
  });

  it("draws the line for the last well's end inside it, and for the first pinned row's top under it", () => {
    expect(sidebarDropAt(...at(160), TAB).drop).toEqual(
      line("row:chat-a", 163, { project: "garden" }),
    );
    expect(sidebarDropAt(...at(175), TAB).drop).toEqual(
      line("row:chat-a", 167, { before: "chat-a", pinned: true }),
    );
  });

  it("lands what is held over the Pinned heading among the pinned rows, never among the wells", () => {
    // The heading over chat-a: Garden's well ends at 166, the heading
    // stands at 168-196 and chat-a at 198-250.
    const heading = document.createElement("div");
    heading.dataset.dropItem = ":pinned";
    heading.style.cssText = "height: 28px; flex-shrink: 0;";
    document.querySelector('[data-drop-item="row:chat-a"]')?.before(heading);

    expect(sidebarDropAt(...at(185), TAB).drop).toMatchObject({
      kind: "between",
      place: { before: "chat-a", pinned: true, project: null },
    });
    expect(
      sidebarDropAt(...at(185), { carries: "group", gap: 54 }).drop,
    ).toMatchObject({
      before: "row:chat-a",
      kind: "between",
      place: { before: "chat-a", pinned: true, project: null },
      top: 198,
    });
    // Between the two wells, a group lands in the first, unpinned.
    expect(
      sidebarDropAt(...at(124), { carries: "group", gap: 54 }).drop,
    ).toMatchObject({
      kind: "between",
      place: { after: "t1", pinned: false, project: "travel" },
    });
  });

  describe("a well held", () => {
    const WELL: DropCarry = { carries: "well", gap: 42, hasGroups: true };
    const room = (
      before: string | undefined,
      place: { next: string | undefined; pinned: boolean },
      top: number,
    ) => ({ before, gap: 42, kind: "wellRoom", place, top });

    beforeEach(() => {
      const x = document.querySelector<HTMLElement>("[data-drop-item='row:x']");
      if (x) {
        x.dataset.looseItem = "x";
      }
    });

    it.each([
      [
        "the first well's top",
        20,
        room("well:travel", { next: "travel", pinned: true }, 30),
      ],
      [
        "the second well's top",
        130,
        room("well:garden", { next: "garden", pinned: true }, 126),
      ],
      [
        "the pinned row under the wells",
        180,
        room("row:chat-a", { next: undefined, pinned: true }, 168),
      ],
      [
        "New, nearer the row under it",
        250,
        room("row:x", { next: "x", pinned: false }, 275),
      ],
      [
        "the empty list",
        400,
        room(undefined, { next: undefined, pinned: false }, 329),
      ],
    ])("by its top edge over %s lands at %j", (_, y, drop) => {
      expect(sidebarDropAt(...at(y), WELL).drop).toEqual(drop);
    });

    it("keeps to the wells with no groups to stand for under New", () => {
      expect(
        sidebarDropAt(...at(400), { ...WELL, hasGroups: false }).drop,
      ).toEqual(room("row:chat-a", { next: undefined, pinned: true }, 168));
    });

    it("with none pinned, pins one over the empty well under Projects, ringing it", () => {
      // Projects 0-68 with the empty well 28-68, the line 70-83, New
      // 85-121, x 123-175.
      const list = document.querySelector("[data-group-list]");
      if (list) {
        list.innerHTML = `
          <div data-drop-item=":projects" style="flex-shrink: 0;">
            <div style="height: 28px;"></div>
            <div data-drop-item="${WELLS_SLOT}" style="height: 40px;"></div>
          </div>
          <div data-drop-item=":divider" style="height: 13px; flex-shrink: 0;"></div>
          <div data-drop-item=":new" style="height: 36px; flex-shrink: 0;"></div>
          <div data-drop-item="row:x" data-drop-group="x" data-drop-section="rest" data-loose-item="x" style="height: 52px; flex-shrink: 0;"></div>
        `;
      }
      expect(sidebarDropAt(...at(30), WELL).drop).toEqual({
        ...room(WELLS_SLOT, { next: undefined, pinned: true }, 28),
        gap: 0,
      });
      expect(sidebarDropAt(...at(100), WELL).drop).toEqual(
        room("row:x", { next: "x", pinned: false }, 123),
      );
    });
  });

  it("lands a tab rested on a folded well's head in that well", () => {
    expect(sidebarDropAt(...at(144), { ...TAB, pick: rested }).drop).toEqual({
      kind: "well",
      place: { pinned: false, project: "garden" },
      project: "garden",
    });
  });

  it("takes a tab rested on an open well's head nowhere but the gap", () => {
    expect(
      sidebarDropAt(...at(48), { ...TAB, pick: rested }).drop,
    ).toMatchObject({
      kind: "between",
    });
  });

  it.each([
    ["on a folded well's head", 140, { kind: "well", project: "garden" }],
    [
      "before a well's row",
      70,
      {
        before: "row:t1",
        kind: "between",
        place: { before: "t1", pinned: false, project: "travel" },
      },
    ],
    [
      "at a well's end",
      110,
      {
        before: "well:garden",
        kind: "between",
        place: { after: "t1", pinned: false, project: "travel" },
      },
    ],
    [
      "just under the last well, above the pinned rows",
      167,
      {
        before: "row:chat-a",
        kind: "between",
        place: { before: "chat-a", pinned: true, project: null },
        top: 168,
      },
    ],
    [
      "under the pinned rows",
      224,
      {
        before: ":divider",
        kind: "between",
        place: { after: "chat-a", pinned: true, project: null },
      },
    ],
    [
      "on the heading, at the first well's top",
      10,
      {
        before: "row:t1",
        kind: "between",
        place: { before: "t1", pinned: false, project: "travel" },
      },
    ],
    [
      "among the loose rows",
      290,
      { kind: "between", place: { pinned: false, project: null } },
    ],
    [
      "on the top of an open well's head",
      30,
      {
        before: "row:t1",
        kind: "between",
        place: { before: "t1", pinned: false, project: "travel" },
      },
    ],
  ])("lands a whole group %s there", (_, y, drop) => {
    expect(
      sidebarDropAt(...at(y), { carries: "group", gap: 54 }).drop,
    ).toMatchObject(drop);
  });
});
