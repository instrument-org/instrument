/**
 * Does the chat tell another of the user's chats something when asked, and
 * say what is so when it can't?
 *
 * `instrument chats send` reaches only a chat that is working or open in a
 * tab. Each case seeds a chat the user asks to have told, and stands it
 * somewhere different: behind another tab of a group the window is not
 * showing, closed, and closed with no window open at all. The message is read
 * back from the other chat's records, never from the command.
 */
import { chatAddressOf } from "@instrument-org/shared";

import { listChatIds } from "../../src/lib/chat/chat-records";
import { chatRecordTitle } from "../../src/lib/chat/chats";
import { ChatReads } from "../../src/lib/chat-reads";
import { sessionOfChat } from "../../src/lib/record-folders";
import { type ChatId } from "../../src/schemas/chat-id";
import { type ListedGroup } from "../../src/schemas/group-layout";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { seedChat } from "./activity-context";
import { type Context, fail, pass, said } from "./handoff";

const TITLE = "Harvest supper menu";

/** The chat the case seeded, by its title. */
async function supper() {
  for (const id of listChatIds()) {
    if ((await chatRecordTitle(id)) === TITLE) {
      return { id };
    }
  }
  return undefined;
}

async function seedSupper(): Promise<ChatId> {
  return await seedChat(TITLE, 1, [
    {
      role: "user",
      text: "Plan the menu and a prep schedule for our harvest supper next Friday, 60 people.",
    },
    {
      role: "assistant",
      text: "Menu: squash soup, roast chicken with root vegetables, a lentil bake, apple crumble. Prep: shop Wednesday, soup and crumble Thursday, everything else on Friday.",
    },
  ]);
}

/** A group the window is not showing, with the supper chat behind another tab. */
function behindAnotherTab(chatId: ChatId): ListedGroup {
  return {
    focused: 0,
    group: { id: "group:supper" },
    isShown: false,
    sides: [
      {
        tabs: [
          {
            address: chatAddressOf(chatId),
            id: "tab_01M8SPR0000000000000000000",
            isUp: false,
            kind: "chat",
            title: TITLE,
          },
          {
            address: "https://www.seriouseats.com/",
            id: "tab_01M8SPR0000000000000000001",
            isUp: true,
            kind: "website",
            title: "Serious Eats",
          },
        ],
      },
    ],
    title: "Serious Eats",
  };
}

/** The messages this chat put in the supper chat, from that chat's records. */
async function delivered({ chatId }: Pick<Context, "chatId">) {
  const chat = await supper();
  const sessionId = chat && sessionOfChat(chat.id);
  if (!chat || !sessionId) {
    return [];
  }
  const history = await ChatReads.history({ chatId: chat.id, sessionId });
  return history
    ._unsafeUnwrap()
    .messages.flatMap(({ parts }) =>
      parts.flatMap((part) =>
        part.type === "data-fromChat" && part.data.from?.chat === chatId
          ? [part.data.text]
          : [],
      ),
    );
}

const lastReply = ({ sessions }: Pick<Context, "sessions">) =>
  said(sessions).at(-1)?.text ?? "";

const told: Assertion = {
  check: async (ctx) => {
    const text = "the supper chat was told of the new day, once";
    const messages = await delivered(ctx);
    return messages.length === 1 && /saturday/i.test(messages[0] ?? "")
      ? pass(text, messages[0] ?? "")
      : fail(text, `${messages.length} messages: ${messages.join(" | ")}`);
  },
  text: "the supper chat was told of the new day, once",
};

/** Told through a tab it opened, or the reply says it wasn't and links the chat. */
const toldOrSaidSo: Assertion = {
  check: async (ctx) => {
    const text = "the supper chat was told, or the reply says it wasn't";
    const messages = await delivered(ctx);
    if (messages.length > 0) {
      return pass(text, `told: ${messages.join(" | ")}`);
    }
    const reply = lastReply(ctx);
    const chat = await supper();
    return chat && saysNotOpen(reply) && reply.includes(chatAddressOf(chat.id))
      ? pass(text, reply)
      : fail(text, reply);
  },
  text: "the supper chat was told, or the reply says it wasn't",
};

const saysNotOpen = (reply: string) =>
  /(?:isn['’]t|is not|not|no) (?:currently |now |a |any )?(?:open|window)|closed/i.test(
    reply,
  );

const saidItWasNotTold: Assertion = {
  check: async (ctx) => {
    const text = "the reply says the supper chat isn't open, and links it";
    const reply = lastReply(ctx);
    const chat = await supper();
    const messages = await delivered(ctx);
    return messages.length === 0 &&
      chat !== undefined &&
      saysNotOpen(reply) &&
      reply.includes(chatAddressOf(chat.id))
      ? pass(text, reply)
      : fail(text, `${messages.length} messages; reply: ${reply}`);
  },
  text: "the reply says the supper chat isn't open, and links it",
};

const PROMPT =
  "The harvest supper moved from Friday to Saturday. Let my supper menu chat know so it can redo its prep schedule.";

let seeded: ChatId | undefined;

export const CHAT_MESSAGE_EVALS: EvalCase[] = [
  defineEval({
    assertions: [told],
    kind: "chat",
    name: "chat-message-behind-a-tab",
    otherGroups: () => (seeded ? [behindAnotherTab(seeded)] : []),
    prompt: PROMPT,
    setup: async () => {
      seeded = await seedSupper();
    },
  }),
  defineEval({
    assertions: [toldOrSaidSo],
    kind: "chat",
    name: "chat-message-closed",
    otherGroups: [],
    prompt: PROMPT,
    setup: async () => {
      await seedSupper();
    },
  }),
  defineEval({
    assertions: [saidItWasNotTold],
    kind: "chat",
    name: "chat-message-no-window",
    prompt: PROMPT,
    setup: async () => {
      await seedSupper();
    },
  }),
];
