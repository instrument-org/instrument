import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  compileCacheFolder,
  removeCompileCache,
  removeOtherBuildsCompileCache,
} from "./compile-cache";

let userData: string;

beforeEach(async () => {
  userData = await mkdtemp(path.join(os.tmpdir(), "compile-cache-"));
});

afterEach(async () => {
  await rm(userData, { force: true, recursive: true });
});

async function entry(...segments: string[]) {
  const file = path.join(userData, "Compile Cache", ...segments);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "compiled");
}

describe("removeOtherBuildsCompileCache", () => {
  it("keeps this build's folder and removes every other", async () => {
    await entry("2.1.0", "v24.22.2-arm64-aec97084-501", "000857e8");
    await entry("2.0.0", "v24.22.0-arm64-31bda926-501", "00476811");
    // What a build that kept no folder per version left behind.
    await entry("v24.21.0-arm64-8c6a5e03-501", "0051ba72");

    await removeOtherBuildsCompileCache(compileCacheFolder(userData, "2.1.0"));

    expect(await readdir(path.join(userData, "Compile Cache"))).toEqual([
      "2.1.0",
    ]);
    expect(
      await readdir(
        path.join(
          userData,
          "Compile Cache",
          "2.1.0",
          "v24.22.2-arm64-aec97084-501",
        ),
      ),
    ).toEqual(["000857e8"]);
  });

  it("does nothing where no cache was ever written", async () => {
    await expect(
      removeOtherBuildsCompileCache(compileCacheFolder(userData, "2.1.0")),
    ).resolves.toBeUndefined();
  });
});

describe("removeCompileCache", () => {
  it("removes every build's folder and leaves the rest of userData", async () => {
    await entry("2.1.0", "v24.22.2-x64-aec97084", "000857e8");
    await entry("v24.21.0-x64-8c6a5e03", "0051ba72");
    await writeFile(path.join(userData, "model-settings.json"), "{}");

    await removeCompileCache(userData);

    expect(await readdir(userData)).toEqual(["model-settings.json"]);
  });

  it("does nothing where no cache was ever written", async () => {
    await expect(removeCompileCache(userData)).resolves.toBeUndefined();
  });
});
