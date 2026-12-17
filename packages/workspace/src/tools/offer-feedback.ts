import { APP_NAME } from "@instrument-org/shared";
import ms from "ms";
import { ok } from "neverthrow";
import { dedent } from "radashi";
import { z } from "zod";

import { ChatReads } from "../lib/chat-reads";
import { sessionRole } from "../lib/chat/children";
import {
  feedbackOfferRefusal,
  lastFeedbackOffer,
  recordFeedbackOffer,
} from "../lib/feedback-offers";
import { getCurrentDate } from "../lib/get-current-date";
import { getWorkspaceConfig } from "../lib/workspace-config";
import {
  type BrowserScreenshot,
  BrowserScreenshotSchema,
} from "../lib/browser-screenshot";
import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";

/** The longest write-up a card takes. */
const FEEDBACK_WRITEUP_MAX_LENGTH = 2000;

const OfferFeedbackOutputSchema = z.union([
  z.object({
    offered: z.literal(true),
    /** The person's own message asked to send this, so the card says so and counts toward no limit. */
    asked: z.literal(true).optional(),
    /** The problem report their message names, which what they send answers. */
    report: z.string().optional(),
    /** The picture of the window the chat took answering this message, which the card attaches to the report. */
    picture: BrowserScreenshotSchema.optional(),
    /**
     * What the person did on the card, written onto the call when they do
     * it. The model never reads it, so the call reads the same to it before
     * and after.
     */
    outcome: z.enum(["sent", "dismissed"]).optional(),
  }),
  z.object({
    offered: z.literal(false),
    reason: z.enum(["background", "this-chat", "recent", "off"]),
  }),
]);

/**
 * Offer to send the Instrument team a problem the agent found in the app
 * itself. Like `connect_app`, it puts a card in the chat and returns at once,
 * and what the person does on the card never wakes the chat.
 *
 * Kept rare by refusals rather than by the prompt: once per chat, never from
 * a task, never while the person has turned offers off, and days apart
 * across the workspace (`lib/feedback-offers.ts`). A refused call shows no
 * card.
 *
 * An offer the person asked for skips all of those but the task's and counts
 * toward none. A message of the person's own that names the app and a report
 * to answer is such an ask by itself. For any other, the model says the
 * person asked (`userAsked`) and the chat has to bear it out: a message of
 * the person's own names the app. Either stands until a card has answered it
 * (`askToSend`). Otherwise it is the agent's own offer, with every limit.
 */
const offerFeedbackCapability = defineCapability({
  input: z.object({
    title: z.string().trim().min(1).max(120).meta({
      description:
        "The card's heading: what went wrong and how often, in one plain line: 'The checkout page crashed the browser tab three times in a row'.",
    }),
    reason: z.string().trim().min(1).max(200).meta({
      description:
        "One plain sentence under the heading on why this is Instrument's fault rather than the site's, the user's or yours: 'Other sites loaded fine, so this looks like a bug in Instrument.'",
    }),
    userAsked: z.boolean().optional().meta({
      description:
        "true only when the user's own message asks you to send, or offer to send, something to the Instrument team. The card then always shows, under your reply. Make this call once you know the answer, before you write it, with `title` the answer in one line, `reason` what they asked to send, and `writeup` your answer as you gave it, opening with its conclusion.",
    }),
    windowPicture: z.boolean().optional().meta({
      description:
        "true to attach the picture of the user's window your last `instrument window look` took while answering this message, when it shows the problem. The user sees it on the report and can take it off.",
    }),
    writeup: z.string().trim().min(1).max(FEEDBACK_WRITEUP_MAX_LENGTH).meta({
      description:
        "Plain Markdown facts for the team, a few short lines: what you were doing, what happened (error text verbatim), what you tried, what you did instead. No apology, no guessed cause, nothing about the user the problem doesn't need.",
    }),
  }),
  name: "feedback.offer",
  summary:
    "Offers the person a card to send the Instrument team a problem in the app.",
  surfaces: {
    tool: {
      description: dedent`
        Offer to send the Instrument team a short write-up of something broken in Instrument itself: its browser, shell, file tools, or an app connection failing in a way neither the request nor the site explains. The user sees your heading and reason on a card, can read your write-up, and decides whether to send it with the chat. Not for a site that is down or refuses you, a model refusing, a missing permission, your own mistake, or anything the user did. Also how you send, or offer to send, the team anything the user asks you to, whatever it is about: set userAsked, and ask no question first, since the card is the question. The card is the whole offer, and often none is shown, so your reply carries on with the work. It returns at once.
      `,
      execute: async ({ chatId, input, sessionId }) => {
        if (sessionRole(chatId, sessionId) !== "chat") {
          return ok({ offered: false as const, reason: "background" as const });
        }
        const history = await ChatReads.history({ chatId, sessionId });
        const messages = history.isOk() ? history.value.messages : [];
        const pictureOf = async () => {
          const picture = input.windowPicture
            ? await lookTakenNow({ chatId, sessionId })
            : undefined;
          return picture === undefined ? {} : { picture };
        };
        const ask = askToSend(messages);
        if (ask && (input.userAsked || (ask.report && !ask.answered))) {
          return ask.answered
            ? ok({ offered: false as const, reason: "this-chat" as const })
            : ok({
                asked: true as const,
                offered: true as const,
                ...(ask.report === undefined ? {} : { report: ask.report }),
                ...(await pictureOf()),
              });
        }
        if (offeredIn(messages)) {
          return ok({ offered: false as const, reason: "this-chat" as const });
        }
        const now = getCurrentDate();
        const refusal = feedbackOfferRefusal({
          last: await lastFeedbackOffer(),
          mayOffer: getWorkspaceConfig().mayOfferFeedback?.() ?? true,
          now,
        });
        if (refusal) {
          return ok({ offered: false as const, reason: refusal });
        }
        await recordFeedbackOffer(now);
        return ok({ offered: true as const, ...(await pictureOf()) });
      },
      readOnly: false,
      timeoutMs: () => ms("10 seconds"),
      toModelOutput: ({ output }) => ({
        type: "text",
        value: output.offered
          ? output.asked
            ? "Nothing is sent yet: a card under your reply asks the user whether to send it. The card doesn't show your answer, so end with the whole answer to what they asked, and leave out the card, the team and sending, which the card covers."
            : "The user sees your write-up on a card and decides there, so your reply leaves the card to speak for itself and carries on with the work."
          : output.reason === "background"
            ? "No card: only the chat offers this. Say what broke in your report to the chat."
            : "No card was shown this time, as is usual; your reply carries on with the work.",
      }),
      name: "offer_feedback",
      output: OfferFeedbackOutputSchema,
    },
  },
});

