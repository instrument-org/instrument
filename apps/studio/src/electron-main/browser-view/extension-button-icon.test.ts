import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { buttonIconFor } from "./extension-button-icon";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "button-icon-"));
for (const name of [
  "light_bg-locked-32.png",
  "dark_bg-locked-32.png",
  "light_bg-only-32.png",
]) {
  fs.mkdirSync(path.join(dir, "icons"), { recursive: true });
  fs.writeFileSync(path.join(dir, "icons", name), "");
}
afterAll(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("buttonIconFor", () => {
  it.each([
    [
      "the dark picture on a dark toolbar",
      "/icons/light_bg-locked-32.png",
      true,
      "/icons/dark_bg-locked-32.png",
    ],
    [
      "the light picture on a light toolbar",
      "/icons/dark_bg-locked-32.png",
      false,
      "/icons/light_bg-locked-32.png",
    ],
    [
      "the extension's own where it already fits",
      "/icons/dark_bg-locked-32.png",
      true,
      undefined,
    ],
    [
      "the extension's own where it has no other",
      "/icons/light_bg-only-32.png",
      true,
      undefined,
    ],
    [
      "the extension's own for any other name",
      "/icons/icon-32.png",
      true,
      undefined,
    ],
  ])("draws %s", (_name, iconPath, dark, expected) => {
    expect(buttonIconFor(dir, iconPath, dark)).toBe(expected);
  });
});
