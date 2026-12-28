import ms from "ms";
import { ok } from "neverthrow";
import { z } from "zod";

import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { TOOL_NAMES } from "./name";

// A task's words reach the user only through the report that ends it.
const ROLE_REFUSAL =
  "You are a task the chat started, running in the background, and the user does not read what you write here. Put it in your last message, which the chat reads.";

/**
 * Show the person a message exactly as the agent wrote it, before the turn
 * ends.
 *
 * Newer Claude models return longer text written before a tool call only as a
 * summary, while a call's input arrives whole. The request that streams the
 * call saves its `message` as a text part of the reply (`logic/llm-request.ts`),
 * so everything that reads a reply's words reads these, and the call itself is
 * only the model's record of having sent them.
 */
const sendToUserCapability = defineCapability({
  input: z.object({
    message: z.string().trim().min(1).meta({
      description: "The message, in Markdown.",
    }),
  }),
  name: "chat.send",
  summary: "Shows the person a message word for word before the turn ends.",
  surfaces: {
    tool: {
      description: `Show the user a Markdown message in the chat, word for word, before your turn ends. Text you write before a tool call may reach them only as a short summary. Use this only for what they must read in full by then: the draft, table, amounts or command a card is about, sent just before the card. Never for progress or status notes, or for the answer that ends your turn, which arrives whole. Don't repeat it afterwards.`,
      execute: () => Promise.resolve(ok({ sent: true as const })),
      name: TOOL_NAMES.sendToUser,
      output: z.object({ sent: z.literal(true) }),
      readOnly: true,
      timeoutMs: () => ms("10 seconds"),
      toModelOutput: () => ({
        type: "text",
        value: "The user sees it in the chat, exactly as written.",
      }),
    },
  },
  where: {
    roles: ["chat"],
    roleRefusal: ROLE_REFUSAL,
  },
});

export const SendToUser = modelTool(sendToUserCapability);
