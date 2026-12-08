import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { folderFingerprint } from "./folder-fingerprint";

const dir = withTempDir("folder-fingerprint");

afterEach(() => {
  vi.restoreAllMocks();
});

describe("folderFingerprint", () => {
  // A file with contents and no blocks on disk is how macOS shows one kept in
  // the cloud; a sparse file looks the same to `lstat`.
  it.runIf(process.platform === "darwin")(
    "goes by a file's size and time while its contents are only in the cloud",
    async () => {
      const file = path.join(dir.path, "SKILL.md");
      await fs.writeFile(file, "");
      await fs.truncate(file, 4096);
      const open = vi.spyOn(fs, "open");

      await folderFingerprint(dir.path);
      expect(open).not.toHaveBeenCalled();

      // Read once it has come down, with the same size and time.
      const { mtime } = await fs.stat(file);
      await fs.writeFile(file, "x".repeat(4096));
      await fs.utimes(file, mtime, mtime);
      await folderFingerprint(dir.path);
      expect(open).toHaveBeenCalled();
    },
  );
});
