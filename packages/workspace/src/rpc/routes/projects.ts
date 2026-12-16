import { eventIterator, ORPCError } from "@orpc/server";
import { z } from "zod";

import {
  createProject,
  createProjectInstructions,
  ListedProjectSchema,
  listProjects,
  primaryFolderMissing,
  projectDetails,
  restoreProject,
  retireProject,
  PROJECT_NAME_MAX,
  ProjectFolderSchema,
  ProjectNameError,
  ProjectSchema,
  updateProject,
} from "../../lib/chat/projects";
import { recordAction } from "../../lib/actions/log";
import { readProjectFolders } from "../../lib/chat/project-folders-file";
import { ChangesCardSchema, markCardUndone } from "../../lib/chat/card-undone";
import { undoProjectChanges } from "../../lib/chat/undo-project-changes";
import { SyncedStoreBehindError } from "../../lib/synced-store/synced-store";
import { changesTo } from "../../lib/live-changes";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { base } from "../base";

/** What the user picks about a project: its mark, its tint. */
const ProjectMarkSchema = z.object({
  color: z.string().max(9).optional(),
  emoji: z.string().max(8).optional(),
  /** A Phosphor icon's name, in place of an emoji. */
  icon: z.string().max(64).optional(),
});

const ProjectNameSchema = z
  .string()
  .min(1)
  .max(PROJECT_NAME_MAX * 2);

/**
 * A project as the menus, marks and filters name it, with the project a
 * retired copy of one is read as (`aliasOf`, `listProjects`). Its
 * instructions, its folders and the front matter this build does not know
 * are `get`'s, read where they are shown.
 */
const ProjectSummarySchema = ListedProjectSchema.pick({
  about: true,
  color: true,
  created: true,
  emoji: true,
  icon: true,
  id: true,
  aliasOf: true,
  name: true,
  retired: true,
});

/**
 * The conversation's projects: in use first, in the order made, then retired,
 * each in use with why its primary folder is not here (`folderMissing`) where
 * it is not. The output schema leaves out what `ProjectSummarySchema` does
 * not name.
 */
const listProjectsRoute = base
  .output(
    ProjectSummarySchema.extend({
      folderMissing: z.enum(["notFound", "notOnThisComputer"]).optional(),
    }).array(),
  )
  .handler(async () =>
    Promise.all(
      (await listProjects()).map(async (project) => {
        const folderMissing =
          project.retired === true
            ? undefined
            : await primaryFolderMissing(project);
        return folderMissing === undefined
          ? project
          : { ...project, folderMissing };
      }),
    ),
  );

/**
 * One project whole, as its details show it: with the file its instructions
 * are in, where its folder has one, and `missing` where its primary folder
 * is not on this computer. Null for an id no project has.
 */
const getProjectRoute = base
  .input(z.object({ projectId: z.string() }))
  .output(
    ListedProjectSchema.extend({
      /** Its `AGENTS.md`, or its `CLAUDE.md` where it has none, by its path. */
      instructionsPath: z.string().optional(),
      missing: z.literal(true).optional(),
    }).nullable(),
  )
  .handler(
    async ({ input }) => (await projectDetails(input.projectId)) ?? null,
  );

/** A name a project's folder cannot take, or a change to one another device may have changed, said back as a bad request. */
async function sayingRefusals<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (
      error instanceof ProjectNameError ||
      error instanceof SyncedStoreBehindError
    ) {
      throw new ORPCError("BAD_REQUEST", { message: error.message });
    }
    throw error;
  }
}

/** A folder the person picked on this computer, by its absolute path. */
const PickedFolderSchema = z.string().min(1);

/**
 * Makes a project under a name, on the folder the person picked or a new one
 * in `Projects/`, with its other folders, or returns the one already called
 * that as it is when given only the name. A name in use given a folder is a
 * bad request. Nothing is written into a folder the person picked.
 */
const createProjectRoute = base
  .input(
    ProjectMarkSchema.extend({
      folder: PickedFolderSchema.optional(),
      folders: z.array(ProjectFolderSchema).optional(),
      name: ProjectNameSchema,
    }),
  )
  .output(ProjectSchema)
  .handler(async ({ input }) => {
    let was: "new" | "retired" | undefined;
    const project = await sayingRefusals(() =>
      createProject(
        {
          ...(input.color ? { color: input.color } : {}),
          ...(input.emoji ? { emoji: input.emoji } : {}),
          ...(input.icon ? { icon: input.icon } : {}),
          ...(input.folder ? { folder: input.folder } : {}),
          ...(input.folders ? { folders: input.folders } : {}),
          name: input.name,
        },
        {
          onMade: (made) => {
            was = made;
          },
        },
      ),
    );
    // A name in use answers with that project, which is no new one.
    if (was !== undefined) {
      recordProjectChange(project.name, was === "new" ? "created" : "restored");
    }
    return project;
  });

/** A project's name, or none for one that cannot be read. */
async function projectName(projectId: string): Promise<string | undefined> {
  return (await projectDetails(projectId).catch(() => undefined))?.name;
}

/** A project's folders on this computer, its primary folder first. */
async function foldersOf(projectId: string): Promise<string[]> {
  return (await readProjectFolders()).get(projectId) ?? [];
}

/** Records a change the person made to a project, by its name; one with none to read is passed over. */
function recordProjectChange(
  name: string | undefined,
  did: "created" | "removed" | "restored",
) {
  if (name !== undefined) {
    recordAction({ did, kind: "change", name, thing: "project" });
  }
}

