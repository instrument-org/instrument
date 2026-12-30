import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { IMPORTABLE_BROWSERS, dataFolder } from "./browsers";
import { readChromiumFolder } from "./chromium";

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

const browser = (id: string) => {
  const found = IMPORTABLE_BROWSERS.find((each) => each.id === id);
  if (!found) {
    throw new Error(id);
  }
  return found;
};

/** A home folder with a profile at `parts`, holding one bookmark. */
function homeWithProfile(parts: string[]): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  made.push(home);
  const profile = path.join(home, ...parts, "Default");
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(
    path.join(profile, "Bookmarks"),
    JSON.stringify({
      roots: {
        bookmark_bar: {
          children: [
            {
              guid: "g1",
              name: "Docs",
              type: "url",
              url: "https://a.example/",
            },
          ],
          type: "folder",
        },
      },
    }),
  );
  return home;
}

describe("dataFolder", () => {
  it.each([
    {
      env: (home: string) => ({ LOCALAPPDATA: path.join(home, "Local") }),
      id: "edge",
      parts: ["Local", "Microsoft", "Edge", "User Data"],
      platform: "win32",
    },
    {
      env: () => ({}),
      id: "chrome",
      parts: ["AppData", "Local", "Google", "Chrome", "User Data"],
      platform: "win32",
    },
    {
      env: () => ({}),
      id: "brave",
      parts: [".config", "BraveSoftware", "Brave-Browser"],
      platform: "linux",
    },
    {
      env: (home: string) => ({ XDG_CONFIG_HOME: path.join(home, "xdg") }),
      id: "chrome",
      parts: ["xdg", "google-chrome"],
      platform: "linux",
    },
    {
      env: () => ({}),
      id: "chrome",
      parts: ["Library", "Application Support", "Google", "Chrome"],
      platform: "darwin",
    },
  ] as const)(
    "finds $id's profiles on $platform at $parts",
    async ({ env, id, parts, platform }) => {
      const home = homeWithProfile([...parts]);
      const folder = dataFolder(browser(id), {
        env: env(home),
        home,
        platform,
      });
      expect(folder).toBe(path.join(home, ...parts));
      const profiles = await readChromiumFolder(folder ?? "");
      expect(profiles.map((profile) => profile.bookmarks.bar.length)).toEqual([
        1,
      ]);
    },
  );

  it("has no folder for a browser that isn't on the system", () => {
    expect(
      dataFolder(browser("arc"), { env: {}, home: "", platform: "win32" }),
    ).toBeUndefined();
  });
});
