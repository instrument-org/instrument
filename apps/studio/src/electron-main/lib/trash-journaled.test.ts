import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { FINDER_DELETE } from "./finder-trash";
import { TrashNoPermissionError } from "./mac-native";
import { trashAndLocate, trashJournaled } from "./trash-journaled";

// What the Mac's Trash calls and Finder answer, which a test sets.
const mac = vi.hoisted(() => ({
  finder: vi.fn<(at: string) => Promise<string>>(),
  native: vi.fn<(at: string) => Promise<null | string | undefined>>(),
  recycle: vi.fn<(at: string) => Promise<null | string | undefined>>(),
}));
vi.mock(import("./mac-native"), async (importOriginal) => ({
  ...(await importOriginal()),
  recycleItem: (at: string) => mac.recycle(at),
  trashItem: (at: string) => mac.native(at),
}));
vi.mock(import("./finder-trash"), async (importOriginal) => ({
  ...(await importOriginal()),
  trashWithFinder: (at: string) => mac.finder(at),
}));
const logged = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock(import("./electron-logger"), () => ({
  createScopedLogger: () => logged as never,
}));
vi.mock(import("electron"), () => ({
  shell: { trashItem: vi.fn() } as never,
}));

const ICLOUD_TRASH = "/Users/mac-user/Library/Mobile Documents/.Trash/a.md";

describe("trashAndLocate", () => {
  beforeEach(() => {
    mac.native.mockReset();
    mac.recycle.mockReset();
    mac.finder.mockReset();
    logged.warn.mockReset();
  });

  it("recycles through NSWorkspace when the Mac's own call refuses for want of permission, and answers where it landed", async () => {
    mac.native.mockRejectedValue(
      new TrashNoPermissionError(
        "“a.md” couldn’t be moved to the trash because you don’t have permission to access it.",
      ),
    );
    mac.recycle.mockResolvedValue(ICLOUD_TRASH);

    expect(await trashAndLocate("/Users/mac-user/Documents/a.md")).toEqual({
      inTrash: ICLOUD_TRASH,
    });
    expect(mac.finder).not.toHaveBeenCalled();
  });

  it("asks Finder only when NSWorkspace refuses too", async () => {
    const landed = "/Users/mac-user/Library/CloudStorage/Dropbox/.Trash/a.md";
    mac.native.mockRejectedValue(
      new TrashNoPermissionError("couldn’t be moved to the trash"),
    );
    mac.recycle.mockRejectedValue(
      new Error("You do not have permission to move the file to the trash."),
    );
    mac.finder.mockResolvedValue(landed);

    expect(
      await trashAndLocate("/Users/mac-user/Library/CloudStorage/Dropbox/a.md"),
    ).toEqual({ inTrash: landed });
  });

  it("leaves Finder alone where macOS may not ask the person", async () => {
    mac.native.mockRejectedValue(
      new TrashNoPermissionError("couldn’t be moved to the trash"),
    );
    mac.recycle.mockRejectedValue(new Error("refused"));

    await expect(
      trashAndLocate("/Users/mac-user/a.md", { mayPrompt: false }),
    ).rejects.toThrow("couldn’t be moved to the trash");
    expect(mac.finder).not.toHaveBeenCalled();
  });

  it("leaves NSWorkspace alone for any other refusal", async () => {
    mac.native.mockRejectedValue(new Error("The disk is full."));

    await expect(trashAndLocate("/Users/mac-user/a.md")).rejects.toThrow(
      "The disk is full.",
    );
    expect(mac.recycle).not.toHaveBeenCalled();
    expect(mac.finder).not.toHaveBeenCalled();
  });

  it("throws the first refusal when NSWorkspace and Finder refuse too, and logs both of theirs", async () => {
    mac.native.mockRejectedValue(
      new TrashNoPermissionError("couldn’t be moved to the trash"),
    );
    const recycleError = new Error(
      "You do not have permission to move the file to the trash.",
    );
    const finderError = new Error(
      "Not authorized to send Apple events to Finder. (-1743)",
    );
    mac.recycle.mockRejectedValue(recycleError);
    mac.finder.mockRejectedValue(finderError);

    await expect(trashAndLocate("/Users/mac-user/a.md")).rejects.toThrow(
      "couldn’t be moved to the trash",
    );
    expect(logged.warn.mock.calls.map(([, error]: unknown[]) => error)).toEqual(
      [recycleError, finderError],
    );
  });
});

describe("Finder's delete script", () => {
  // It compiles with a variable of this name, then fails with -1728 when run.
  it("has no variable named as a property of Finder's", () => {
    expect(FINDER_DELETE).not.toMatch(/\btarget\b/);
  });
});

describe("trashJournaled", () => {
  it("answers no way back where nobody says where a thing went", async () => {
    // Its Trash is looked in too, which is an empty home's here.
    const home = mkdtempSync(path.join(os.tmpdir(), "trash-journaled-"));
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    onTestFinished(() => {
      vi.unstubAllEnvs();
      rmSync(home, { force: true, recursive: true });
    });
    const file = path.join(home, "a.md");
    writeFileSync(file, "milk");
    mac.native.mockImplementation((at) => {
      rmSync(at);
      return Promise.resolve(null);
    });

    expect(await trashJournaled(file, { onlyById: true })).toBeNull();
  });
});

describe.runIf(process.platform === "darwin")("Finder's delete script", () => {
  // Compiling reads Finder's dictionary and sends it nothing, so no prompt.
  it("compiles", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "finder-delete-"));
    const source = path.join(dir, "delete.applescript");
    writeFileSync(source, FINDER_DELETE);
    await expect(
      promisify(execFile)("/usr/bin/osacompile", [
        "-o",
        path.join(dir, "delete.scpt"),
        source,
      ]),
    ).resolves.toBeDefined();
  });
});
