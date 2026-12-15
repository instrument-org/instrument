import { describe, expect, it } from "vitest";

import {
  checkBarControls,
  viewerKeyAccelerator,
  viewerKeyChord,
} from "./viewer-bar";

describe("checkBarControls", () => {
  it("refuses keys the app or system keeps and keeps the control", () => {
    const answer = checkBarControls(
      [
        { id: "undo", key: "mod+z", kind: "button", label: "Undo" },
        { id: "tab", key: "mod+t", kind: "button", label: "New layer" },
        { id: "hide", key: "mod+h", kind: "button", label: "Hide" },
        {
          id: "tool",
          kind: "segmented",
          label: "Tool",
          options: [
            { key: "b", label: "Pencil", value: "pencil" },
            { key: "mod+1", label: "Eraser", value: "eraser" },
          ],
          value: "pencil",
        },
        { id: "grid", key: "B", kind: "toggle", label: "Grid", pressed: false },
      ],
      "mac",
    );
    expect(answer.refused).toMatchInlineSnapshot(`
      [
        {
          "id": "tab",
          "key": "mod+t",
          "reason": "key kept by the app or system",
        },
        {
          "id": "hide",
          "key": "mod+h",
          "reason": "key kept by the app or system",
        },
        {
          "id": "tool",
          "key": "mod+1",
          "reason": "key kept by the app or system",
        },
        {
          "id": "grid",
          "key": "B",
          "reason": "key already taken",
        },
      ]
    `);
    expect(answer.keys).toMatchInlineSnapshot(`
      [
        {
          "chord": "mod+z",
          "id": "undo",
        },
        {
          "chord": "b",
          "id": "tool",
          "value": "pencil",
        },
      ]
    `);
    expect(answer.controls.map((control) => control.id)).toEqual([
      "undo",
      "tab",
      "hide",
      "tool",
      "grid",
    ]);
  });

  it("leaves out a control named like the bar's own menu", () => {
    const answer = checkBarControls(
      [{ id: "x", kind: "button", label: "Default" }],
      "windows",
    );
    expect(answer.controls).toEqual([]);
    expect(answer.refused).toEqual([
      { id: "x", reason: "label used by the bar" },
    ]);
  });

  it("reads Control as the one Control key off a Mac", () => {
    expect(viewerKeyChord("ctrl+shift+z", "windows")).toBe("mod+shift+z");
    expect(viewerKeyChord("ctrl+shift+z", "mac")).toBe("ctrl+shift+z");
    expect(viewerKeyChord("hyper+z", "mac")).toBeUndefined();
  });

  it("writes a chord as the accelerator a tooltip draws", () => {
    expect(viewerKeyAccelerator("mod+shift+z")).toBe("CmdOrCtrl+Shift+Z");
    expect(viewerKeyAccelerator("alt+pagedown")).toBe("Alt+PageDown");
  });
});
