import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mainLog = vi.hoisted(() => ({ path: "" }));
vi.mock("./electron-logger", () => ({
  getMainLogFilePath: () => mainLog.path,
}));

import {
  clearLeftoverLockfile,
  noteLostLock,
} from "./single-instance-lockfile";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "lockfile-"));
  mainLog.path = path.join(dir, "main.log");
});
afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("clearLeftoverLockfile", () => {
  // Only Windows refuses to delete a read-only file, so this guards the
  // attribute clearing on the Windows run alone.
  it("removes a read-only leftover on Windows", () => {
    const file = path.join(dir, "lockfile");
    fs.writeFileSync(file, "");
    fs.chmodSync(file, 0o444);
    expect(clearLeftoverLockfile(dir, "win32")).toBe("cleared");
    expect(fs.existsSync(file)).toBe(false);
  });

  it("answers none with no lockfile", () => {
    expect(clearLeftoverLockfile(dir, "win32")).toBe("none");
  });

  it("leaves other systems' lock files alone", () => {
    const file = path.join(dir, "lockfile");
    fs.writeFileSync(file, "");
    expect(clearLeftoverLockfile(dir, "darwin")).toBe("none");
    expect(fs.existsSync(file)).toBe(true);
  });
});

describe("noteLostLock", () => {
  it("writes its line before returning", () => {
    noteLostLock({ kept: "EPERM" });
    expect(fs.readFileSync(mainLog.path, "utf8")).toMatch(
      /\[info\] Single-instance lock held elsewhere, so this launch exits; lockfile kept \(EPERM\)\n$/,
    );
  });
});
