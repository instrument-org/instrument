import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type CloudService } from "../schemas/cloud-service";
import {
  HOST_MARKS,
  keepOutOfSync,
  markAttributes,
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
    available: true,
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
  it("marks a new folder where no service syncs, and says nothing", async () => {
    const { held, marks } = fakeMarks(undefined);
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(held.has(modules)).toBe(true);
    install();
    expect(await kept.finish()).toBe("");
  });

  it("makes and marks a new folder before the install, and says so after", async () => {
    const { held, marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(held.has(modules)).toBe(true);
    install();
    expect(await kept.finish()).toContain(
      "`node_modules` is kept out of iCloud Drive",
    );
  });

  it("marks an empty folder that is there", async () => {
    mkdirSync(modules);
    const { held, marks } = fakeMarks("dropbox");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(held.has(modules)).toBe(true);
    install();
    expect(await kept.finish()).toContain("kept out of Dropbox");
  });

  it("never marks a folder that has files, and says nothing of it", async () => {
    install();
    const { held, marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(await kept.finish()).toBe("");
    expect(held.size).toBe(0);
  });

  it("marks again a marked folder the install made anew", async () => {
    install();
    const { held, marks } = fakeMarks("icloud-drive", [modules]);
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    rmSync(modules, { recursive: true });
    held.delete(modules);
    install();
    expect(await kept.finish()).toBe("");
    expect(held.has(modules)).toBe(true);
  });

  it("takes away the folder it made when the install wrote nothing", async () => {
    const { marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    expect(await kept.finish()).toBe("");
    expect(existsSync(modules)).toBe(false);
  });

  it("makes nothing where the chat may not write, and says the folder uploads", async () => {
    const { held, marks } = fakeMarks("icloud-drive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: false });
    expect(existsSync(modules)).toBe(false);
    install();
    expect(await kept.finish()).toContain("can upload with it");
    expect(held.size).toBe(0);
  });

  it("says the folder can upload for a service no mark is known to keep it out of", async () => {
    const { marks } = fakeMarks("onedrive");
    const kept = await keepOutOfSync(modules, { marks, mayWrite: true });
    install();
    expect(await kept.finish()).toContain(
      "OneDrive syncs this folder, so `node_modules` can upload with it",
    );
  });

  it("makes nothing where there is no mark to set", async () => {
    const { marks } = fakeMarks("onedrive");
    await keepOutOfSync(modules, {
      marks: { ...marks, available: false },
      mayWrite: true,
    });
    expect(existsSync(modules)).toBe(false);
  });

  it.runIf(process.platform === "darwin")(
    "sets the attributes iCloud Drive and Dropbox skip a folder by",
    async () => {
      const kept = await keepOutOfSync(modules, {
        marks: { ...HOST_MARKS, serviceOf: async () => undefined },
        mayWrite: true,
      });
      for (const attribute of markAttributes()) {
        expect(
          execFileSync("/usr/bin/xattr", ["-p", attribute, modules], {
            encoding: "utf8",
          }).trim(),
        ).toBe("1");
      }
      install();
      await kept.finish();
    },
  );
});