/**
 * Changes what the user chose about a project: its name, which moves its
 * folder only where the app made it in `Projects/`, its mark, its tint, its
 * primary folder (Locate…) and its other folders.
 */
const updateProjectRoute = base
  .input(
    ProjectMarkSchema.extend({
      folder: PickedFolderSchema.optional(),
      folders: z.array(ProjectFolderSchema).optional(),
      name: ProjectNameSchema.optional(),
      projectId: z.string(),
    }),
  )
  .handler(async ({ input }) => {
    const from =
      input.name === undefined ? undefined : await projectName(input.projectId);
    // A new name can move the folder the app made for the project, which is
    // the rename and no folder the person added.
    const foldersBefore =
      input.folder === undefined && input.folders === undefined
        ? undefined
        : await foldersOf(input.projectId);
    await sayingRefusals(() =>
      updateProject(input.projectId, {
        ...(input.color === undefined ? {} : { color: input.color }),
        ...(input.emoji === undefined ? {} : { emoji: input.emoji }),
        ...(input.icon === undefined ? {} : { icon: input.icon }),
        ...(input.folder === undefined ? {} : { folder: input.folder }),
        ...(input.folders === undefined ? {} : { folders: input.folders }),
        ...(input.name === undefined ? {} : { name: input.name }),
      }),
    );
    const name =
      from === undefined ? undefined : await projectName(input.projectId);
    if (name !== undefined && name !== from) {
      recordAction({
        did: "renamed",
        from,
        kind: "change",
        name,
        thing: "project",
      });
    }
    if (foldersBefore !== undefined) {
      const project = name ?? (await projectName(input.projectId));
      const foldersAfter = await foldersOf(input.projectId);
      if (project !== undefined) {
        for (const folder of foldersAfter) {
          if (!foldersBefore.includes(folder)) {
            recordAction({
              did: "added",
              kind: "change",
              name: folder,
              thing: "folder",
              to: project,
            });
          }
        }
        for (const folder of foldersBefore) {
          if (!foldersAfter.includes(folder)) {
            recordAction({
              did: "removed",
              from: project,
              kind: "change",
              name: folder,
              thing: "folder",
            });
          }
        }
      }
    }
  });

/**
 * The file a project's instructions are in, made as an empty `AGENTS.md` in
 * its folder where it has none, so the person can open it and write them.
 * A project with no folder on this computer is a bad request.
 */
const createInstructionsRoute = base
  .input(z.object({ projectId: z.string() }))
  .output(z.object({ path: z.string() }))
  .handler(async ({ input }) => ({
    path: await sayingRefusals(() =>
      createProjectInstructions(input.projectId),
    ),
  }));

/** Takes a project out of the menus, leaving the chats that carry it alone. */
const retireProjectRoute = base
  .input(z.object({ projectId: z.string() }))
  .handler(async ({ input }) => {
    const name = await projectName(input.projectId);
    await sayingRefusals(() => retireProject(input.projectId));
    recordProjectChange(name, "removed");
  });

/** Puts a retired project back in the menus, as Undo after deleting it does. */
const restoreProjectRoute = base
  .input(z.object({ projectId: z.string() }))
  .handler(async ({ input }) => {
    await sayingRefusals(() => restoreProject(input.projectId));
    recordProjectChange(await projectName(input.projectId), "restored");
  });

/**
 * A revision that moves whenever a project's folder or its record changes on
 * disk, whoever changed it: the app, the agent, the person in their files,
 * another device. Opens with
 * revision 0, a point to re-read from, as `skill.events.changed` does.
 */
const changedProjectsRoute = base
  .output(eventIterator(z.object({ revision: z.number() })))
  .handler(async function* ({ signal }) {
    const changes = changesTo("project.changed", signal);
    let revision = 0;
    yield { revision };
    for await (const _ of changes) {
      revision += 1;
      yield { revision };
    }
  });

/**
 * Puts back what a turn's `instrument projects` commands changed, where each
 * project still has what the turn set.
 */
const undoProjectChangesRoute = base
  .input(
    z.object({
      changes: z.array(
        z.object({
          fields: z.array(SessionMessageDataPart.ProjectFieldChangeSchema),
          name: z.string(),
          project: SessionMessageDataPart.ChangedProjectLooksSchema.optional(),
        }),
      ),
      /** The card the Undo is on, which is marked undone. */
      card: ChangesCardSchema.optional(),
    }),
  )
  .output(z.object({ skipped: z.number(), undone: z.number() }))
  .handler(async ({ input }) => {
    const { undoneNames, ...outcome } = await undoProjectChanges(input.changes);
    // Recorded before the card is marked, which can fail with the projects
    // already back.
    if (undoneNames.length > 0) {
      recordAction({
        did: "undone",
        kind: "change",
        name: undoneNames.join(", "),
        thing: "project",
      });
    }
    if (input.card) {
      await markCardUndone(input.card, outcome);
    }
    return outcome;
  });

export const projects = {
  create: createProjectRoute,
  createInstructions: createInstructionsRoute,
  events: { changed: changedProjectsRoute },
  get: getProjectRoute,
  list: listProjectsRoute,
  restore: restoreProjectRoute,
  retire: retireProjectRoute,
  undoChanges: undoProjectChangesRoute,
  update: updateProjectRoute,
};
