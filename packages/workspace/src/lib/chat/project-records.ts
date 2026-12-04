import { z } from "zod";

import { heldStore, type WorkspacePlace } from "../synced-store/held-stores";
import { type SyncedStore } from "../synced-store/synced-store";
import {
  type SyncedOp,
  withUnknownFieldsOf,
} from "../synced-store/synced-record";

/**
 * What the app keeps about each project, apart from the person's own words:
 * a synced store (`docs/architecture/synced-stores.md`), each device
 * appending to its own `.instrument/devices/<device>/projects.jsonl`, a key
 * per project by its id, newest winning per key.
 *
 * The record is the project: its name, its mark, when it was made, whether
 * it is retired, and `home`, where its folder is when that folder is in the
 * workspace. Which folders it has on a computer are that computer's, in its
 * machine folder (`project-folders-file.ts`), since a path names something
 * on one computer only. The `AGENTS.md` in its primary folder, when it has
 * one, is only the person's instructions, so editing or rewriting the file,
 * by hand or by another agent, never changes what the app knows about the
 * project.
 *
 * Builds before 3.0 read none of `name`, `home`, `hints` and `madeFolder`,
 * and builds of 3.0 before `madeFolder` do not read it; each keeps them
 * on every write (`withUnknownFieldsOf`); they named a project by its folder
 * in `Projects/` and found its record by the id in the folder's
 * `.instrument-project` (`legacy-projects.ts`).
 */

const ProjectRecordSchema = z.object({
  /** The agent's line about what goes here, for later. */
  about: z.string().optional(),
  /** The tint its mark is drawn on. */
  color: z.string().optional(),
  /** When it was made, so the menus stay in the order they were made in. */
  created: z.iso.datetime({ offset: true }),
  /** What stands for it: one emoji. */
  emoji: z.string().optional(),
  /**
   * Where its folder was, for showing and for offering a match on another
   * computer or after a move. Never opens or grants anything. A field a
   * newer build adds here is kept, and a shape this build cannot read costs
   * the hints, never the project.
   */
  hints: z
    .looseObject({
      /** The primary folder's name. */
      folderName: z.string().optional(),
      /** The git remote of the primary folder, where it is a repository. */
      remote: z.string().optional(),
      /** The first commit of that repository. */
      rootCommit: z.string().optional(),
      /** The primary folder's path from the home folder, for showing only. */
      shownPath: z.string().optional(),
    })
    .optional()
    .catch(undefined),
  /**
   * Its primary folder's path from the workspace's top level
   * (`Projects/Kitchen remodel`), set only for a folder inside the
   * workspace, so every computer finds it without asking.
   */
  home: z.string().optional(),
  /**
   * Whether the app made its primary folder, in the default `Projects/`,
   * for it: the one folder a rename moves along with the project. Cleared
   * when the person points it at another folder.
   */
  madeFolder: z.literal(true).optional(),
  /** A Phosphor icon's name, in place of an emoji. A project has one or the other. */
  icon: z.string().optional(),
  /**
   * The 1.x project it was joined to, when it was made from or joined to
   * one; or, on a retired record with no name, the project it is read as
   * (`projectAliases`).
   */
  legacyId: z.string().optional(),
  /** What the person calls it, unique among the projects in use. */
  name: z.string().optional(),
  /** Out of the menus, with the chats that carry it left alone. */
  retired: z.literal(true).optional(),
});

export type ProjectRecord = z.output<typeof ProjectRecordSchema>;

/** The projects store of the workspace this process runs, or of the one `place` names. */
export function projectsStore(place?: WorkspacePlace): Promise<SyncedStore> {
  return heldStore("projects", place);
}

/** Every project's record, by its id. */
export function projectRecords(store: SyncedStore): Map<string, ProjectRecord> {
  const records = new Map<string, ProjectRecord>();
  for (const [id, value] of store.entries()) {
    const record = parseProjectRecord(value);
    if (record) {
      records.set(id, record);
    }
  }
  return records;
}

/** A stored value as a project's record; nothing for one this build cannot read. */
export function parseProjectRecord(value: unknown): ProjectRecord | undefined {
  const parsed = ProjectRecordSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Writes each record whole under its id, with any field a newer build added
 * to the stored one kept. A record that already says the same writes nothing; one stamped `at` older than what the store has is not
 * written.
 */
export function writeProjectRecords(
  store: SyncedStore,
  records: readonly { at?: number; id: string; record: ProjectRecord }[],
): Promise<void> {
  return store.apply(
    records.map(
      ({ at, id, record }): SyncedOp => ({
        ...(at === undefined ? {} : { at }),
        key: id,
        t: "set",
        value: withUnknownFieldsOf(
          store.get(id),
          ProjectRecordSchema.parse(record),
          ProjectRecordSchema.shape,
        ),
      }),
    ),
  );
}
