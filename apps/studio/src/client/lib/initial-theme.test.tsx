import { afterEach, describe, expect, it } from "vitest";

import { applyThemeClass } from "./initial-theme";

const root = document.documentElement;

/** The changes to the root's class while `act` runs. */
function classChanges(act: () => void) {
  const observer = new MutationObserver(() => {});
  observer.observe(root, { attributeFilter: ["class"], attributes: true });
  act();
  const records = observer.takeRecords();
  observer.disconnect();
  return records.length;
}

describe("applyThemeClass", () => {
  afterEach(() => {
    root.className = "";
  });

  it("leaves the root's class untouched when it already names the theme", () => {
    root.className = "dark";
    expect(
      classChanges(() => {
        applyThemeClass("dark");
      }),
    ).toBe(0);
    expect(root.className).toBe("dark");
  });

  it("swaps the class when the theme changes", () => {
    root.className = "dark";
    applyThemeClass("light");
    expect(root.className).toBe("light");
  });
});
