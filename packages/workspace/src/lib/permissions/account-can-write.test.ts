import { chmodSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  accountCanWrite,
  isMacosPrivate,
  macosRefusesUnasked,
} from "./account-can-write";

// Folders macOS's privacy protection refuses, which no fixture can make.
const refused = vi.hoisted(() => new Set<string>());
vi.mock(import("node:fs"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    accessSync: (at, mode) => {
      if (refused.has(String(at))) {
        throw Object.assign(new Error("EPERM"), { code: "EPERM" });
      }
      original.accessSync(at, mode);
    },
  };
});

describe.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "accountCanWrite",
  () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "account-can-write-"));
    const locked = path.join(root, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o555);
    afterAll(() => {
      chmodSync(locked, 0o755);
      rmSync(root, { force: true, recursive: true });
    });

    it.each([
      ["a folder this account owns", path.join(root, "new", "file.txt"), true],
      ["a folder with no write bit", path.join(locked, "file.txt"), false],
      ["a missing path in it", path.join(locked, "a", "b.txt"), false],
      ["the system's own", "/usr/bin/zz", false],
      ["a pseudo folder", "/proc/self/zz", false],
    ])("%s", (_name, target, expected) => {
      expect(accountCanWrite(target)).toBe(expected);
    });

    // Only macOS's own refusal (EPERM) counts, which no fixture can make.
    it.each([
      ["Apple storage the app can read", "Library/Messages", 0o755],
      ["Apple storage its modes close", "Library/Mail", 0o000],
    ])("is not macOS's doing: %s", (_name, target, mode) => {
      const at = path.join(root, target);
      mkdirSync(at, { recursive: true });
      chmodSync(at, mode);
      expect(isMacosPrivate(at)).toBe(false);
      chmodSync(at, 0o755);
    });

    it.runIf(process.platform === "darwin").each([
      ["a container on macOS 27", "Library/Containers/com.foo", "27.0.0", true],
      [
        "a container on macOS 26",
        "Library/Containers/com.foo",
        "25.6.0",
        false,
      ],
      [
        "a group on macOS 26",
        "Library/Group Containers/A.foo",
        "25.6.0",
        false,
      ],
      ["the Trash on macOS 26", ".Trash", "25.6.0", true],
    ])("refuses unasked: %s", (_name, target, release, expected) => {
      const at = path.join(root, target);
      mkdirSync(at, { recursive: true });
      refused.add(at);
      onTestFinished(() => {
        refused.delete(at);
      });
      expect(macosRefusesUnasked(at, release)).toBe(expected);
    });
  },
);
