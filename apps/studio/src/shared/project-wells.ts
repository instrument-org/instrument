import { z } from "zod";

/**
 * The key, in the `layout` kept file, of the projects pinned to the sidebar
 * on this computer as wells, in the sidebar's order: the same for every
 * window. Main is its one writer: a window asks each change by name
 * (`PROJECT_WELL_OPS`). Absent until it is first seeded (the `seed` op).
 */
export const PROJECT_WELLS_KEY = "project-wells.v1";

/**
 * The key, in the `window` kept file, of the wells this window keeps for
 * projects unpinned while it had groups in them, by the same shape as a
 * pinned well (`ProjectWell`). A window writes its own; each entry goes once
 * the project is pinned again or the window has no group left in it. A
 * build that does not know the key shows those groups loose.
 */
export const UNPINNED_WELLS_KEY = "unpinned-wells.v1";

/**
 * One well: the project it shows, by id, and whether its rows are folded
 * under its head. Fields a newer build adds are kept as they are.
 */
const ProjectWellSchema = z.looseObject({
  folded: z.boolean().optional(),
  id: z.string(),
});

export type ProjectWell = z.output<typeof ProjectWellSchema>;

/** Null is a computer whose wells were never seeded. */
type Wells = null | readonly ProjectWell[];

/**
 * The wells kept, or undefined for a value that is not a list of them. An
 * entry that is not a well is left out, and a project listed twice keeps
 * its first place.
 */
export function keptProjectWellsOf(value: unknown): ProjectWell[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const wells: ProjectWell[] = [];
  for (const entry of value) {
    const well = ProjectWellSchema.safeParse(entry).data;
    if (well && !wells.some((each) => each.id === well.id)) {
      wells.push(well);
    }
  }
  return wells;
}

/** How many projects a computer starts with pinned (`seededWellIds`). */
export const SEEDED_WELLS = 5;

const PROJECT_WELL_OPS = {
  /** A well folded or unfolded. */
  fold: (
    wells: Wells,
    { folded, id }: { folded: boolean; id: string },
  ): Wells => {
    const well = wells?.find((each) => each.id === id);
    if (!wells || !well || (well.folded === true) === folded) {
      return wells;
    }
    return wells.map((each) => {
      if (each.id !== id) {
        return each;
      }
      const { folded: _was, ...rest } = each;
      return folded ? { ...rest, folded: true } : rest;
    });
  },
  /**
   * A well moved in front of another, or to the end where `before` names
   * none listed.
   */
  move: (
    wells: Wells,
    { before, id }: { before?: string; id: string },
  ): Wells => {
    const well = wells?.find((each) => each.id === id);
    if (!wells || !well || before === id) {
      return wells;
    }
    const rest = wells.filter((each) => each.id !== id);
    const at = rest.findIndex((each) => each.id === before);
    const moved = rest.toSpliced(at === -1 ? rest.length : at, 0, well);
    return moved.every((each, index) => each === wells[index]) ? wells : moved;
  },
  /** A project pinned as a well at the end, unless it has one. */
  pin: (wells: Wells, { id }: { id: string }): Wells =>
    wells?.some((each) => each.id === id) ? wells : [...(wells ?? []), { id }],
  /**
   * The wells a computer starts with, each open, where it has none kept
   * yet: the first window to read the key asks, and any later ask is the
   * same as none.
   */
  seed: (wells: Wells, { ids }: { ids: readonly string[] }): Wells =>
    wells ?? [...new Set(ids)].map((id) => ({ id })),
  /** A project's well taken out of the sidebar. */
  unpin: (wells: Wells, { id }: { id: string }): Wells =>
    wells?.some((each) => each.id === id)
      ? wells.filter((each) => each.id !== id)
      : wells,
} satisfies Record<string, (wells: Wells, arg: never) => Wells>;

export type ProjectWellOp = keyof typeof PROJECT_WELL_OPS;

/** One change to the wells, as it is asked for and sent. */
export interface ProjectWellCommand {
  arg: unknown;
  op: ProjectWellOp;
}

/** A change by its name and what it is handed, checked together where it is asked for. */
export function projectWellCommand<K extends ProjectWellOp>(
  op: K,
  arg: Parameters<(typeof PROJECT_WELL_OPS)[K]>[1],
): ProjectWellCommand {
  return { arg, op };
}

export function isProjectWellOp(op: string): op is ProjectWellOp {
  return Object.hasOwn(PROJECT_WELL_OPS, op);
}

/** The wells after one change. */
export function applyProjectWellCommand(
  wells: Wells,
  command: ProjectWellCommand,
): Wells {
  // A command read off a wire can no longer be shown to pair its name with
  // what it is handed.
  const change = PROJECT_WELL_OPS[command.op] as (
    wells: Wells,
    arg: unknown,
  ) => Wells;
  return change(wells, command.arg);
}
