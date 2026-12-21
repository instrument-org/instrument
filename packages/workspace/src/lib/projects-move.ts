import {
  PRIVATE_FOLDER_NAME,
  SETTINGS_FILE_NAME,
} from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";

import { runningPlace, type WorkspacePlace } from "./synced-store/held-stores";
import {
  PROJECT_FILE_NAME,
  type ProjectFile,
  projectFileOf,
  PROJECTS_FOLDER_NAME,
  renderInstructionsFile,
} from "./chat/project-file";
import { projectRecords, projectsStore } from "./chat/project-records";
import { writeProject } from "./chat/legacy-projects";
import { type FolderMoved, moveOutOfDataDir } from "./move-out-of-data-dir";
import { readOldFile } from "./read-old-file";
import { rewriteFileSync } from "./rewrite-file";
import { isRecord } from "./is-record";
import { workspaceLayout } from "./workspace-layout";

export type ProjectsMoved = FolderMoved;

/** Where a project's standing words were, in a file of their own. */
const INSTRUCTIONS_FILE_NAME = "instructions.md";

/**
 * Brings the projects an earlier build hid in the workspace's `.instrument/`
 * out to `Projects/` at its top level; see {@link moveOutOfDataDir} for the
 * rules every one of these moves keeps.
 *
 * The folder alone is moved here. What is in each project folder is still the
 * two hidden files an earlier build wrote, which
 * {@link convertProjectsToProjectFiles} turns into the one `AGENTS.md` a person
 * reads, and which it does whether this move had anything to move or not.
 */
export function moveProjectsToFolder(rootDir: string): Promise<ProjectsMoved> {
  return moveOutOfDataDir({
    from: workspaceLayout(rootDir).topicsDir,
    name: PROJECTS_FOLDER_NAME,
    rootDir,
  });
}

/** What the conversion came to, for the boot log. */
export interface ProjectFilesConverted {
  /** A line per project converted. */
  done: string[];
  /** Each project folder left as it was, with why. */
  left: { reason: string; where: string }[];
}

/**
 * Turns each project's two hidden files into what this build reads: a
 * `.instrument/settings.json` in `Projects/<Name>/` becomes the project's
 * record in the projects store, and an `instructions.md` beside it its
 * `AGENTS.md`.
 *
 * Safe to run again: a folder that already holds an `AGENTS.md` is left alone,
 * and so is one holding no settings, which is a folder of the person's that
 * was never a project. The old files go only once the record has been written
 * and read back, so a conversion that fails halfway leaves a readable project
 * behind either way.
 */
export async function convertProjectsToProjectFiles(
  place: WorkspacePlace = runningPlace(),
): Promise<ProjectFilesConverted> {
  const { rootDir } = place;
  const converted: ProjectFilesConverted = { done: [], left: [] };
  const dir = path.join(rootDir, PROJECTS_FOLDER_NAME);
  let names: string[];
  try {
    names = (await fs.readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name);
  } catch {
    return converted;
  }
  for (const name of names.toSorted()) {
    const folder = path.join(dir, name);
    try {
      const line = await convertProjectFolder(place, folder);
      if (line) {
        converted.done.push(line);
      }
    } catch (error) {
      converted.left.push({ reason: String(error), where: folder });
    }
  }
  return converted;
}

/**
 * One project folder as an `AGENTS.md`, and the line that says so; nothing for a
 * folder there was nothing to do to.
 */
async function convertProjectFolder(
  place: WorkspacePlace,
  folder: string,
): Promise<string | undefined> {
  const file = path.join(folder, PROJECT_FILE_NAME);
  const already = await fs
    .access(file)
    .then(() => true)
    .catch(() => false);
  if (already) {
    return undefined;
  }
  const hidden = path.join(folder, PRIVATE_FOLDER_NAME);
  const settings = await readRecord(path.join(hidden, SETTINGS_FILE_NAME));
  if (!settings) {
    return undefined;
  }
  const instructionsFile = path.join(folder, INSTRUCTIONS_FILE_NAME);
  const instructions = (await readOldFile(instructionsFile)) ?? "";
  const project = projectOf({ instructions, settings });
  if (!project) {
    throw new Error(`${SETTINGS_FILE_NAME} names no project`);
  }
  const name = path.basename(folder);
  await writeProject({ ...project, name }, { keepWords: true, place });
  if (!projectRecords(await projectsStore(place)).has(project.id)) {
    throw new Error("its record did not read back as the project");
  }
  // The instructions, under the settings keys this build does not know: the
  // folders an earlier build granted, which the launch takes onto this
  // computer's settings next (`moveProjectFolders`), and anyone else's.
  const words = renderInstructionsFile(project);
  if (words !== "") {
    rewriteFileSync(file, () => words);
  }
  await fs.rm(instructionsFile, { force: true });
  await fs.rm(hidden, { force: true, recursive: true });
  return `converted ${name} to its record`;
}

/**
 * The project the two old files held. The settings are read as the front matter
 * they become, which carries a key this build does not know across with them
 * and takes `createdAt` under the name every visible file uses.
 */
function projectOf({
  instructions,
  settings,
}: {
  instructions: string;
  settings: Record<string, unknown>;
}): ProjectFile | undefined {
  const { createdAt, ...rest } = settings;
  return projectFileOf(
    { ...rest, ...(createdAt === undefined ? {} : { created: createdAt }) },
    { at: new Date(), instructions },
  );
}

/** What a settings file holds, or nothing where there is no readable one. */
async function readRecord(
  file: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    const parsed: unknown = JSON.parse(await fs.readFile(file, "utf8"));
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}
