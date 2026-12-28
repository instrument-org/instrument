import fs from "node:fs/promises";
import path from "node:path";

import {
  PROJECT_FILE_NAME,
  PROJECT_ID_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "../../lib/chat/project-file";
import {
  projectsStore,
  writeProjectRecords,
} from "../../lib/chat/project-records";
import { type Project } from "../../lib/chat/projects";
import { runningPlace } from "../../lib/synced-store/held-stores";
import { utcStamp } from "../../lib/utc-stamp";

/**
 * A project as a build before 3.0 left it in the running workspace: a folder
 * in `Projects/` named for it with an `.instrument-project`, its
 * instructions in `AGENTS.md`, and a record with no name in it.
 */
export async function projectBefore3(
  project: Pick<
    Project,
    "color" | "created" | "id" | "instructions" | "name" | "retired"
  >,
): Promise<Project> {
  const place = runningPlace();
  const folder = path.join(place.rootDir, PROJECTS_FOLDER_NAME, project.name);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    path.join(folder, PROJECT_ID_FILE_NAME),
    `${project.id}\n`,
  );
  if (project.instructions !== undefined) {
    await fs.writeFile(
      path.join(folder, PROJECT_FILE_NAME),
      `${project.instructions}\n`,
    );
  }
  const { color, created, id, retired } = project;
  await writeProjectRecords(await projectsStore(place), [
    {
      id,
      record: {
        color,
        created: utcStamp(created),
        ...(retired ? { retired: true } : {}),
      },
    },
  ]);
  return project;
}
