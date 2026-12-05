import { describe, expect, it } from "vitest";

import { sidePanelRoomOf, splitOpensBesidePanel } from "./side-panel";

describe("splitOpensBesidePanel", () => {
  it.each([
    // A laptop with the sidebar out: the split keeps the panel's room by the
    // standing rule, but each side would get less than a lone page does.
    { keeps: false, room: 1210 },
    { keeps: false, room: 1543 },
    { keeps: true, room: 1544 },
    // A 2560 display with the sidebar out.
    { keeps: true, room: 2260 },
  ])("keeps a 264 panel in $room of room: $keeps", ({ keeps, room }) => {
    expect(splitOpensBesidePanel(room, 264)).toBe(keeps);
  });

  it("asks more of the room than a split that is already open", () => {
    expect(sidePanelRoomOf(1210, 264, 2)).toBe(true);
    expect(splitOpensBesidePanel(1210, 264)).toBe(false);
  });
});
