import fs from "node:fs/promises";
import path from "node:path";

import { readJsonRecordSync } from "../json-record-file";
import { permissionSettingsOf } from "../permissions/rules";
import { permissionsFileIn } from "../permissions/permissions-file";
import { type WorkspacePlace } from "../synced-store/held-stores";
import { hasProjectMarkers, readLegacyProjects } from "./legacy-projects";
import { PROJECT_ID_FILE_NAME, PROJECTS_FOLDER_NAME } from "./project-file";
import {
  markProjectFoldersAdopted,
  projectFoldersAdopted,
  updateProjectFoldersSync,
} from "./project-folders-file";
import {
  type ProjectRecord,
  projectRecords,
  projectsStore,
  writeProjectRecords,
} from "./project-records";

/** What adopting the projects came to, for the launch's log. */
export interface ProjectFoldersAdopted {
  /** A line per thing done. */
  done: string[];
  /** Each marker left in its folder, with why. */
  left: { reason: string; where: string }[];
}

/**
 * Turns the projects a build before 3.0 kept as folders in `Projects/` into
 * records over their folders, once per computer, after the launch's other
 * project steps have brought the workspace into that shape:
 *
 * 1. Reads every project folder as those builds did (`legacy-projects.ts`).
 * 2. Writes each record's `name` (its folder's) and `home`
 *    (`Projects/<name>`), and `madeFolder`, since the app made the folder.
 * 3. Writes this computer's folder list for each: that folder first, then
 *    the folders `permissions.json` granted under it, which stays as it is
 *    for those builds.
 * 4. Deletes each folder's `.instrument-project` once all that is written.
 *
 * A record that already has a name was adopted by another computer, and
 * keeps its name and `home`. Where a folder reads as a project whose record
 * has no name but another record with a name already claims that folder,
 * the named one wins: the other is a second id a build before 3.0 gave the
 * folder after another computer took its marker away, so it is retired with
 * `legacyId` naming the winner, which it is read as from then on
 * (`projectAliases`), and its granted folders go to the winner.
 *
 * Marked done in `project-folders.json` last, so a launch that fails
 * partway tries again. A marker whose project has no record, or that cannot
 * be deleted, is said in `left` and stays, so its id is never lost. Where a
 * project folder is there but cannot be read, which leaves its project out,
 * every marker stays and nothing is marked done, so the next launch reads
 * every folder as this one did and adopts them all.
 *
 * On a computer marked done, it runs again only while a folder in
 * `Projects/` still has a marker (`hasProjectMarkers`), reading only those
 * folders: a project an earlier launch left out, or a second id a build
 * before 3.0 gave an adopted folder since. Every other folder there is the
 * person's or a project's that has a record, and is never made a project.
 */
export async function adoptProjectFolders({
  machineDir,
  place,
}: {
  machineDir: string;
  place: WorkspacePlace;
}): Promise<ProjectFoldersAdopted> {
  const adopted: ProjectFoldersAdopted = { done: [], left: [] };
  const { rootDir } = place;
  const again = projectFoldersAdopted(machineDir);
  if (again && !(await hasProjectMarkers(rootDir))) {
    return adopted;
  }
  const { projects, unreadable } = await readLegacyProjects(place, {
    markedOnly: again,
  });
  const store = await projectsStore(place);
  await store.caughtUp();
  const records = projectRecords(store);
  const granted = grantedFolders(machineDir);

  const claims = new Map<string, string>();
  for (const [id, record] of records) {
    if (record.name !== undefined && record.home !== undefined) {
      const key = homeKey(record.home);
      if (!claims.has(key)) {
        claims.set(key, id);
      }
    }
  }
  const writes: { id: string; record: ProjectRecord }[] = [];
  /** Each project read here, by its id, and the ids folded into it. */
  const listed = new Map<string, string[]>();
  for (const project of projects) {
    const record = records.get(project.id);
    if (record === undefined) {
      continue;
    }
    if (record.name !== undefined) {
      listed.set(project.id, listed.get(project.id) ?? []);
      continue;
    }
    const home = `${PROJECTS_FOLDER_NAME}/${project.name}`;
    const winner = claims.get(homeKey(home));
    if (winner !== undefined && winner !== project.id) {
      writes.push({
        id: project.id,
        record: { ...record, legacyId: winner, retired: true },
      });
      listed.set(winner, [...(listed.get(winner) ?? []), project.id]);
      adopted.done.push(
        `read ${project.id} as ${winner}, whose folder it was given`,
      );
      continue;
    }
    writes.push({
      id: project.id,
      record: { ...record, home, madeFolder: true, name: project.name },
    });
    claims.set(homeKey(home), project.id);
    listed.set(project.id, listed.get(project.id) ?? []);
  }
  await writeProjectRecords(store, writes);
  const adoptedCount = writes.filter(({ record }) => record.name).length;
  if (adoptedCount > 0) {
    adopted.done.push(
      `gave ${adoptedCount.toString()} project${adoptedCount === 1 ? "" : "s"} a name and a folder`,
    );
  }

  const after = projectRecords(store);
  updateProjectFoldersSync(machineDir, (held) => {
    const lists = new Map<string, string[]>();
    const ids = new Set([
      ...listed.keys(),
      ...[...granted.keys()].filter((id) => after.get(id)?.name !== undefined),
    ]);
    for (const id of ids) {
      const home = after.get(id)?.home;
      const primary =
        home === undefined ? undefined : path.join(rootDir, ...home.split("/"));
      const paths = [
        ...(primary === undefined ? [] : [primary]),
        ...(held.get(id) ?? []),
        ...[id, ...(listed.get(id) ?? [])].flatMap(
          (each) => granted.get(each) ?? [],
        ),
      ];
      if (paths.length > 0) {
        lists.set(id, [...new Set(paths)]);
      }
    }
    return lists;
  });

  if (unreadable) {
    adopted.left.push({
      reason:
        "a project folder could not be read, so this computer adopts them again at the next launch",
      where: path.join(rootDir, PROJECTS_FOLDER_NAME),
    });
    return adopted;
  }
  const recorded = new Set([...listed.keys(), ...[...listed.values()].flat()]);
  for (const project of projects) {
    const marker = path.join(
      rootDir,
      PROJECTS_FOLDER_NAME,
      project.name,
      PROJECT_ID_FILE_NAME,
    );
    if (!recorded.has(project.id)) {
      adopted.left.push({ reason: "it has no record to adopt", where: marker });
      continue;
    }
    try {
      await fs.rm(marker, { force: true });
    } catch (error) {
      adopted.left.push({ reason: String(error), where: marker });
    }
  }
  markProjectFoldersAdopted(machineDir);
  return adopted;
}

/**
 * The folders `permissions.json` grants under each project on this
 * computer, by project id; none where the file is missing or unreadable.
 */
function grantedFolders(machineDir: string): Map<string, string[]> {
  const read = readJsonRecordSync(permissionsFileIn(machineDir));
  const { projects } = permissionSettingsOf(
    read.kind === "read" ? read.record : {},
  );
  return new Map(
    Object.entries(projects).map(([id, { folders }]) => [
      id,
      folders.map((folder) => folder.path),
    ]),
  );
}

/** A `home` as two spellings of one folder compare. */
function homeKey(home: string): string {
  return home.toLowerCase();
}
