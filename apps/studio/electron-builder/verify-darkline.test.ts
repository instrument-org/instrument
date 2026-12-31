// land: every landing. It reads the skills' own workflow as text, which
// `vitest related` cannot trace to the change that breaks it, and a move of the
// registry's pin edits no file at all.
// turn end: apps/studio/electron-builder/darkline-release.ts
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { DARKLINE_VERSION, darklineProgram } from "./darkline-release";
import { verifyDarklineBinary } from "./verify-darkline";

// macOS checks a program the first time it runs, which takes a while for one
// this size in a new checkout.
vi.setConfig({ testTimeout: 60_000 });

/** What `darkline:download` vendored for this machine. */
const VENDORED = path.resolve(
  import.meta.dirname,
  "../resources/darkline",
  darklineProgram(process.platform),
);

function fakeProgram(bytes: Buffer, mode = 0o755) {
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), "darkline-verify-")),
    "darkline",
  );
  writeFileSync(file, bytes, { mode });
  return file;
}

describe("verifyDarklineBinary", () => {
  it("runs the vendored program, which is the pinned release", () => {
    expect(verifyDarklineBinary(VENDORED).version).toBe(
      `darkline ${DARKLINE_VERSION}`,
    );
  });

  it.skipIf(process.platform === "win32")(
    "throws when the program is another release",
    () => {
      const script = Buffer.alloc(10_000_001, "\n");
      script.write("#!/bin/sh\necho darkline 1.1.1\nexit\n");
      expect(() => verifyDarklineBinary(fakeProgram(script))).toThrow(
        /says it is darkline 1\.1\.1, not the pinned/,
      );
    },
  );

  it.skipIf(process.platform === "win32")(
    "throws when the program is not executable",
    () => {
      expect(() =>
        verifyDarklineBinary(fakeProgram(Buffer.alloc(10_000_001), 0o644), {
          execute: false,
        }),
      ).toThrow(/not executable/);
    },
  );

  it("throws when the program is too small to be complete, or missing", () => {
    const file = fakeProgram(Buffer.from("not a binary"));
    expect(() => verifyDarklineBinary(file, { execute: false })).toThrow(
      /expected a complete binary/,
    );
    expect(() =>
      verifyDarklineBinary(`${file}-missing`, { execute: false }),
    ).toThrow(/Run `pnpm/);
  });
});

describe("the bundled skills", () => {
  it("are tested against the Darkline the app ships", () => {
    const file = path.resolve(
      import.meta.dirname,
      "../../../registry/.github/workflows/ci.yml",
    );
    const behind =
      "where registry/ is empty or behind its pin, run `git submodule update --init registry`";
    expect(existsSync(file), `no skills workflow to read: ${behind}`).toBe(
      true,
    );
    const workflow = readFileSync(file, "utf8");
    const installed = [
      ...workflow.matchAll(/darkline\/releases\/download\/v([\d.]+)\//g),
    ].map((match) => match[1]);
    expect(
      installed,
      `the skills are tested against another Darkline: ${behind}`,
    ).toEqual([DARKLINE_VERSION]);
  });
});
