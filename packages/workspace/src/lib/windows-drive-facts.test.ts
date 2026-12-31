import path from "node:path";
import { describe, expect, it } from "vitest";

import { currentUserText, fixedDriveLabel } from "./windows-drive-facts";

// koffi and its addon load, and a declaration that does not match Windows'
// crashes the run or answers nothing.
describe.runIf(process.platform === "win32")("what Windows says", () => {
  it("reads the label of the disk Windows is on, and none where there is no disk", () => {
    const { root } = path.parse(process.env.SystemRoot ?? "C:\\Windows");
    // Empty for a disk with no label.
    expect(fixedDriveLabel(root)).toBeTypeOf("string");
    expect(fixedDriveLabel("B:\\")).toBeUndefined();
  });

  it("reads a value of the person's registry, and none that isn't there", () => {
    expect(
      currentUserText("Control Panel\\International", "LocaleName"),
    ).toMatch(/^[a-z]{2,3}(-|$)/);
    expect(currentUserText("Software\\No Such Program", "None")).toBe(
      undefined,
    );
  });
});
