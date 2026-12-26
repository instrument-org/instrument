import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectedDataTools, verifyDataToolsDir } from "./verify-data-tools";

/** What `data-tools:download` vendored for this machine, if it ran. */
const VENDORED = path.resolve(import.meta.dirname, "../resources/data-tools");
const names = expectedDataTools(process.platform);

describe("verifyDataToolsDir", () => {
  it.skipIf(!existsSync(path.join(VENDORED, names[0] ?? "")))(
    "runs the vendored programs",
    () => {
      expect(verifyDataToolsDir(VENDORED, names)).toHaveLength(names.length);
    },
  );

  it("throws when a program is missing", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "data-tools-verify-"));
    writeFileSync(path.join(dir, "gawk.exe"), Buffer.alloc(300_000));
    writeFileSync(path.join(dir, "jq.exe"), Buffer.alloc(300_000));
    writeFileSync(path.join(dir, "sed.exe"), Buffer.alloc(300_000));
    expect(() =>
      verifyDataToolsDir(dir, expectedDataTools("win32"), { execute: false }),
    ).toThrow(/sqlite3\.exe not found/);
  });

  it("throws when a program is not executable", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "data-tools-verify-"));
    writeFileSync(path.join(dir, "jq"), Buffer.alloc(300_000), { mode: 0o644 });
    expect(() => verifyDataToolsDir(dir, ["jq"], { execute: false })).toThrow(
      /not executable/,
    );
  });
});
