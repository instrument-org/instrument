import { parse as parseYaml } from "yaml";
import { z } from "zod";

import { splitFrontMatter } from "@instrument-org/shared";

import { isRecord } from "../is-record";

/**
 * A project's `AGENTS.md`: the standing instructions every chat under the
 * project is read with, and nothing else the app writes. Another agent opened
 * in the folder reads them as its own, and an edit there, by hand or by that
 * agent, is the project's instructions and can change nothing else.
 *
 * The rest of a project (its id, mark, tint, about line, when it was made,
 * whether it was retired) is in the projects store (`project-records.ts`).
 * The 2.0 betas kept it as plain YAML front matter over the instructions. A key in the front matter this build does not
 * know is the person's, or another program's, and stays in the file.
 *
 * The folders a project has name paths on one computer and are kept in that
 * computer's machine folder, so an edit to this file never opens a folder.
 */

/** Where the person's projects are, and the one file that says a folder is one. */
export {
  PROJECT_FILE_NAME,
  PROJECT_ID_FILE_NAME,
  PROJECTS_FOLDER_NAME,
} from "../../constants";

/**
 * The front-matter keys earlier builds wrote, and so the ones that are nobody
 * else's.
 * `projectId` is the 1.x project a build that called projects topics joined
 * one to.
 */
const OWN_KEYS = new Set([
  "about",
  "color",
  "created",
  "emoji",
  "icon",
  "id",
  "projectId",
  "retired",
]);

/** Everything about a project but its name. */
export const ProjectFileSchema = z.object({
  /** The agent's line about what goes here, for later. */
  about: z.string().optional(),
  /** The tint its mark is drawn on. */
  color: z.string().optional(),
  /** When it was made, kept so the menus stay in the order they were made in. */
  created: z.date(),
  /** What stands for it: one emoji, chosen when it was made. */
  emoji: z.string().optional(),
  /**
   * What stands for it in place of an emoji: a Phosphor icon by its name
   * (`books`), drawn in its color. A project has one or the other.
   */
  icon: z.string().optional(),
  id: z.string(),
  /** The standing words for work under it, its `AGENTS.md`; empty for most projects. */
  instructions: z.string().optional(),
  /** The 1.x project it was made from or joined to. */
  legacyId: z.string().optional(),
  /**
   * Front matter in its `AGENTS.md` this build does not know, kept as it was
   * found when the app writes the instructions. The file is written by more
   * than the app: the person with an editor, another agent, a newer build.
   * Dropping a key on the way through would lose their work silently.
   */
  others: z.record(z.string(), z.unknown()).optional(),
  /** Out of the menus, with the chats that carry it left alone. */
  retired: z.boolean().optional(),
});

type ProjectFile = z.output<typeof ProjectFileSchema>;

/**
 * A moment as a project keeps it: to the second, which is all `created` ever
 * held, so the project in hand and the project read back are the same project.
 */
export function toTheSecond(at: Date): Date {
  return new Date(Math.floor(at.getTime() / 1000) * 1000);
}

/** A project's file as read, which names an `id` only where an earlier build wrote one. */
export type ProjectFileRead = Omit<ProjectFile, "id"> & { id?: string };

/**
 * A project from the bytes of its file, front matter an earlier build wrote
 * included. A file with no front matter, or with a block that is not YAML,
 * is all instructions, so nothing the person wrote is lost when the app next
 * writes the file.
 *
 * `at` is when the file was last written, which stands in for the `created`
 * the front matter does not hold.
 */
export function parseProjectFile(
  text: string,
  { at }: { at: Date },
): ProjectFileRead {
  const normalized = text.replaceAll("\r\n", "\n");
  const split = splitFrontMatter(normalized);
  if (split.ok) {
    try {
      const parsed = parseYaml(split.block) as unknown;
      if (isRecord(parsed)) {
        return fieldsOf(parsed, { at, instructions: split.body });
      }
    } catch {
      // Not YAML: the block stays in the instructions, as the person wrote it.
    }
  }
  return fieldsOf({}, { at, instructions: normalized });
}

function fieldsOf(
  front: Record<string, unknown>,
  { at, instructions }: { at: Date; instructions: string },
): ProjectFileRead {
  const others = Object.fromEntries(
    Object.entries(front).filter(([key]) => !OWN_KEYS.has(key)),
  );
  const about = words(front.about);
  const color = words(front.color);
  const emoji = words(front.emoji);
  const icon = words(front.icon);
  const id = words(front.id);
  const legacyId = words(front.projectId);
  const standing = instructions.trim();
  return {
    ...(about ? { about } : {}),
    ...(color ? { color } : {}),
    created: toTheSecond(dateOf(front.created) ?? at),
    ...(emoji ? { emoji } : {}),
    ...(icon ? { icon } : {}),
    ...(id ? { id } : {}),
    ...(legacyId ? { legacyId } : {}),
    ...(standing ? { instructions: standing } : {}),
    ...(Object.keys(others).length > 0 ? { others } : {}),
    ...(front.retired === true ? { retired: true } : {}),
  };
}

function dateOf(value: unknown): Date | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value);
  }
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) {
    return new Date(Date.parse(value));
  }
  return undefined;
}

/** A front-matter value as the text it names, or nothing where it names none. */
function words(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
