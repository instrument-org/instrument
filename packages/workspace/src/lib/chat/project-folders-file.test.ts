import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import {
  markProjectFoldersAdopted,
  projectFoldersAdopted,
  projectFoldersFileIn,
  readProjectFolders,
  readProjectFoldersSync,
  setProjectFolders,
  updateProjectFoldersSync,
} from "./project-folders-file";

const machine = withTempDir("project-folders-file");

const file = () => projectFoldersFileIn(machine.path);
const held = (): unknown => JSON.parse(fs.readFileSync(file(), "utf8"));

describe("setProjectFolders", () => {
  it("keeps each project's folders in order, primary first", async () => {
    await setProjectFolders(
      "prj_1",
      ["/Users/someone/Site", "/Users/someone/Assets"],
      machine.path,
    );
    await setProjectFolders("prj_2", ["/Users/someone/Taxes"], machine.path);

    expect(await readProjectFolders(machine.path)).toEqual(
      new Map([
        ["prj_1", ["/Users/someone/Site", "/Users/someone/Assets"]],
        ["prj_2", ["/Users/someone/Taxes"]],
      ]),
    );
    expect(readProjectFoldersSync(machine.path)).toEqual(
      await readProjectFolders(machine.path),
    );
  });

  it("keeps a folder already listed as written, leaves out a path that is not absolute, and takes out a project left with none", async () => {
    fs.writeFileSync(
      file(),
      JSON.stringify({
        newer: { kept: true },
        projects: {
          prj_1: {
            folders: [
              { addedAt: "2026-10-01T00:00:00.000Z", ino: 7, path: "/a" },
            ],
            pinned: true,
          },
          prj_2: {
            folders: [{ addedAt: "2026-10-01T00:00:00.000Z", path: "/b" }],
          },
          prj_3: { shape: "a newer build's" },
        },
      }),
    );

    await setProjectFolders("prj_1", ["/c", "relative", "/a"], machine.path);
    await setProjectFolders("prj_2", [], machine.path);

    expect(held()).toEqual({
      newer: { kept: true },
      projects: {
        prj_1: {
          folders: [
            { addedAt: expect.any(String), path: "/c" },
            { addedAt: "2026-10-01T00:00:00.000Z", ino: 7, path: "/a" },
          ],
          pinned: true,
        },
        prj_3: { shape: "a newer build's" },
      },
    });
  });

  it("reads a file it cannot read as holding none, and never writes over it", async () => {
    fs.writeFileSync(file(), "{ not json");

    expect(await readProjectFolders(machine.path)).toEqual(new Map());
    await expect(
      setProjectFolders("prj_1", ["/a"], machine.path),
    ).rejects.toThrow();
    expect(fs.readFileSync(file(), "utf8")).toBe("{ not json");
  });

  it("writes nothing for a change that changes nothing", async () => {
    await setProjectFolders("prj_1", ["/a"], machine.path);
    const before = fs.statSync(file()).mtimeMs;
    const written = fs.readFileSync(file(), "utf8");

    updateProjectFoldersSync(machine.path, (paths) => paths);
    await setProjectFolders("prj_1", ["/a"], machine.path);

    expect(fs.readFileSync(file(), "utf8")).toBe(written);
    expect(fs.statSync(file()).mtimeMs).toBe(before);
  });
});

describe("the adopted mark", () => {
  it("is written once and read back", () => {
    expect(projectFoldersAdopted(machine.path)).toBe(false);

    markProjectFoldersAdopted(machine.path);
    const first = held();
    markProjectFoldersAdopted(machine.path);

    expect(projectFoldersAdopted(machine.path)).toBe(true);
    expect(held()).toEqual(first);
    expect(path.basename(file())).toBe("project-folders.json");
  });
});
