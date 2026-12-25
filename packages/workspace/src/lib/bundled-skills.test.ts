// land: every landing. It reads the skills' own files as text, which `vitest
// related` cannot trace to the change that breaks it, and a move of the
// registry's pin edits no file at all.
// turn end: packages/workspace/system-skills/**
import { glob, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { CHAT_VARIABLE, FOLDER_VARIABLES } from "../constants";
import { DARKLINE_VERSION } from "./darkline/manifest";
import { SKILL_COPY_IGNORE } from "./skill-artifact-ignore";
import { MANAGED_PYTHON_VERSION } from "./uv";

// The registry submodule's skills are written in a repo of their own against
// what this app gives them, and nothing there can see it change. These hold
// the two together: a variable, a program or a Python moved here fails until
// the skills say the same.
const REGISTRY = path.join(import.meta.dirname, "../../../../registry");
const BUNDLED_SKILLS_DIRS = [
  path.join(REGISTRY, "skills"),
  path.join(REGISTRY, "sites"),
  path.join(import.meta.dirname, "../../system-skills"),
];

/** The files under a folder matching `pattern`, less what only a skill's own development uses. */
async function filesIn(dir: string, pattern: string) {
  const files: { name: string; path: string }[] = [];
  for await (const file of glob(pattern, {
    cwd: dir,
    exclude: SKILL_COPY_IGNORE.map((name) => `**/${name}`),
  })) {
    files.push({
      name: file.replaceAll(path.sep, "/"),
      path: path.join(dir, file),
    });
  }
  return files;
}

/** Whether a `requires-python` takes a version, for the clauses the skills write. */
function admitsPython(requires: string, version: string): boolean {
  const minorOf = (spelled: string) => {
    const [, major, minor] = /^(\d+)\.(\d+)$/.exec(spelled) ?? [];
    if (!major || !minor) throw new Error(`Not a minor version: ${spelled}`);
    return Number(major) * 1000 + Number(minor);
  };
  return requires.split(",").every((clause) => {
    const [, operator, bound] = /^(>=|<)(.+)$/.exec(clause.trim()) ?? [];
    if (!operator || !bound) throw new Error(`Can't compare "${clause}"`);
    return operator === ">="
      ? minorOf(version) >= minorOf(bound)
      : minorOf(version) < minorOf(bound);
  });
}

describe("the skills the app ships", () => {
  it("name only shell variables the app sets", async () => {
    const known = new Set<string>([
      ...Object.values(FOLDER_VARIABLES),
      CHAT_VARIABLE,
      // The share scripts' own, which only a test of them sets.
      "INSTRUMENT_SHARE_ENDPOINT",
    ]);
    const unset = new Set<string>();
    for (const dir of BUNDLED_SKILLS_DIRS) {
      for (const file of await filesIn(dir, "**/*.{html,js,md,mjs,py,ts}")) {
        const text = await readFile(file.path, "utf8");
        for (const [name] of text.matchAll(/\bINSTRUMENT_[A-Z_]+/g)) {
          if (!known.has(name)) unset.add(`${file.name}: ${name}`);
        }
      }
    }
    expect([...unset].sort()).toEqual([]);
  });

  it("take the Python the app builds their environments with", async () => {
    const refusing: string[] = [];
    const projects = await filesIn(
      path.join(REGISTRY, "skills"),
      "*/pyproject.toml",
    );
    expect(projects).not.toEqual([]);
    for (const file of projects) {
      const requires = /^requires-python = "([^"]+)"/m.exec(
        await readFile(file.path, "utf8"),
      )?.[1];
      if (requires && !admitsPython(requires, MANAGED_PYTHON_VERSION)) {
        refusing.push(`${file.name}: ${requires}`);
      }
    }
    expect(refusing).toEqual([]);
  });

  it("are tested against the Darkline the app runs", async () => {
    const workflow = await readFile(
      path.join(REGISTRY, ".github/workflows/ci.yml"),
      "utf8",
    );
    const installed = [
      ...workflow.matchAll(/darkline\/releases\/download\/v([\d.]+)\//g),
    ].map((match) => match[1]);
    expect(installed).toEqual([DARKLINE_VERSION]);
  });
});
