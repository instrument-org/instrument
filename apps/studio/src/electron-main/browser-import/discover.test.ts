import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { IMPORTABLE_BROWSERS, dataFolder } from "./browsers";
import { chooseBrowser, installedBrowsers } from "./discover";

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

/** A home folder with the files given, by path under it. */
function homeWith(files: string[]): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  made.push(home);
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.writeFileSync(path.join(home, file), "{}");
  }
  return home;
}

const noMacApps = () => Promise.resolve(new Set<string>());
const ids = (browsers: readonly { id: string }[]) =>
  browsers.map((browser) => browser.id);

describe("installedBrowsers", () => {
  it.each([
    {
      expected: ["chrome", "edge"],
      files: [
        ".config/google-chrome/Default/Bookmarks",
        ".config/microsoft-edge/Profile 3/Bookmarks",
        // A profile with no bookmarks file yet.
        ".config/vivaldi/Default/Preferences",
        // What a password manager writes for a browser that isn't there.
        ".config/BraveSoftware/Brave-Browser/NativeMessagingHosts/com.example.json",
        // A folder that isn't a profile.
        ".config/chromium/System Profile/Bookmarks",
      ],
      platform: "linux",
      version: "6.8.0",
    },
    {
      expected: ["chrome"],
      files: [
        "Library/Application Support/Google/Chrome/Default/Bookmarks",
        "Library/Application Support/Microsoft Edge/NativeMessagingHosts/a.json",
      ],
      platform: "darwin",
      version: "26.6",
    },
  ] as const)(
    "finds browsers with a profile with bookmarks on $platform $version",
    async ({ expected, files, platform, version }) => {
      const home = homeWith([...files]);
      expect(
        ids(
          await installedBrowsers(IMPORTABLE_BROWSERS, {
            installedMacApps: noMacApps,
            system: { env: {}, home, platform, version },
          }),
        ),
      ).toEqual(expected);
    },
  );

  it("on macOS 27 asks for the app and stats Local State, reading nothing in the folder", async () => {
    const home = "/home-of-mac-user";
    const chrome = dataFolder(IMPORTABLE_BROWSERS[0], {
      env: {},
      home,
      platform: "darwin",
    });
    const stat = vi.fn((file: string) =>
      file === path.join(chrome ?? "", "Local State")
        ? Promise.resolve({ isFile: () => true })
        : Promise.reject(new Error("ENOENT")),
    );
    const readdir = vi.fn(() => Promise.reject(new Error("EPERM")));
    const installedMacApps = vi.fn(() =>
      // Brave is installed with no Local State, Edge has neither.
      Promise.resolve(new Set(["com.google.Chrome", "com.brave.Browser"])),
    );
    const found = await installedBrowsers(IMPORTABLE_BROWSERS, {
      files: { readdir, stat },
      installedMacApps,
      system: { env: {}, home, platform: "darwin", version: "27.0.1" },
    });
    expect(ids(found)).toEqual(["chrome"]);
    expect(readdir).not.toHaveBeenCalled();
    expect(
      stat.mock.calls.every(([file]) => file.endsWith("Local State")),
    ).toBe(true);
  });
});

describe("installedBrowsers for Safari", () => {
  it("asks only whether the app is there, on a macOS that guards no other browser", async () => {
    const files = {
      readdir: vi.fn(() => Promise.reject(new Error("ENOENT"))),
      stat: vi.fn(() => Promise.reject(new Error("EPERM"))),
    };
    const found = (apps: string[]) =>
      installedBrowsers(IMPORTABLE_BROWSERS, {
        files,
        installedMacApps: () => Promise.resolve(new Set(apps)),
        system: {
          env: {},
          home: "/home-of-mac-user",
          platform: "darwin",
          version: "15.8",
        },
      });
    expect(ids(await found(["com.apple.Safari"]))).toEqual(["safari"]);
    expect(await found([])).toEqual([]);
    expect(
      JSON.stringify([files.readdir.mock.calls, files.stat.mock.calls]),
    ).not.toContain("Safari");
  });
});

describe("chooseBrowser", () => {
  const installed = (...wanted: string[]) =>
    IMPORTABLE_BROWSERS.filter((browser) => wanted.includes(browser.id));

  it.each([
    { defaultName: "Microsoft Edge", expected: "edge" },
    { defaultName: "Safari", expected: "safari" },
    { defaultName: "Firefox", expected: "chrome" },
    { defaultName: null, expected: "chrome" },
  ])(
    "picks $expected when the default browser is $defaultName",
    ({ defaultName, expected }) => {
      expect(
        chooseBrowser(
          installed("brave", "chrome", "edge", "safari"),
          defaultName,
        )?.id,
      ).toBe(expected);
    },
  );

  it("picks the first in the table's order without Chrome", () => {
    expect(
      chooseBrowser(installed("safari", "vivaldi", "brave"), "Firefox")?.id,
    ).toBe("brave");
  });

  it("picks none where none is installed", () => {
    expect(chooseBrowser([], "Google Chrome")).toBeUndefined();
  });
});
