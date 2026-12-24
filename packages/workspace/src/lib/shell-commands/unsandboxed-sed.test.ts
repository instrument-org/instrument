import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { REVIEWED_SED, sedArgsOutside } from "./unsandboxed-sed";
import { classifyUnsandboxed } from "./unsandboxed-uutils";

const tierOf = (...argv: string[]) => classifyUnsandboxed("sed", argv).tier;

describe("sed scripts outside the sandbox", () => {
  it.each([
    "s/a/b/",
    "s/a/b/gI2p; s,/tmp/w,/x,",
    "5,10p",
    "$d",
    "/a/,/b/{s//X/;p}",
    "0,/x/I!d",
    "\\,^/usr,d",
    "2,+3{/^$/d;=}",
    "1~2d",
    ":a;N;$!ba;s/\\n/ /g",
    "y/abc/xyz/",
    "1!G;h;$!d",
    "/end/q5",
    "$!{n;x;t top\n}; # a comment that says w out",
    "1i\\\nfirst line\\\nw out\ns/a/b/",
    "2a one line; w out",
    "s/[/]w[]/]/x/",
    "s/[[:alpha:]/w]*/x/",
    "s/[[:a:]/]/x/",
    "s/a/one\\\ntwo/",
  ])("runs %j", (script) => {
    expect(tierOf("-n", script)).toBe("A");
  });

  it.each([
    "w out",
    "/x/w out",
    "s/a/b/w out",
    "s/a/b/g w out",
    "s/a/b/e",
    "s/a/b/gpe",
    "e id",
    "e",
    "r in",
    "0r in",
    "R in",
    "W out",
    "$!{p;r in\n}",
    // What only looks like a pattern, a text or a comment going on.
    "s/[/w out",
    "s/[a]/b/;w out",
    "s/[[:alpha:]]/b/w out",
    "s/[[.a.]/]/;w out",
    "s/[[:a::]/]/x/",
    "s/a\\/b/c/w out",
    "a text\nw out",
    "a text\\\\\nw out",
    "# note\nw out",
    "y/a/b/;w out",
    "1!w out",
    "}w out",
    ":a\nw out",
    // Prints the input's name, or lines as long as COLS says.
    "F",
    "l",
    "v 4.2",
    // Back-references in a pattern, and what the reader does not read.
    "s/\\(a\\)\\1/b/",
    "/\\(a\\)\\1/d",
    "s/\\cA/b/",
    "sxaxbx",
    "s/a",
    "s/a/b/\r",
    "a",
    "a\\",
    "a text\\",
    "p p",
  ])("leaves %j to the sandbox", (script) => {
    expect(tierOf(script)).toBe("sandbox");
    expect(tierOf("-e", script)).toBe("sandbox");
    expect(tierOf("-e", "p", `--expression=${script}`)).toBe("sandbox");
    expect(tierOf("-n", script, "notes.txt")).toBe("sandbox");
  });

  it.each([
    ["-i", "p", "notes.txt"],
    ["-ni", "p", "notes.txt"],
    ["-i.bak", "p", "notes.txt"],
    ["--in-place", "p", "notes.txt"],
    ["-f", "script.sed"],
    ["--file=script.sed"],
    ["--fil=script.sed"],
    ["-n"],
    ["--posix", "p"],
    ["--debug", "p"],
    ["--follow-symlinks", "p", "notes.txt"],
    ["p", "a.txt", "b.txt"],
    ["-e", "p", "a.txt", "b.txt"],
  ])("leaves %s %s %s to the sandbox", (...argv) => {
    expect(tierOf(...argv.filter((arg) => arg !== undefined))).toBe("sandbox");
  });

  it("takes the one file out of the arguments and leaves the script", () => {
    expect(classifyUnsandboxed("sed", ["-ne", "2p", "notes.txt"])).toEqual({
      argv: ["-ne", "2p"],
      fixup: "asStdin",
      operand: "notes.txt",
      tier: "B",
    });
    expect(classifyUnsandboxed("gsed", ["2q", "--", "notes.txt"])).toEqual({
      argv: ["2q", "--"],
      fixup: "asStdin",
      operand: "notes.txt",
      tier: "B",
    });
  });

  it("turns on sed's own sandbox before it compiles a script", () => {
    expect(sedArgsOutside(["-e", "p"], "darwin")).toEqual([
      "--sandbox",
      "-e",
      "p",
    ]);
    expect(sedArgsOutside(["p"], "win32")).toEqual(["--sandbox", "-b", "p"]);
  });
});

describe("REVIEWED_SED", () => {
  // The reader follows one release's sources, so a new one fails here until
  // someone has read `compile_program` in it against the reader.
  it("matches the sed download-data-tools.ts vendors", () => {
    const studio = path.resolve(
      import.meta.dirname,
      "../../../../../apps/studio",
    );
    const script = readFileSync(
      path.join(studio, "scripts/download-data-tools.ts"),
      "utf8",
    );
    const release = readFileSync(
      path.join(studio, "electron-builder/sed-release.ts"),
      "utf8",
    );
    const pinned = [
      ...script.matchAll(
        /asset: "sed-(\w+)-[\w-]+?(darwin|linux|windows)[\w.-]*",\s*hash:\s*"([0-9a-f]{64})"/g,
      ),
    ].map(([, arch = "", system = "", hash]) => [
      `${system === "windows" ? "win32" : system}-${arch === "aarch64" ? "arm64" : "x64"}`,
      hash,
    ]);
    expect(Object.fromEntries(pinned)).toEqual(REVIEWED_SED.hashes);
    expect(/SED_RELEASE = "([^"]+)"/.exec(release)?.[1]).toBe(
      REVIEWED_SED.release,
    );
  });
});
