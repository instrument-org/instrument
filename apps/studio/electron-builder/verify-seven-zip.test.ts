import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectedSevenZip, verifySevenZipDir } from "./verify-seven-zip";

/** What `7zip:download` vendored for this machine, if it ran. */
const VENDORED = path.resolve(import.meta.dirname, "../resources/7zip");
const names = expectedSevenZip(process.platform);

describe("verifySevenZipDir", () => {
  it.skipIf(!existsSync(path.join(VENDORED, names[0] ?? "")))(
    "runs the vendored program",
    () => {
      expect(verifySevenZipDir(VENDORED, names)).toHaveLength(names.length);
    },
  );

  it("throws when the library is missing beside the program", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "7zip-verify-"));
    writeFileSync(path.join(dir, "7z.exe"), Buffer.alloc(300_000));
    expect(() =>
      verifySevenZipDir(dir, expectedSevenZip("win32"), { execute: false }),
    ).toThrow(/7z\.dll\. Run/);
  });

  it("throws when the program is not executable", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "7zip-verify-"));
    writeFileSync(path.join(dir, "7zz"), Buffer.alloc(300_000), {
      mode: 0o644,
    });
    expect(() => verifySevenZipDir(dir, ["7zz"], { execute: false })).toThrow(
      /not executable/,
    );
  });

  it("throws when the program is too small to be complete", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "7zip-verify-"));
    writeFileSync(path.join(dir, "7zz"), "not a binary");
    expect(() => verifySevenZipDir(dir, ["7zz"], { execute: false })).toThrow(
      /expected a complete binary/,
    );
  });
});
