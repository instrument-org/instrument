import { describe, expect, it } from "vitest";

import {
  gutterPushesAt,
  keptSplitAt,
  gutterSettledAt,
  leftWidthAt,
  pushedRails,
  scrollToShow,
  shareAt,
  sideShare,
} from "./side-widths";

describe("leftWidthAt", () => {
  it.each([
    { share: 0.5, room: 1000, width: 500 },
    { share: 0.69, room: 1556, width: 1073.64 },
    // Kept in a wider window: the right side stops at its narrowest.
    { share: 0.8, room: 896, width: 576 },
    { share: 0.2, room: 896, width: 320 },
    // The row never lays out below two floors; before it is measured, nothing stands.
    { share: 0.69, room: 0, width: 0 },
  ])("lays out $share of $room as $width", ({ share, room, width }) => {
    expect(leftWidthAt(share, room)).toBeCloseTo(width);
  });
});

describe("sideShare", () => {
  it.each([
    { room: 500, chat: 250 },
    { room: 700, chat: 350 },
    { room: 908, chat: 360 },
    { room: 1180, chat: 412 },
    { room: 1264, chat: 496 },
    { room: 1700, chat: 500 },
    { room: 2500, chat: 500 },
  ])("gives a chat $chat of $room, on either side", ({ chat, room }) => {
    const left = sideShare({ chatSide: 0, room, share: undefined });
    const right = sideShare({ chatSide: 1, room, share: undefined });
    expect(left * room).toBeCloseTo(chat);
    expect((1 - right) * room).toBeCloseTo(chat);
  });

  it("keeps the person's share over the chat's width, the middle included", () => {
    expect(sideShare({ chatSide: 0, room: 2000, share: 0.5 })).toBe(0.5);
  });

  it("keeps a dragged side's width as the room changes, over the share", () => {
    const sideWidth = { at: 1 as const, width: 400 };
    for (const room of [1000, 1600]) {
      const left = sideShare({ chatSide: 0, room, share: 0.6, sideWidth });
      expect(room - leftWidthAt(left, room)).toBeCloseTo(400);
    }
  });

  it("stops a dragged side's width at half the room, so it never becomes the wider", () => {
    const sideWidth = { at: 0 as const, width: 600 };
    expect(sideShare({ chatSide: 0, room: 1000, share: 0.3, sideWidth })).toBe(
      0.5,
    );
  });

  it("splits evenly with no chat's side, or before the row is measured", () => {
    expect(
      sideShare({ chatSide: undefined, room: 2000, share: undefined }),
    ).toBe(0.5);
    expect(sideShare({ chatSide: 0, room: 0, share: undefined })).toBe(0.5);
  });
});

describe("keptSplitAt", () => {
  it.each([
    { share: 0.3, sideWidth: { at: 0, width: 600 } },
    { share: 0.75, sideWidth: { at: 1, width: 500 } },
    { share: 0.5, sideWidth: undefined },
  ])("keeps the narrower side of $share", ({ share, sideWidth }) => {
    expect(keptSplitAt(share, 2000)).toEqual({ share, sideWidth });
  });
});

describe("shareAt", () => {
  it.each([
    { width: 505, room: 1000, share: 0.5 },
    { width: 1300, room: 2000, share: 0.65 },
    { width: 900, room: 1000, share: 0.68 },
    { width: 100, room: 1000, share: 0.32 },
    { width: 300, room: 0, share: 0.5 },
  ])(
    "keeps $share for a gutter dragged to $width of $room",
    ({ width, room, share }) => {
      expect(shareAt(width, room)).toBeCloseTo(share);
    },
  );
});

describe("scrollToShow", () => {
  it.each([
    {
      name: "a side in view stays",
      start: 0,
      end: 440,
      scroll: 0,
      view: 600,
      to: 0,
    },
    {
      name: "a side past the right edge comes in",
      start: 448,
      end: 888,
      scroll: 0,
      view: 600,
      to: 288,
    },
    {
      name: "a side past the left edge comes in",
      start: 0,
      end: 440,
      scroll: 288,
      view: 600,
      to: 0,
    },
    {
      name: "a side wider than the view shows its start",
      start: 448,
      end: 888,
      scroll: 0,
      view: 300,
      to: 448,
    },
  ])("$name", ({ end, scroll, start, to, view }) => {
    expect(scrollToShow({ end, scroll, start, view })).toBe(to);
  });
});

describe("pushedRails", () => {
  // A row from 240 sharing 1000 at zoom 1: the left side stops at 560 and
  // pushes at 500, the right side stops at 920 and pushes at 980.
  const pushes = gutterPushesAt({
    leftRail: 320,
    rightRail: 264,
    room: 1000,
    rowLeft: 240,
    zoom: 1,
  });

  it("plays a drag left past the push and back", () => {
    let pushed = { left: false, right: false };
    const seen = [600, 560, 501, 500, 520, 559, 540, 560, 600].map((x) => {
      pushed = pushedRails(pushes, x, pushed);
      return `${x}:${pushed.left ? "shut" : "open"}`;
    });
    expect(seen).toMatchInlineSnapshot(`
      [
        "600:open",
        "560:open",
        "501:open",
        "500:shut",
        "520:shut",
        "559:shut",
        "540:shut",
        "560:open",
        "600:open",
      ]
    `);
  });

  it("plays a drag right past the push and back", () => {
    let pushed = { left: false, right: false };
    const seen = [900, 979, 980, 950, 921, 920].map((x) => {
      pushed = pushedRails(pushes, x, pushed);
      return `${x}:${pushed.right ? "shut" : "open"}`;
    });
    expect(seen).toMatchInlineSnapshot(`
      [
        "900:open",
        "979:open",
        "980:shut",
        "950:shut",
        "921:shut",
        "920:open",
      ]
    `);
  });

  it("pushes no rail that was shut at the press, nor in a row under two floors", () => {
    const leftOnly = gutterPushesAt({
      leftRail: 320,
      rightRail: undefined,
      room: 1000,
      rowLeft: 0,
      zoom: 1,
    });
    expect(pushedRails(leftOnly, 2000, { left: false, right: false })).toEqual({
      left: false,
      right: false,
    });
    const narrow = gutterPushesAt({
      leftRail: 320,
      rightRail: 264,
      room: 600,
      rowLeft: 0,
      zoom: 1,
    });
    expect(pushedRails(narrow, -1000, { left: false, right: false })).toEqual({
      left: false,
      right: false,
    });
  });

  it("measures the floor and the push in layout px at a zoom", () => {
    expect(
      gutterPushesAt({
        leftRail: 320,
        rightRail: undefined,
        room: 1000,
        rowLeft: 100,
        zoom: 2,
      }).left,
    ).toEqual({ push: 620, stop: 740, width: 320 });
  });
});

describe("gutterSettledAt", () => {
  const pushes = gutterPushesAt({
    leftRail: 320,
    rightRail: 264,
    room: 1000,
    rowLeft: 240,
    zoom: 1,
  });

  it.each([
    { x: 600, pushed: { left: false, right: false }, room: 1000, width: 360 },
    // The sidebar gone, the row starts 320 further left and gains its width.
    { x: 500, pushed: { left: true, right: false }, room: 1320, width: 580 },
    // The panel gone, the row starts where it did and gains its width.
    { x: 980, pushed: { left: false, right: true }, room: 1264, width: 740 },
  ])("measures $x against the settled row", ({ pushed, room, width, x }) => {
    expect(gutterSettledAt(pushes, x, pushed)).toEqual({ room, width });
  });
});
