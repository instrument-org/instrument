import { z } from "zod";

/** One sentence or line that changed: added with no `before`, removed with no `after`. */
const TextEditSchema = z.object({
  after: z.string().optional(),
  before: z.string().optional(),
});

export type TextEdit = z.output<typeof TextEditSchema>;

/** What a turn did to what a skill says, for the card under its reply. */
export const SkillTextChangeSchema = z.object({
  /** What a skill the turn made is for, in its own words. */
  description: z.string().optional(),
  /** What changed in a skill that was there. Empty where only its other files did. */
  edits: z.array(TextEditSchema).optional(),
  /** How many edits there were past the ones kept. */
  moreEdits: z.number().int().positive().optional(),
});

export type SkillTextChange = z.output<typeof SkillTextChangeSchema>;
