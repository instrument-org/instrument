import { withoutUnseen } from "@instrument-org/shared";

/**
 * Standing instructions as a session is given them: a project's, inlined up
 * to a budget and cut on a paragraph break past it, with where the whole of
 * them is named so the rest is a read away.
 */

/**
 * How much of one set of instructions is inlined unless the caller says, in
 * characters: 10,000 to 13,000 tokens of English, about what other coding
 * agents allow such a file, whose later rules count as much as its first.
 */
export const INSTRUCTIONS_MAX = 40_000;

/**
 * The instructions, trimmed, or nothing where there are none. Characters that
 * draw as nothing are taken out, since a folder from someone else can have an
 * instruction written in them that the person reading the file never sees.
 * Past the budget they end at the last paragraph break within it, and the
 * line after says where the whole of them is.
 */
export function instructionsInContext({
  file,
  instructions,
  max = INSTRUCTIONS_MAX,
}: {
  /**
   * Where the whole of them is, read as "the rest is in …": the file they
   * are in, by its path under the workspace's top level, or the command that
   * prints them.
   */
  file: string;
  instructions: string | undefined;
  /** The most characters inlined. */
  max?: number;
}): string | undefined {
  const trimmed = withoutUnseen(instructions ?? "").trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length <= max) {
    return trimmed;
  }
  const within = trimmed.slice(0, max);
  const lastBreak = within.lastIndexOf("\n\n");
  const kept = lastBreak > 0 ? within.slice(0, lastBreak) : within.trimEnd();
  return `${kept}\n\n[Cut off here: the rest is in ${file}.]`;
}
