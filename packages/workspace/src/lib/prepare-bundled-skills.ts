import { cp, mkdir, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";

import { REGISTRY_FOLDER_NAMES } from "../constants";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { absolutePathJoin } from "./absolute-path-join";
import { pathExists } from "./path-exists";
import { runtimeLayout } from "./runtime-dir";
import { BUNDLED_SOURCE_IDS, getSkillSources } from "./skills";
import { type WorkspacePlaces } from "./workspace-places";

type PreparedSkillsPlaces = Pick<
  WorkspacePlaces,
  "registryDir" | "rootDir" | "runtimeDir" | "systemSkillsDir"
>;

/** The latest preparation, which the next one waits for. */
let latest: Promise<void> = Promise.resolve();

/**
 * Folders and files a skills working copy gathers from running its tests and
 * tools, which a shipped build's skills never have. Copying a virtualenv
 * would also let `uv run` in a development build skip the environment a
 * person's first use builds.
 */
const DEV_ONLY_NAMES = new Set([
  ".DS_Store",
  ".mypy_cache",
  ".pytest_cache",
  ".ruff_cache",
  ".turbo",
  ".venv",
  "__pycache__",
  "node_modules",
]);

/**
 * Copies the skills the app ships into the runtime folder's `skills/`, the
 * one folder the bundled skills mount reads them from, and its site guides
 * into `sites/` beside it: the app bundle is signed and replaced whole by the
 * updater, so nothing reads from it in place.
 *
 * Copied fresh at every launch, a few megabytes, so the folder always holds
 * the build that is running and a skill dropped from the app is gone from
 * it. Links are followed, so the copy needs nothing outside it, and what a
 * skills working copy's own tooling leaves in a skill (`DEV_ONLY_NAMES`) is
 * skipped. The copy is made beside the folder and swapped in, so an agent
 * shell reading the folder meanwhile sees the whole old set or the whole new
 * one. Where two bundled sources hold a skill of one name, the first source
 * wins, as it does when a task loads one.
 */
export function prepareBundledSkills(
  places: PreparedSkillsPlaces,
): Promise<void> {
  // One at a time: two would build in the same staging folder.
  const run = latest.catch(() => undefined).then(() => prepare(places));
  latest = run;
  return run;
}

/**
 * Where a skill the app ships is read: its folder in the runtime folder's
 * `skills/`, once the preparation running now has put it there, or made
 * now where none has (a first use racing the launch's, a test), or
 * undefined where it could not be made.
 */
export async function preparedBundledSkill(
  places: PreparedSkillsPlaces,
  name: string,
): Promise<AbsolutePath | undefined> {
  const dir = AbsolutePathSchema.parse(
    path.join(runtimeLayout(places.runtimeDir).skills, name),
  );
  await latest.catch(() => undefined);
  if (!(await pathExists(absolutePathJoin(dir, "SKILL.md")))) {
    await prepareBundledSkills(places).catch(() => undefined);
  }
  return (await pathExists(dir)) ? dir : undefined;
}

async function prepare(places: PreparedSkillsPlaces): Promise<void> {
  const runtime = runtimeLayout(places.runtimeDir);
  await copyFoldersSwapped(
    AbsolutePathSchema.parse(runtime.skills),
    getSkillSources(places)
      .filter((source) => BUNDLED_SOURCE_IDS.has(source.id))
      .map((source) => source.dir),
  );
  await copyFoldersSwapped(AbsolutePathSchema.parse(runtime.sites), [
    absolutePathJoin(places.registryDir, REGISTRY_FOLDER_NAMES.sites),
  ]);
}

/**
 * Makes `target` hold a copy of every folder in `sources`, the first source
 * winning a name two hold, built beside it and swapped in whole.
 */
async function copyFoldersSwapped(
  target: AbsolutePath,
  sources: readonly AbsolutePath[],
): Promise<void> {
  // Named for this process, so two instances sharing a machine's folder
  // never build into the same one.
  const staging = `${target}.preparing-${process.pid}`;
  const previous = `${target}.previous-${process.pid}`;
  await rm(staging, { force: true, recursive: true });
  await mkdir(staging, { recursive: true });

  const copied = new Set<string>();
  for (const source of sources) {
    const entries = await readdir(source, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      if (!entry.isDirectory() || copied.has(entry.name)) {
        continue;
      }
      copied.add(entry.name);
      await cp(path.join(source, entry.name), path.join(staging, entry.name), {
        dereference: true,
        filter: (from) => !DEV_ONLY_NAMES.has(path.basename(from)),
        recursive: true,
      });
    }
  }

  if (await pathExists(target)) {
    await rename(target, previous);
  }
  await rename(staging, target);
  await rm(previous, { force: true, recursive: true });
}
