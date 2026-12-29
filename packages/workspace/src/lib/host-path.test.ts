import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import {
  canonicalizeThroughMissing,
  hostPathWithin,
  insideAnyOf,
  namesStream,
  realHostPath,
  storedAccents,
  withoutShellEscapes,
  withoutTrailingDots,
} from "./host-path";

describe("withoutTrailingDots", () => {
  it.each([
    ["C:\\ws\\.instrument.\\chats", "C:\\ws\\.instrument\\chats"],
    ["C:\\ws\\.instrument \\chats", "C:\\ws\\.instrument\\chats"],
    ["C:\\ws\\.instrument. .", "C:\\ws\\.instrument"],
    ["C:/ws/.instrument../a.db", "C:/ws/.instrument/a.db"],
    ["C:\\ws\\..\\x", "C:\\ws\\..\\x"],
    ["C:\\ws\\...\\x", "C:\\ws\\...\\x"],
    ["C:\\ws\\a.b\\x", "C:\\ws\\a.b\\x"],
    ["C:\\ws\\.instrument", "C:\\ws\\.instrument"],
  ])("reads %s as Windows opens it, %s", (given, opened) => {
    expect(withoutTrailingDots(given, "win32")).toBe(opened);
  });

  it("keeps the name as given elsewhere", () => {
    expect(withoutTrailingDots("/ws/.instrument./a", "darwin")).toBe(
      "/ws/.instrument./a",
    );
  });
});

describe("namesStream", () => {
  it.each([
    [String.raw`C:\ws\.instrument::$INDEX_ALLOCATION\keys`, true],
    [String.raw`C:\ws\notes.txt:Zone.Identifier`, true],
    [String.raw`\\?\C:\ws\notes.txt:hidden`, true],
    [String.raw`C:\ws\notes.txt`, false],
    [String.raw`\\?\C:\ws\notes.txt`, false],
    [String.raw`\\server\share\notes.txt`, false],
  ])("reads %s on Windows as a stream: %s", (given, stream) => {
    expect(namesStream(given, "win32")).toBe(stream);
  });

  it("takes a colon elsewhere for part of a name", () => {
    expect(namesStream("/Users/sam/10:30 notes.txt", "darwin")).toBe(false);
  });
});

describe("withoutShellEscapes", () => {
  it.each([
    [String.raw`/a/Instrument Preview \(x\)/b`, "/a/Instrument Preview (x)/b"],
    [String.raw`/a/App\ Support/\[y\]`, "/a/App Support/[y]"],
    [String.raw`/a/back\\slash`, String.raw`/a/back\slash`],
    ["/a/plain", "/a/plain"],
  ])("reads %s as %s", (given, unescaped) => {
    expect(withoutShellEscapes(given, "darwin")).toBe(unescaped);
  });

  it("keeps a Windows path's backslashes", () => {
    expect(withoutShellEscapes(String.raw`C:\ws\(x)`, "win32")).toBe(
      String.raw`C:\ws\(x)`,
    );
  });
});

describe("realHostPath", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "real-host-path-")),
  );
  const target = path.join(root, "a", "b");
  fs.mkdirSync(target, { recursive: true });
  fs.symlinkSync(target, path.join(root, "link"));

  afterAll(() => {
    fs.rmSync(root, { force: true, recursive: true });
  });

  it.each([
    ["a folder", target, target],
    ["a link", path.join(root, "link"), target],
    [
      "a file not made yet through a link",
      path.join(root, "link", "new", "x"),
      path.join(target, "new", "x"),
    ],
    ["a path with steps up", path.join(target, "..", "b"), target],
  ])("follows %s to where it is", (_case, given, real) => {
    expect(realHostPath(given)).toBe(real);
  });

  it.runIf(process.platform === "darwin")(
    "takes a Mac path off the Data volume",
    () => {
      expect(realHostPath(`/System/Volumes/Data${target}`)).toBe(target);
    },
  );
});

describe.runIf(process.platform === "darwin")("storedAccents", () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "stored-accents-")),
  );
  const stored = path.join(root, "Cafe\u0301");
  fs.mkdirSync(path.join(stored, "Menus"), { recursive: true });

  afterAll(() => {
    fs.rmSync(root, { force: true, recursive: true });
  });

  it("spells an accented folder as the disk does, above one named in another case, which stays", () => {
    expect(storedAccents(path.join(root, "Caf\u00E9", "menus"))).toBe(
      path.join(stored, "menus"),
    );
  });
});

// The system's resolver is stood in for, as it answers on Windows, over a
// folder that is there by its short name; `windows-short-names.test.ts` asks
// a real disk.
describe.skipIf(process.platform === "win32")(
  "realHostPath on Windows, by what the system resolves",
  () => {
    const { platform } = process;
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "short-names-")),
    );
    const short = path.join(root, "INSTRU~1");
    fs.mkdirSync(short);

    afterEach(() => {
      Object.defineProperty(process, "platform", { value: platform });
      vi.restoreAllMocks();
    });

    afterAll(() => {
      fs.rmSync(root, { force: true, recursive: true });
    });

    const onWindows = (native: (given: string) => string) => {
      Object.defineProperty(process, "platform", { value: "win32" });
      vi.spyOn(fs.realpathSync, "native").mockImplementation((given) =>
        native(String(given)),
      );
    };
    const long = (given: string) => given.replace("INSTRU~1", ".instrument");

    it("keeps a mapped drive as spelled and writes the short name out", () => {
      onWindows((given) => `/server/share${long(given)}`);
      expect(realHostPath(path.join(short, "new"))).toBe(
        path.join(root, ".instrument", "new"),
      );
    });

    it.each([
      [
        "the system cannot resolve it",
        () => {
          throw Object.assign(new Error("EISDIR"), { code: "EISDIR" });
        },
      ],
      [
        "the names it answers lead elsewhere",
        (given: string) => `/volume${long(given)}/${given.length}`,
      ],
    ])("keeps a path as spelled where %s", (_case, native) => {
      onWindows(native);
      expect(canonicalizeThroughMissing(short)).toBe(short);
    });
  },
);

describe("insideAnyOf", () => {
  const root = path.resolve(path.sep, "Data", "App");
  it.each([
    root,
    path.join(root, "keys"),
    path.join(root.toLowerCase(), "keys"),
    `${root}-old`,
    path.dirname(root),
    path.join(root, "..", "Other"),
  ])("answers for %s as hostPathWithin does", (asked) => {
    for (const roots of [[root], [path.resolve(path.sep)]]) {
      expect(insideAnyOf(roots)(asked)).toBe(
        roots.some((each) => hostPathWithin(each, asked) !== null),
      );
    }
  });
});
