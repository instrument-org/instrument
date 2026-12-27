import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { cloneOrCopyFile, LEAST_CLONED_BYTES } from "./clone-or-copy-file";

const failing = vi.hoisted(() => ({ program: "" }));
vi.mock(import("node:child_process"), async (importOriginal) => {
  const original = await importOriginal();
  const execFile = (
    program: string,
    args: string[],
    done: (error: Error | null) => void,
  ) =>
    program === failing.program
      ? done(new Error("failed"))
      : original.execFile(program, args, done);
  // `as`: only the one way `cloneOrCopyFile` calls it.
  return { ...original, execFile: execFile as typeof original.execFile };
});

const dir = withTempDir("clone-or-copy-file");
const at = (name: string) => path.join(dir.path, name);
const attributesOf = (file: string) =>
  execFileSync("/usr/bin/xattr", [file])
    .toString()
    .split("\n")
    // macOS's own mark of the program that made a file, on every file.
    .filter((name) => name !== "" && name !== "com.apple.provenance");
const flagsOf = (file: string) =>
  execFileSync("/usr/bin/stat", ["-f", "%Sf", file]).toString().trim();

/** A file as a person's can be: read-only, locked, hidden, downloaded and old. */
function lockedDownload(): Buffer {
  const contents = Buffer.alloc(LEAST_CLONED_BYTES, "picture ");
  fs.writeFileSync(at("from"), contents);
  execFileSync("/usr/bin/xattr", [
    "-w",
    "com.apple.quarantine",
    "0083;0;Safari;",
    at("from"),
  ]);
  fs.utimesSync(at("from"), 1e9, 1e9);
  fs.chmodSync(at("from"), 0o444);
  execFileSync("/usr/bin/chflags", ["uchg,hidden", at("from")]);
  return contents;
}

describe.skipIf(process.platform !== "darwin")("cloneOrCopyFile", () => {
  it.each([
    { how: "cloned", program: "", when: "it clones" },
    {
      how: "copied",
      program: "/usr/bin/xattr",
      when: "the clone is made and can't be cleaned",
    },
  ])(
    "leaves the same file as Node's own copy when $when",
    async ({ how, program }) => {
      failing.program = program;
      const contents = lockedDownload();
      const startedAt = Date.now();
      try {
        expect(await cloneOrCopyFile(at("from"), at("to"))).toBe(how);
      } finally {
        execFileSync("/usr/bin/chflags", ["nouchg", at("from")]);
      }

      expect(fs.readFileSync(at("to")).equals(contents)).toBe(true);
      const { mode, mtimeMs } = fs.statSync(at("to"));
      expect(mode & 0o777).toBe(0o444);
      expect(mtimeMs).toBeGreaterThanOrEqual(startedAt - 1000);
      expect(attributesOf(at("to"))).toEqual([]);
      expect(flagsOf(at("to"))).toBe("-");
    },
  );
});
