import ms from "ms";
import { ok } from "neverthrow";
import { z } from "zod";

import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { recordPick } from "../lib/chat/asks";
import { ABOVE_REPLY_BOX } from "../lib/screen-words";
import { TOOL_NAMES } from "./name";

// The card is the chat's, and what the person picks arrives as their message to it.
const ROLE_REFUSAL =
  "You are a task the chat started, running in the background, where nobody sees a card. End your last message with a needs fence naming the file you need from the user, and the chat asks them for it.";

/**
 * Ask the person to choose files or photos themselves, on a card in the
 * chat that opens the system's open panel or the Photos library's picker
 * on the computer the chat runs on.
 *
 * The call returns at once and the turn ends on it: it raises a `pick` ask
 * by its part's id. What the person picks is copied into the chat's
 * attachments and sent as their message, which moves the card past, so
 * nothing answers the ask and no folder opens to the chat.
 */
const pickFilesCapability = defineCapability({
  input: z.object({
    of: z.enum(["files", "photos"]).meta({
      description:
        "files: the computer's open panel, for any file. photos: the Photos library's picker, on a Mac.",
    }),
    what: z.string().trim().min(1).max(80).meta({
      description:
        "What they should choose, in a few words the card shows after 'Choose': 'your signed lease', 'the whiteboard photo from Tuesday'.",
    }),
    why: z.string().trim().min(1).max(160).meta({
      description:
        "One sentence the card shows under it: why you can't get them yourself and what you will do with them. 'Your Downloads folder is closed to Instrument, so the report is built from these.'",
    }),
  }),
  name: "asks.pick",
  summary: "Asks the person to choose files or photos themselves on a card.",
  surfaces: {
    tool: {
      description: `Put a card in the chat asking the user to choose files or photos themselves, several at once if they like. What they choose is copied to the chat and reaches you later as their message with the files attached. Your turn ends on this call. A last resort, rare: first look yourself (the folders you can reach, Spotlight, the Photos app when it is set up), and when the file is likely in a folder you can't open, ask for that folder with ${TOOL_NAMES.askPermission}. Put this card up only when the user said not now on that folder's card, when nothing you can reach has it and no folder is the one to ask for, or when they say they would rather choose it themselves. In those cases call this, after telling the user in your message why: a reply asking them to attach or choose the file gives them nothing to click. Never for a folder.`,
      execute: async ({
        chatId,
        input,
        messageId,
        partId,
        sessionId,
        signal,
      }) => {
        if (input.of === "photos" && process.platform !== "darwin") {
          return ok({
            message:
              "The Photos picker is only on a Mac. Ask for files instead.",
            state: "refused" as const,
          });
        }
        await recordPick(
          { chatId, messageId, partId, sessionId, signal },
          input,
        );
        return ok({ state: "asked" as const });
      },
      name: TOOL_NAMES.pickFiles,
      output: z.discriminatedUnion("state", [
        z.object({ state: z.literal("asked") }),
        z.object({ message: z.string(), state: z.literal("refused") }),
      ]),
      readOnly: true,
      timeoutMs: () => ms("10 seconds"),
      toModelOutput: ({ input, output }) =>
        output.state === "asked"
          ? {
              type: "text",
              value: `The user now sees a card ${ABOVE_REPLY_BOX} to choose ${input.what}. What they choose reaches you as a message of their own with the files attached.`,
            }
          : { type: "error-text", value: output.message },
    },
  },
  where: {
    roles: ["chat"],
    roleRefusal: ROLE_REFUSAL,
  },
});

export const PickFiles = modelTool(pickFilesCapability);
