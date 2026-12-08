import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type CloudService } from "../schemas/cloud-service";
import {
  keepOutOfSync,
  MAC_MARKS,
  SKIP_ATTRIBUTES,
  type SyncMarks,
} from "./dependency-folder-sync";

let project: string;
let modules: string;

beforeEach(() => {
  project = mkdtempSync(path.join(os.tmpdir(), "synced-project-"));
  modules = path.join(project, "node_modules");
});

afterEach(() => {
  rmSync(project, { force: true, recursive: true });
});

/** Marks kept in memory, for a project `service` syncs. */
function fakeMarks(service: CloudService | undefined, marked: string[] = []) {
  const held = new Set(marked);
  const marks: SyncMarks = {
    has: async (folder) => held.has(folder),
    mark: async (folder) => {
      held.add(folder);
    },
    serviceOf: async () => service,
  };
  return { held, marks };
}

function install() {
  mkdirSync(modules, { recursive: true });
  writeFileSync(path.join(modules, ".modules.yaml"), "");
}

describe("keepOutOfSync", () => {
  it("does nothing for a folder no service syncs", async () => {
    const { marks } = fakeMarks(undefined);
    expect(await keepOutOfSync(modules, { marks, mayWrite: true })).toBe(
      undefined,
    );
    expect(existsSync(modules)).toBe(false);
  });

  it("makes and marks a new folder before the install, and says so after", async () => {
    const { held, marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(held.has(modules)).toBe(true);
    install();
    expect(await kept?.finish()).toContain(
      "`node_modules` is kept out of iCloud Drive",
    );
  });

  it("marks an empty folder that is there", async () => {
    mkdirSync(modules);
    const { held, marks } = fakeMarks("dropbox");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(held.has(modules)).toBe(true);
    install();
    expect(await kept?.finish()).toContain("kept out of Dropbox");
  });

  it("never marks a folder that has files, and says how to keep it out", async () => {
    install();
    const { held, marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(await kept?.finish()).toContain("delete it and install again");
    expect(held.size).toBe(0);
  });

  it("says nothing more for a folder already kept out", async () => {
    install();
    const { marks } = fakeMarks("icloud-drive", [modules]);
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(await kept?.finish()).toBe("");
  });

  it("marks again a kept-out folder the install made anew", async () => {
    install();
    const { held, marks } = fakeMarks("icloud-drive", [modules]);
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    rmSync(modules, { recursive: true });
    held.delete(modules);
    install();
    await kept?.finish();
    expect(held.has(modules)).toBe(true);
  });

  it("takes away the folder it made when the install wrote nothing", async () => {
    const { marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(await kept?.finish()).toBe("");
    expect(existsSync(modules)).toBe(false);
  });

  it("makes nothing where the chat may not write, and says the folder uploads", async () => {
    const { held, marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: false });
    expect(existsSync(modules)).toBe(false);
    install();
    expect(await kept?.finish()).toContain("uploads with it");
    expect(held.size).toBe(0);
  });

  it("says the folder uploads for a service with nothing to mark", async () => {
    const { held, marks } = fakeMarks("onedrive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(existsSync(modules)).toBe(false);
    install();
    expect(await kept?.finish()).toContain(
      "OneDrive syncs this folder, so `node_modules` uploads with it",
    );
    expect(held.size).toBe(0);
  });

  it.runIf(process.platform === "darwin")(
    "sets the attribute iCloud skips a folder by",
    async () => {
      const kept = await keepOutOfSync(modules, {
        marks: { ...MAC_MARKS, serviceOf: async () => "icloud-drive" },
        mayWrite: true,
      });
      const attribute = SKIP_ATTRIBUTES["icloud-drive"] ?? "";
      expect(await MAC_MARKS.has(modules, attribute)).toBe(true);
      install();
      await kept?.finish();
    },
  );
});
