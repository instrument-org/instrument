import { z } from "zod";

/**
 * One question the agent puts to the person on a `choose` card, as the
 * call's input has it. Apart from the tool so the ask that records the card
 * can name it.
 */

const ChoiceSchema = z.object({
  description: z.string().optional().meta({
    description:
      "A short line under the label saying what picking it means, when the label alone does not",
  }),
  detail: z.string().optional().meta({
    description:
      "Markdown shown beside the choices while this one is pointed at: a table, code, a layout, a mockup, or a picture as `![](</full/path.png>)`",
  }),
  label: z
    .string()
    .meta({ description: "The choice as the card shows it, in a few words" }),
});

/** One question on a `choose` card, with its choices. */
export const ChooseQuestionSchema = z.object({
  choices: z.array(ChoiceSchema).min(2).meta({
    description: "The choices to pick from, two or more",
  }),
  header: z.string().meta({
    description:
      "One to three words naming what the question decides ('Team size'), shown as its tab when the card asks more than one",
  }),
  multiSelect: z.boolean().optional().meta({
    description:
      "True unless the choices exclude each other. Which things to include, install, or do (items, activities, days) take several; one tone, one date, or yes and no take one",
  }),
  question: z.string().meta({
    description:
      "One sentence ending in a question mark, which the card shows as plain text. What the user needs to know to answer (what you found, prices, what was refused) goes in a send_to_user call just before the card",
  }),
});

export type ChooseQuestion = z.output<typeof ChooseQuestionSchema>;
