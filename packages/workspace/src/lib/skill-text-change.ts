import { type SkillTextChange } from "../schemas/text-edit";
import { parseFrontmatter } from "./skills";
import { textEdits } from "./text-edits";

/** The most edits a turn's record has for one skill; the rest are counted. */
const EDITS_KEPT = 20;

/** The longest a kept sentence is, since a line of a skill can be a page. */
const LONGEST_KEPT = 400;

/**
 * Compares a skill's `SKILL.md` before a turn (`null` for a skill the turn
 * made) and after it. Nothing where either couldn't be read, so the card
 * never says that nothing changed when it doesn't know.
 */
export function skillTextChange({
  after,
  before,
}: {
  after: string | undefined;
  before: null | string | undefined;
}): SkillTextChange | undefined {
  if (after === undefined || before === undefined) {
    return undefined;
  }
  if (before === null) {
    const now = parseFrontmatter(after);
    return now.ok ? { description: clipped(now.description) } : undefined;
  }
  const edits = textEdits(wordsOf(before), wordsOf(after));
  return {
    edits: edits.slice(0, EDITS_KEPT).map((edit) => ({
      ...(edit.after !== undefined && { after: clipped(edit.after) }),
      ...(edit.before !== undefined && { before: clipped(edit.before) }),
    })),
    ...(edits.length > EDITS_KEPT && { moreEdits: edits.length - EDITS_KEPT }),
  };
}

/** What a skill says: its description, then its instructions, without the YAML around them. */
function wordsOf(raw: string): string {
  const read = parseFrontmatter(raw);
  return read.ok ? `${read.description}\n${read.body}` : raw;
}

function clipped(text: string): string {
  return text.length > LONGEST_KEPT
    ? `${text.slice(0, LONGEST_KEPT).trimEnd()}…`
    : text;
}
