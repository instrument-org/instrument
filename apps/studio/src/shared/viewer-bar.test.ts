import { describe, expect, it } from "vitest";

import { viewerKeyAccelerator } from "./viewer-bar";

describe("viewerKeyAccelerator", () => {
  it("reads Control as the one Control key off a Mac", () => {
    expect(viewerKeyAccelerator("ctrl+shift+z", "windows")).toBe(
      "CmdOrCtrl+Shift+Z",
    );
    expect(viewerKeyAccelerator("ctrl+shift+z", "mac")).toBe("Control+Shift+Z");
    expect(viewerKeyAccelerator("hyper+z", "mac")).toBeUndefined();
  });

  it("writes a key as the accelerator a tooltip draws", () => {
    expect(viewerKeyAccelerator("mod+shift+z", "mac")).toBe(
      "CmdOrCtrl+Shift+Z",
    );
    expect(viewerKeyAccelerator("alt+pagedown", "mac")).toBe("Alt+PageDown");
  });
});