export const OfferFeedback = modelTool(offerFeedbackCapability);

/**
 * The newest picture of the window the session took since the person's
 * newest message: one `instrument window look` gave, which is only ever
 * the chat's, while it answers them.
 */
async function lookTakenNow({
  chatId,
  sessionId,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
}): Promise<BrowserScreenshot | undefined> {
  const turn = await ChatReads.history({
    chatId,
    sessionId,
  }).andThen(({ own: messages }) =>
    ChatReads.withBytes({
      chatId,
      messages: messages.slice(
        messages.findLastIndex((message) => message.role === "user") + 1,
      ),
    }),
  );
  if (turn.isErr()) {
    return undefined;
  }
  return turn.value
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-bash" &&
      part.state === "output-available" &&
      part.output.windowPicture !== undefined
        ? [part.output.windowPicture]
        : [],
    )
    .at(-1);
}

/** Whether the chat already showed a card for an offer the agent made by itself. */
export function offeredIn(messages: readonly SessionMessage.WithParts[]) {
  return messages.some((message) =>
    shownOffers(message).some((offer) => !offer.asked),
  );
}

/** The cards a message's calls showed. */
function shownOffers(message: SessionMessage.WithParts) {
  return message.parts.flatMap((part) =>
    part.type === "tool-offer_feedback" &&
    part.state === "output-available" &&
    part.output.offered
      ? [part.output]
      : [],
  );
}

/** A report named as a link from the team words it: "for report k7q2mxa4hn3w". */
const NAMED_REPORT = /\bfor report\s+([a-z2-7]{12})\b/gi;

/**
 * The person's newest message that names the app, the only kind that can ask
 * to send its team something: whether a card has answered it, and the report
 * it names, if any. Read from their typed words alone, so nothing the agent
 * read or wrote can stand for an ask. Undefined when no message names it.
 */
export function askToSend(
  messages: readonly SessionMessage.WithParts[],
): undefined | { answered: boolean; report: string | undefined } {
  const at = messages.findLastIndex((message) =>
    personWords(message).toLowerCase().includes(APP_NAME.toLowerCase()),
  );
  const message = messages[at];
  if (!message) {
    return undefined;
  }
  return {
    answered: messages
      .slice(at)
      .some((later) => shownOffers(later).some((offer) => offer.asked)),
    report: [...personWords(message).matchAll(NAMED_REPORT)]
      .at(-1)?.[1]
      ?.toLowerCase(),
  };
}

function personWords(message: SessionMessage.WithParts): string {
  return message.role === "user"
    ? message.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
    : "";
}
