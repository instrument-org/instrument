import { chatAddressOf } from "@instrument-org/shared";
import { z } from "zod";

import { FOLDER_VARIABLES } from "../../constants";
import {
  CHATS_ARE_THE_CHATS,
  CHATS_COMMAND,
} from "../../model-text/commands/chats-command";
import { WINDOW_COMMAND } from "../../model-text/commands/window-command";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { isWorking } from "../chat/activity";
import { chatOpenness } from "../chat/chat-liveness";
import { type Chat, chatById } from "../chat/chats";
import { MESSAGE_CAP, takeMessageSlot } from "../chat/message-cap";
import { openAsksOf } from "../chat/open-asks";
import {
  isSendingUnattended,
  UNATTENDED_MESSAGE_CAP,
} from "../chat/unattended-messages";
import { openTurnsElsewhere } from "../chat/open-elsewhere";
import { cardNamed } from "../chat/wake";
import { resolveChat, sessionOfChat } from "../record-folders";
import { recordChatMessageSent } from "../shell-commands/chat-messages-sent";
import { type TabHost } from "../tab-host";
import { type Workspace } from "../workspace";
import { CapabilityFailure, defineCapability } from "./define";
import { deliver } from "./task/delivery";
import { messagedChatModel } from "./task/model-choice";

const NAME = `${CHATS_COMMAND.name} send`;

/**
 * Why a chat takes no message from another chat now, in words for the agent
 * sending it, or undefined when it does: one at work here, or with a tab in
 * any tab group here. Any other chat would start up where the user can't see
 * it. Asked at every send, since a list read earlier may have gone stale.
 */
async function whyNotNow(
  chat: Chat,
  sessionId: StoreId.Session,
  askedBy: ChatId,
  {
    tabHost,
    workspace,
  }: { tabHost: Pick<TabHost, "tabs">; workspace: Workspace },
): Promise<string | undefined> {
  const named = `${chat.id} ("${chat.title}")`;
  const link = `[${chat.title}](${chatAddressOf(chat.id)})`;
  const records = `Its whole conversation is in "$${FOLDER_VARIABLES.chats}/${chat.id}": read what you need there and do the work here.`;
  const [elsewhere] = await openTurnsElsewhere(chat.id, sessionId);
  if (elsewhere) {
    return `${named} is working on ${elsewhere.computer.name}, and a message from this computer can't reach it there. ${records}`;
  }
  if (isWorking(workspace, chat.id)) {
    return undefined;
  }
  switch (await chatOpenness(tabHost, chat.id, askedBy)) {
    case "open": {
      return undefined;
    }
    case "closed": {
      return `${named} is not open in any tab and not working, so a message would start it where the user can't see it. ${records} If the user asked for that chat itself to be told, open it beside this one with \`${WINDOW_COMMAND.name} show ${chatAddressOf(chat.id)}\` and send again. If it can't be opened, tell the user it isn't open and link it for them to open: ${link}.`;
    }
    case "none": {
      return `${named} is not open: no window is open on this computer, so no chat can be opened or seen now, and it is not working. ${records} If the user asked for that chat itself to be told, say it wasn't, because it isn't open, and link it: ${link}.`;
    }
    case "unanswered": {
      return `${named} is not working, and the window did not answer in time, so whether it is open is not known. Send again in a moment; don't tell the user it is closed.`;
    }
  }
}

export const chatsSend = defineCapability({
  input: z.object({
    chat: z.string({
      error: `send: which chat? ${CHATS_COMMAND.name} list names them.`,
    }),
    message: z.string().default(""),
    now: z.boolean().default(false).meta({
      description:
        "Stop the step it is on and have it read the message at once: only for something that makes the work under way there wrong.",
    }),
  }),
  name: "chats.send",
  output: z.object({
    /** The cards it still waits on the user to answer. */
    cards: z.array(z.string()),
    id: z.string(),
    now: z.boolean(),
    /** Whether its own turn was under way when the message reached it. */
    running: z.boolean(),
    title: z.string(),
  }),
  async run({ chat: named, message, now }, ctx) {
    const text = message.trim();
    if (!text) {
      throw new Error(
        `send: a message is required, on stdin through a quoted heredoc: ${NAME} <chat> <<'EOF'.`,
      );
    }
    const chatId = resolveChat(named);
    const chat = chatId && (await chatById(ctx.services.workspace, chatId));
    const sessionId = chatId && sessionOfChat(chatId);
    if (!chat || !sessionId) {
      throw new Error(
        `send: no chat with the id ${named}. ${CHATS_COMMAND.name} list names them.`,
      );
    }
    if (chat.id === ctx.chatId) {
      throw new Error("send: that is this chat. Say it in your reply.");
    }
    const refused = await whyNotNow(chat, sessionId, ctx.chatId, ctx.services);
    if (refused !== undefined) {
      throw new CapabilityFailure(`send: not sent. ${refused}`, "refused");
    }
    if (await isSendingUnattended(ctx.chatId, chat.id)) {
      throw new CapabilityFailure(
        `send: not sent. This chat has had ${UNATTENDED_MESSAGE_CAP} messages from other chats since the user last wrote here or in ${chat.id}, so it sends none until they do. Stop here and tell the user where the chats stand.`,
        "refused",
      );
    }
    const modelChoice = await messagedChatModel("send", {
      chatId: chat.id,
      models: ctx.services.models,
    });
    if (!takeMessageSlot(sessionId)) {
      throw new CapabilityFailure(
        `send: not sent. ${chat.id} has had ${MESSAGE_CAP} messages in the last 5 minutes. Stop here and tell the user where the two chats stand.`,
        "refused",
      );
    }
    const own = await chatById(ctx.services.workspace, ctx.chatId);
    const { running } = await deliver({
      from: { chat: ctx.chatId, title: own?.title ?? ctx.chatId },
      interrupt: now,
      modelChoice,
      prompt: text,
      services: ctx.services,
      to: { chatId: chat.id, id: sessionId },
    });
    recordChatMessageSent({ chat: chat.id, text, title: chat.title });
    return {
      cards: (await openAsksOf(chat.id, sessionId)).map(cardNamed),
      id: chat.id,
      now,
      running,
      title: chat.title,
    };
  },
  summary:
    "Tell another of the user's chats something its work needs, or ask it something only its agent can settle.",
  surfaces: {
    cli: {
      help: `stdin is the message, said to stand alone: that chat has none of this
conversation. It goes only to a chat working now or open in a tab, one behind
other tabs included; a closed chat is refused and never started. What was said
or done in any chat is read from $${FOLDER_VARIABLES.chats}/<id> without asking it. The user sees
the message in both chats, so it needs no permission, and it never carries
their yes: a chat asks for that itself. An answer, if you asked for one, arrives
here as a message of its own, so end your turn rather than wait for it.`,
      positional: ["chat", "message"],
      rest: true,
      stdin: "message",
      words: ["chats", "send"],
    },
  },
  text: ({ cards, id, now, running, title }) =>
    `Sent to ${id}: ${title}. ${
      running
        ? now
          ? "The step it was on was stopped, and it takes this up now."
          : `It is working and reads this at its next step.`
        : "It was idle and is working on this now."
    } Nothing comes back here when it finishes unless it writes to this chat.${
      cards.length > 0
        ? ` It still waits on the user's answer (${cards.join("; ")}), which your message does not give.`
        : ""
    }`,
  where: { roleRefusal: CHATS_ARE_THE_CHATS, roles: ["chat"] },
});
