import { describe, expect, it } from "vitest";

import { type BrowserExtension } from "./browser-extensions";
import { extensionAppStanding, isStorePageOf } from "./extension-app";

const STORE_ID = "aeblfdkhhhdcdjpifhhbdiojplfjncoa";

const extension = {
  connection: null,
  description: "",
  desktopApp: { help: "https://support.1password.com/", name: "1Password" },
  enabled: true,
  icon: null,
  id: STORE_ID,
  name: "1Password",
  notWorking: null,
  optionsPage: null,
  pinned: true,
  stepsCardUp: false,
  unsupported: [],
  update: null,
  version: "8.12.48",
  withoutDesktopApp: false,
} satisfies BrowserExtension;

describe("extensionAppStanding", () => {
  it.each([
    ["not added, no store tab", undefined, undefined, "add"],
    ["not added, its store tab open", undefined, "tab-store", "store"],
    [
      "added while the store tab is still open",
      extension,
      "tab-store",
      "added",
    ],
    [
      "added, the desktop app refusing this browser",
      { ...extension, connection: "refused" as const },
      undefined,
      "connect",
    ],
    [
      "added, used without the refusing app",
      { ...extension, connection: "refused" as const, withoutDesktopApp: true },
      undefined,
      "added",
    ],
    [
      "added, the desktop app not installed",
      { ...extension, connection: "no-app" as const },
      undefined,
      "added",
    ],
  ])("%s", (_, added, storeTab, kind) => {
    expect(extensionAppStanding({ extension: added, storeTab }).kind).toBe(
      kind,
    );
  });
});

describe("isStorePageOf", () => {
  it.each([
    [`https://chromewebstore.google.com/detail/${STORE_ID}`, true],
    [
      `https://chromewebstore.google.com/detail/1password-%E2%80%93-password-mana/${STORE_ID}`,
      true,
    ],
    [
      `https://chromewebstore.google.com/detail/bitwarden/nngceckbapebfimnlniiiahkandclblb`,
      false,
    ],
    [`https://example.com/detail/${STORE_ID}`, false],
    [undefined, false],
  ])("%s is its store page: %s", (url, expected) => {
    expect(isStorePageOf(url, STORE_ID)).toBe(expected);
  });
});
