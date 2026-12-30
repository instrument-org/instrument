import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const MODULE = path.join(
  import.meta.dirname,
  "../../../native/mac-helper/.build/bridge/instrument-mac.node",
);

/** The call as the module answers it, which `cloneFile` in mac-native.ts reads as true or false. */
async function cloneFile(from: string, to: string): Promise<boolean> {
  // `as`: a native module's exports are untyped.
  const mac = createRequire(import.meta.url)(MODULE) as {
    cloneFile: (from: string, to: string) => Promise<string>;
  };
  return (await mac.cloneFile(from, to)) === '{"cloned":true}';
}

const flagsOf = (file: string) =>
  execFileSync("/usr/bin/stat", ["-f", "%Sf", file], {
    encoding: "utf8",
  }).trim();

// The Mac's own module, where this checkout has built it.
describe.skipIf(process.platform !== "darwin" || !fs.existsSync(MODULE))(
  "cloneFile",
  () => {
    let dir: string;
    let from: string;
    let to: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), "clone-file-"));
      from = path.join(dir, "IMG_1.mov");
      to = path.join(dir, "copy.mov");
      fs.writeFileSync(from, "a video");
    });

    afterEach(() => {
      execFileSync("/usr/bin/chflags", ["-R", "nouchg", dir]);
      fs.rmSync(dir, { force: true, recursive: true });
    });

    it("leaves the original's lock, tags and date behind, and keeps its permissions", async () => {
      execFileSync("/usr/bin/xattr", ["-w", "com.example.tag", "red", from]);
      fs.utimesSync(from, 1000, 1000);
      fs.chmodSync(from, 0o440);
      execFileSync("/usr/bin/chflags", ["uchg,hidden", from]);

      expect(await cloneFile(from, to)).toBe(true);

      expect(fs.readFileSync(to, "utf8")).toBe("a video");
      const copy = fs.statSync(to);
      expect(copy.mode & 0o777).toBe(0o440);
      expect(copy.mtimeMs).toBeGreaterThan(1_000_000);
      expect(
        execFileSync("/usr/bin/xattr", [to], { encoding: "utf8" }),
      ).not.toContain("com.example.tag");
      expect(
        execFileSync("/usr/bin/stat", ["-f", "%Sf", to], { encoding: "utf8" }),
      ).toBe("-\n");
    });

    it("refuses a folder, a file the disk keeps compressed, a missing one and a name taken", async () => {
      fs.mkdirSync(path.join(dir, "folder"));
      expect(await cloneFile(path.join(dir, "folder"), to)).toBe(false);
      expect(await cloneFile(path.join(dir, "gone.mov"), to)).toBe(false);

      const compressed = path.join(dir, "unpacked", "long.txt");
      const archive = path.join(dir, "long.tar");
      fs.writeFileSync(path.join(dir, "long.txt"), "a".repeat(100_000));
      fs.mkdirSync(path.dirname(compressed));
      execFileSync("/usr/bin/tar", ["-cf", archive, "-C", dir, "long.txt"]);
      execFileSync("/usr/bin/tar", [
        "--hfsCompression",
        "-xf",
        archive,
        "-C",
        path.dirname(compressed),
      ]);
      expect(flagsOf(compressed)).toContain("compressed");
      expect(await cloneFile(compressed, to)).toBe(false);
      expect(fs.existsSync(to)).toBe(false);

      fs.writeFileSync(to, "already here");
      expect(await cloneFile(from, to)).toBe(false);
      expect(fs.readFileSync(to, "utf8")).toBe("already here");
    });
  },
);
