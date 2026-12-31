import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { verifySpeechDir } from "./verify-speech";

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

function packaged(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "verify-speech-"));
  mkdirSync(path.join(dir, "voices"));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const pinned = ["model.gguf", "voices/harper.safetensors"].map((name) => ({
  file: name,
  path: name,
  sha256: sha256(name),
  url: "",
}));

describe("verifySpeechDir", () => {
  it("takes a folder with every file as pinned", () => {
    const dir = packaged({
      "model.gguf": "model.gguf",
      "voices/harper.safetensors": "voices/harper.safetensors",
    });
    expect(verifySpeechDir(dir, pinned).count).toBe(2);
  });

  it("refuses a missing voice and a file cut short", () => {
    expect(() =>
      verifySpeechDir(packaged({ "model.gguf": "model.gguf" }), pinned),
    ).toThrow(/not found/);
    expect(() =>
      verifySpeechDir(
        packaged({
          "model.gguf": "model",
          "voices/harper.safetensors": "voices/harper.safetensors",
        }),
        pinned,
      ),
    ).toThrow(/not the file it is pinned to/);
  });
});
