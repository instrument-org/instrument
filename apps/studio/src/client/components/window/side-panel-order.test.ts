import { describe, expect, it } from "vitest";

import {
  nearestPlace,
  PANEL_SECTIONS,
  panelOrderOf,
  withSectionMoved,
} from "./side-panel-order";

describe("panelOrderOf", () => {
  it("keeps the person's order, with a section it does not name after the one it follows by default", () => {
    expect(
      panelOrderOf(["files", "chats", "bookmarks", "web", "apps"]),
    ).toEqual([
      "files",
      "chats",
      "bookmarks",
      "web",
      "apps",
      "outsideLinks",
      "scheduled",
    ]);
  });

  it("shows every section once whatever was kept", () => {
    expect(panelOrderOf(["gone", "web", "web"]).toSorted()).toEqual(
      PANEL_SECTIONS.toSorted(),
    );
  });
});

describe("withSectionMoved", () => {
  it("puts a section in front of another, or last", () => {
    expect(
      withSectionMoved(["apps", "chats", "files"], "files", "apps"),
    ).toEqual(["files", "apps", "chats"]);
    expect(
      withSectionMoved(["apps", "chats", "files"], "apps", undefined),
    ).toEqual(["chats", "files", "apps"]);
  });
});

describe("nearestPlace", () => {
  it("passes a section once the held one's top is past its middle, however tall it is", () => {
    const heights = [40, 200];
    expect(nearestPlace(19, heights)).toBe(0);
    expect(nearestPlace(20, heights)).toBe(1);
    expect(nearestPlace(139, heights)).toBe(1);
    expect(nearestPlace(140, heights)).toBe(2);
  });
});
