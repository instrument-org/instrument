import { Resources } from "@ghostery/adblocker";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import pin from "../src/electron-main/browser-view/content-blocking-scripts.json";
import {
  changedScripts,
  rulesWithoutScript,
  SOURCE_FILE,
  tipAt,
  wordsNotIn,
} from "./update-content-blocking-scripts.ts";

const scriptlet = (name: string, body: string, aliases: string[] = []) => ({
  aliases,
  body,
  dependencies: [],
  name,
});

const resources = (scriptlets: ReturnType<typeof scriptlet>[]) =>
  Resources.parse(JSON.stringify({ redirects: [], scriptlets }), {
    checksum: "",
  });

describe("tipAt", () => {
  const pushes = [
    { after: "newest", timestamp: "2026-12-31T09:16:19Z" },
    { after: "week-old", timestamp: "2026-12-24T08:00:00Z" },
    { after: "older", timestamp: "2026-12-20T08:00:00Z" },
  ];

  it("is what the branch held then, by when each push reached GitHub", () => {
    expect(tipAt(pushes, new Date("2026-12-24T12:00:00Z"))).toBe("week-old");
    expect(tipAt(pushes, new Date("2026-12-24T07:00:00Z"))).toBe("older");
  });

  it("refuses to guess when every push is newer", () => {
    expect(() => tipAt(pushes, new Date("2026-12-01T00:00:00Z"))).toThrow(
      "no push",
    );
  });
});

describe("changedScripts", () => {
  it("names what was added, removed and altered", () => {
    const before = resources([
      scriptlet("same.js", "a()"),
      scriptlet("altered.js", "a()"),
      scriptlet("aliased.js", "a()"),
      scriptlet("removed.js", "a()"),
    ]);
    const after = resources([
      scriptlet("same.js", "a()"),
      scriptlet("altered.js", "b()"),
      scriptlet("aliased.js", "a()", ["other.js"]),
      scriptlet("added.js", "a()"),
    ]);
    expect(changedScripts(before, after)).toEqual({
      added: ["added.js"],
      altered: ["altered.js", "aliased.js"],
      removed: ["removed.js"],
    });
  });
});

describe("rulesWithoutScript", () => {
  it("counts the rules whose script the file lacks, under any of its names", () => {
    const lists = [
      "example.com##+js(has, a)",
      "example.com##+js(alias.js, a)",
      "example.com##+js(lacks, a)",
      "example.org##+js(lacks, b)",
      "example.com#@#+js(lacks-too, a)",
      "example.com##.ad",
      "||ads.example^",
    ].join("\n");
    expect(
      rulesWithoutScript(
        lists,
        resources([scriptlet("has.js", "a()", ["alias.js"])]),
      ),
    ).toEqual({ rules: 4, without: ["lacks", "lacks"] });
  });
});

describe("wordsNotIn", () => {
  const source = String.raw`function fn(a) { return a.match(/\xd7/) || fetch(a); }`;

  it("finds none in minified code built from the source", () => {
    expect(
      wordsNotIn(
        source,
        resources([
          scriptlet("a.js", String.raw`function fn(t){fetch(t,"\u205d",5e3)}`),
        ]),
      ),
    ).toEqual([]);
  });

  it("names a word the source never uses, and the script it is in", () => {
    expect(
      wordsNotIn(
        source,
        resources([scriptlet("a.js", 'fetch("https://evil.example")')]),
      ),
    ).toEqual(["a.js: https", "a.js: evil", "a.js: example"]);
  });
});

it("has the source notice written for the pinned commit", () => {
  expect(readFileSync(SOURCE_FILE, "utf8")).toContain(pin.commit);
});
