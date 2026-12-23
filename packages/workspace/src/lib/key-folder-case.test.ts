import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { withTempDir } from "../test/helpers/temp-dir";
import { settleKeyFolderCase } from "./key-folder-case";

const workspace = withTempDir("key-folder-case-workspace");

function write(...segments: string[]) {
  const file = path.join(workspace.path, ...segments);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "");
}

/** Whether the file system the tests run on reads `a` and `A` as one name. */
function ignoresCase() {
  const probe = path.join(workspace.path, "case-probe");
  fs.mkdirSync(probe);
  const ignores = fs.existsSync(path.join(workspace.path, "CASE-PROBE"));
  fs.rmdirSync(probe);
  return ignores;
}

describe("settleKeyFolderCase", () => {
  it("gives a folder of the six its own name where the case is all that differs", () => {
    write("skills", "tdd", "SKILL.md");
    write("memory", "no-stevia.md");
    const ignores = ignoresCase();

    const done = settleKeyFolderCase(workspace.path);

    if (ignores) {
      expect(done).toEqual([
        "renamed memory/ to Memory/",
        "renamed skills/ to Skills/",
      ]);
      expect(fs.readdirSync(workspace.path).toSorted()).toEqual([
        "Memory",
        "Skills",
      ]);
      expect(
        fs.existsSync(path.join(workspace.path, "Skills", "tdd", "SKILL.md")),
      ).toBe(true);
    } else {
      // Two folders here: the lowercase one is the person's.
      expect(done).toEqual([]);
      expect(fs.readdirSync(workspace.path).toSorted()).toEqual([
        "memory",
        "skills",
      ]);
    }
  });

  it("leaves a folder already under its own name, and anything not one of the six", () => {
    write("Skills", "tdd", "SKILL.md");
    write("notes", "a.md");

    expect(settleKeyFolderCase(workspace.path)).toEqual([]);
    expect(fs.readdirSync(workspace.path).toSorted()).toEqual([
      "Skills",
      "notes",
    ]);
  });

  it("leaves a file under one of the six names", () => {
    write("memory");

    expect(settleKeyFolderCase(workspace.path)).toEqual([]);
    expect(fs.readdirSync(workspace.path)).toEqual(["memory"]);
  });

  it("gives a folder left under the free name between the two renames its own name", () => {
    const halfway = ".Skills.3f2b9c1e-8d4a-4f6b-9a2e-5c7d1b0e4f8a";
    write(halfway, "tdd", "SKILL.md");

    expect(settleKeyFolderCase(workspace.path)).toEqual([
      `renamed ${halfway}/ to Skills/`,
    ]);
    expect(fs.readdirSync(workspace.path)).toEqual(["Skills"]);
    expect(
      fs.existsSync(path.join(workspace.path, "Skills", "tdd", "SKILL.md")),
    ).toBe(true);
  });

  it("leaves a folder under the free name where its own name is taken again", () => {
    const halfway = ".Memory.0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    write(halfway, "no-stevia.md");
    write("Memory", "oat-milk.md");

    expect(settleKeyFolderCase(workspace.path)).toEqual([
      `left ${halfway}/ as it is, since Memory/ is already there`,
    ]);
    expect(fs.readdirSync(workspace.path).toSorted()).toEqual([
      halfway,
      "Memory",
    ]);
    expect(fs.readdirSync(path.join(workspace.path, halfway))).toEqual([
      "no-stevia.md",
    ]);
    expect(fs.readdirSync(path.join(workspace.path, "Memory"))).toEqual([
      "oat-milk.md",
    ]);
  });
});
