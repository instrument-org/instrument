import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { replaceTextFile, rewriteFile, rewriteFileSync } from "./rewrite-file";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rewrite-file-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("rewriteFileSync", () => {
  it("builds the file from what it holds, and leaves no temp file", () => {
    const file = path.join(dir, "nested", "NOTE.md");
    rewriteFileSync(file, (current) => `${current ?? "none"}|first`);
    rewriteFileSync(file, (current) => `${current ?? "none"}|second`);

    expect(fs.readFileSync(file, "utf8")).toBe("none|first|second");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["NOTE.md"]);
  });

  it("never writes through a link left at its temp name", () => {
    const file = path.join(dir, "AGENTS.md");
    const elsewhere = path.join(dir, "elsewhere");
    fs.writeFileSync(elsewhere, "kept");
    fs.symlinkSync(
      elsewhere,
      path.join(dir, `.~AGENTS.md.${process.pid.toString()}.tmp`),
    );

    rewriteFileSync(file, () => "written");

    expect(fs.readFileSync(elsewhere, "utf8")).toBe("kept");
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe("written");
  });

  it("builds again from the newer text when the file changes under it", () => {
    const file = path.join(dir, "AGENTS.md");
    fs.writeFileSync(file, "color: red\nold body");
    const seen: (string | undefined)[] = [];

    rewriteFileSync(file, (current) => {
      seen.push(current);
      if (seen.length === 1) {
        // Someone else saves while this write is being built.
        fs.writeFileSync(file, "color: red\nbody edited meanwhile");
      }
      return (current ?? "").replace("red", "blue");
    });

    expect(seen).toEqual([
      "color: red\nold body",
      "color: red\nbody edited meanwhile",
    ]);
    expect(fs.readFileSync(file, "utf8")).toBe(
      "color: blue\nbody edited meanwhile",
    );
  });

  it("writes its last build when the file keeps changing", () => {
    const file = path.join(dir, "busy.md");
    let builds = 0;

    rewriteFileSync(file, () => {
      builds += 1;
      fs.writeFileSync(file, `someone else ${builds.toString()}`);
      return `mine ${builds.toString()}`;
    });

    expect(builds).toBe(3);
    expect(fs.readFileSync(file, "utf8")).toBe("mine 3");
  });

  it("leaves the file as it was when building the write throws", () => {
    const file = path.join(dir, "kept.md");
    fs.writeFileSync(file, "kept");

    expect(() =>
      rewriteFileSync(file, () => {
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(fs.readdirSync(dir)).toEqual(["kept.md"]);
    expect(fs.readFileSync(file, "utf8")).toBe("kept");
  });
});

describe("rewriteFile", () => {
  it("waits out a program holding the file, and builds from what it holds by then", async () => {
    const file = path.join(dir, "note.md");
    fs.writeFileSync(file, "old");
    // Held as a sync client would: the tests refuse a rename over an open
    // database everywhere, as Windows does over any open file.
    const holder = new DatabaseSync(file);
    const seen: (string | undefined)[] = [];

    const written = rewriteFile(file, (current) => {
      seen.push(current);
      return `${current}, then mine`;
    });
    fs.writeFileSync(file, "theirs");
    holder.close();
    await written;

    expect(seen).toEqual(["old", "theirs"]);
    expect(fs.readFileSync(file, "utf8")).toBe("theirs, then mine");
    expect(fs.readdirSync(dir)).toEqual(["note.md"]);
  });
});

describe("replaceTextFile", () => {
  it("leaves the file as it was when the disk fills partway, and no temp file", async () => {
    const file = path.join(dir, "AGENTS.md");
    fs.writeFileSync(file, "House rules");
    const write = fs.promises.writeFile;
    vi.spyOn(fs.promises, "writeFile").mockImplementation(
      async (at, _text, options) => {
        await write(at, "Hou", options);
        throw Object.assign(new Error("no space left on device"), {
          code: "ENOSPC",
        });
      },
    );

    await expect(replaceTextFile(file, "House rules, longer")).rejects.toThrow(
      "no space left",
    );

    expect(fs.readFileSync(file, "utf8")).toBe("House rules");
    expect(fs.readdirSync(dir)).toEqual(["AGENTS.md"]);
  });

  it.skipIf(process.platform === "win32")(
    "writes the file a link leads to, keeping the link and the file's permissions",
    async () => {
      const file = path.join(dir, "AGENTS.md");
      const link = path.join(dir, "CLAUDE.md");
      fs.writeFileSync(file, "House rules");
      fs.chmodSync(file, 0o640);
      fs.symlinkSync("AGENTS.md", link);

      await replaceTextFile(link, "New rules");

      expect(fs.readFileSync(file, "utf8")).toBe("New rules");
      expect(fs.readlinkSync(link)).toBe("AGENTS.md");
      expect(fs.statSync(file).mode & 0o777).toBe(0o640);
    },
  );
});
