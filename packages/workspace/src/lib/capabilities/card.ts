import { z } from "zod";

import {
  CARD_COMMAND,
  RUN_CARD_ALREADY_UP,
  RUN_CARD_DEFAULT_ACTION,
  RUN_CARD_DECLINED,
  RUN_CARD_FLAGS,
  RUN_CARD_NO_CARD,
  RUN_CARD_ROLE_REFUSAL,
  RUN_CARD_SUMMARY,
  runCardAsked,
  runCardDetailTooLong,
  runCardTooLong,
} from "../../model-text/commands/card-command";
import { WINDOW_ID } from "../../schemas/window-id";
import { openRunCards, recordRun, runDeclinedSinceTyped } from "../chat/asks";
import {
  RUN_COMMAND_MAX_CHARS,
  RUN_DETAIL_MAX_CHARS,
  runCardsOn,
} from "../chat/run-card";
import { recordRaisedAsk } from "../shell-commands/raised-asks";
import { defineCapability } from "./define";

const NAME = CARD_COMMAND.name;

/**
 * Puts up a run card: a command the agent prepared, which the person runs
 * with one tap on any device, in the chat's own shell on this computer.
 * Nothing runs here; the card's button does (`drive-asks.ts`), and its
 * answer wakes the agent. The turn ends on the call.
 */
export const cardRun = defineCapability({
  input: z.object({
    action: z
      .string()
      .trim()
      .min(1, "run: --action is the button's label: a word or two.")
      .max(24, "run: --action is the button's label: a word or two.")
      .optional()
      .meta({ description: RUN_CARD_FLAGS.action }),
    command: z
      .string({ error: `run: which command? ${NAME} run '<command>'.` })
      .trim()
      .min(1, `run: which command? ${NAME} run '<command>'.`)
      .meta({ description: RUN_CARD_FLAGS.command }),
    detail: z
      .string()
      .trim()
      .min(
        1,
        "run: --detail is empty. Leave it out when there is nothing to show.",
      )
      .optional()
      .meta({ description: RUN_CARD_FLAGS.detail }),
    reason: z
      .string({
        error: `run: --reason is required: one line on what the command does.`,
      })
      .trim()
      .min(1, "run: --reason is required: one line on what the command does.")
      .max(300)
      .meta({ description: RUN_CARD_FLAGS.reason }),
    title: z
      .string({
        error:
          "run: --title is required: what tapping the button does, in a few words.",
      })
      .trim()
      .min(
        1,
        "run: --title is required: what tapping the button does, in a few words.",
      )
      .max(80)
      .meta({ description: RUN_CARD_FLAGS.title }),
  }),
  name: "card.run",
  output: z.string(),
  async run({ action, command, detail, reason, title }, ctx) {
    const refuse = (why: string): never => {
      throw new Error(`Nothing put up: ${why}`);
    };
    if (ctx.chatId === WINDOW_ID) {
      refuse(RUN_CARD_NO_CARD);
    }
    if (command.length > RUN_COMMAND_MAX_CHARS) {
      refuse(runCardTooLong(command.length, RUN_COMMAND_MAX_CHARS));
    }
    if (detail !== undefined && detail.length > RUN_DETAIL_MAX_CHARS) {
      refuse(runCardDetailTooLong(detail.length, RUN_DETAIL_MAX_CHARS));
    }
    if ((await openRunCards(ctx.chatId)).length > 0) {
      refuse(RUN_CARD_ALREADY_UP);
    }
    if (await runDeclinedSinceTyped(ctx.chatId, command)) {
      refuse(RUN_CARD_DECLINED);
    }
    const askId = await recordRun(ctx.asker, {
      ...(action !== undefined && { action }),
      command,
      ...(detail !== undefined && { detail }),
      reason,
      title,
    });
    recordRaisedAsk(askId);
    return runCardAsked(action ?? RUN_CARD_DEFAULT_ACTION);
  },
  summary: RUN_CARD_SUMMARY,
  surfaces: {
    cli: {
      help: "",
      positional: ["command"],
      stdin: "command",
      words: ["card", "run"],
    },
  },
  text: (said) => said,
  where: {
    available: runCardsOn,
    roleRefusal: RUN_CARD_ROLE_REFUSAL,
    roles: ["chat"],
  },
});
