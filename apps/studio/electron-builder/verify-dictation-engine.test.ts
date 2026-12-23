import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  enginePackage,
  verifyDictationEngineDir,
  WINDOWS_ENGINE_LIBRARIES,
} from "./verify-dictation-engine";

function folderOf(names: string[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "engine-verify-"));
  for (const name of names) {
    writeFileSync(path.join(dir, name), "");
  }
  return dir;
}

describe("verifyDictationEngineDir", () => {
  // Only a Mac's package is as it ships: packaging leaves Vulkan out elsewhere.
  it.runIf(process.platform === "darwin")("loads the installed engine", () => {
    const engine = realpathSync(
      path.resolve(import.meta.dirname, "../node_modules/transcribe-cpp"),
    );
    expect(
      verifyDictationEngineDir(
        path.join(engine, "..", enginePackage(process.platform, process.arch)),
        process.platform,
      ),
    ).toContain("libtranscribe.dylib");
  });

  it("throws when the engine does not load", () => {
    expect(() =>
      verifyDictationEngineDir(
        folderOf(["libtranscribe.dylib", "libggml-cpu.dylib"]),
        "darwin",
      ),
    ).toThrow(/failed to load/);
  });

  it.each([
    [["libtranscribe.so"], "linux", /is not in/],
    [
      ["libggml-cpu-x64.so", "libggml-vulkan.so", "libtranscribe.so"],
      "linux",
      /Vulkan/,
    ],
    [[...WINDOWS_ENGINE_LIBRARIES, "ggml-cpu-zen9.dll"], "win32", /unsigned/],
  ])("refuses %s on %s", (names, platform, problem) => {
    expect(() =>
      verifyDictationEngineDir(folderOf(names), platform, { execute: false }),
    ).toThrow(problem);
  });
});
