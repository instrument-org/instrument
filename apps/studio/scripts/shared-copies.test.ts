import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchPinned } from "./shared-copies.ts";

const BYTES = Buffer.from("the release archive");
const HASH = createHash("sha256").update(BYTES).digest("hex");
const ASSET_URL = "https://releases.example/tool.tar.gz";

describe.skipIf(process.platform !== "darwin")("fetchPinned", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("downloads once, and again when the shared copy's bytes are not the pinned ones", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "shared-copies-"));
    vi.stubEnv("HOME", home);
    vi.stubEnv("CI", undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const download = vi.fn(async () => new Response(BYTES));
    vi.stubGlobal("fetch", download);

    await fetchPinned(ASSET_URL, HASH);
    await expect(fetchPinned(ASSET_URL, HASH)).resolves.toEqual(BYTES);
    expect(download).toHaveBeenCalledTimes(1);

    const copy = path.join(
      home,
      "Library/Caches/instrument-build/downloads",
      HASH,
    );
    writeFileSync(copy, "cut short");
    await expect(fetchPinned(ASSET_URL, HASH)).resolves.toEqual(BYTES);
    expect(download).toHaveBeenCalledTimes(2);
    expect(readFileSync(copy)).toEqual(BYTES);
  });
});
