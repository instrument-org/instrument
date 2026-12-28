import { z } from "zod";

import {
  CHATS_ARE_THE_CHATS,
  CHATS_COMMAND,
} from "../../model-text/commands/chats-command";
import { PROJECTS_COMMAND } from "../../model-text/commands/projects-command";
import { type ChatId } from "../../schemas/chat-id";
import { type Schedule } from "../../schemas/schedule";
import { StoreId } from "../../schemas/store-id";
import { recordChatChange } from "../chat-changes";
import { chatModelChoice, setChatSchedule } from "../chat-settings";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { removeUnfinishedChat } from "../chat/branch-chat";
import { ensureChat } from "../chat/chat-records";
import { chatById, renameChat, setChatProject } from "../chat/chats";
import { NEW_CHAT_CAP, takeNewChatSlot } from "../chat/message-cap";
import { newMessage } from "../new-message";
import { isTypedByUser } from "../typed-by-user";
import { getWorkspaceActorRef } from "../workspace-actor-ref";
import { getWorkspaceConfig } from "../workspace-config";
import { newSchedule, scheduleText } from "./chats-schedule";
import { CapabilityFailure, defineCapability } from "./define";
import { NO_PROJECT, projectsInUse } from "./projects";
import { chatModel } from "./task/model-choice";

const NAME = `${CHATS_COMMAND.name} new`;

/** The project a new chat is filed under: the one named, else the starting chat's. */
async function projectFor(
  named: string | undefined,
  own: string | undefined,
): Promise<string | undefined> {
  if (named === undefined) {
    return own;
  }
  if (named === NO_PROJECT) {
    return undefined;
  }
  const wanted = named.trim().toLowerCase();
  const found = (await projectsInUse()).find(
    (each) => each.id === named || each.name.trim().toLowerCase() === wanted,
  );
  if (!found) {
    throw new Error(
      `new: no project named "${named}", so no chat was started. ${PROJECTS_COMMAND.name} list names them.`,
    );
  }
  return found.id;
}

/**
 * Whether another chat's agent started this chat and the person has sent
 * nothing in it since. Such a chat starts none of its own, or chats could go
 * on starting chats with nobody asking.
 */
async function awaitsPerson(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<boolean> {
  const read = await ChatReads.transcript({ chatId, sessionId });
  if (read.isErr()) {
    throw read.error;
  }
  const messages = read.value;
  const isOpening = (message: (typeof messages)[number]) =>
    message.parts.some((part) => part.type === "data-startedFromChat");
  return (
    messages.some(isOpening) &&
    !messages.some(
      (message) =>
        message.role === "user" &&
        !isOpening(message) &&
        isTypedByUser(message),
    )
  );
}

export const chatsNew = defineCapability({
  input: z.object({
    brief: z.string().default(""),
    name: z
      .string({
        error: `new: a name is required: ${NAME} --name '<title>' <<'EOF'.`,
      })
      .trim()
      .min(1, "new: a name is required.")
      .describe("the chat's title, in a few words that say what it is about"),
    project: z
      .string()
      .optional()
      .describe(
        `the project to file it under, or "${NO_PROJECT}"; this chat's when left out`,
      ),
    schedule: z
      .string()
      .optional()
      .describe(
        "where scheduled chats are on, a rule in the form `schedule --help` gives: the chat waits for its first run in place of starting now, and stdin is what each run does",
      ),
  }),
  name: "chats.new",
  output: z.object({ id: z.string(), said: z.string() }),
  async run({ brief, name, project, schedule: rule }, ctx) {
    const words = brief.trim();
    if (!words) {
      throw new Error(
        `new: what the chat is to do is required, on stdin through a quoted heredoc: ${NAME} --name '<title>' <<'EOF'.`,
      );
    }
    if (await awaitsPerson(ctx.chatId, ctx.sessionId)) {
      throw new CapabilityFailure(
        "new: another chat started this one, and the user has sent nothing here yet, so no chat was started. Do the work in this chat, or ask the user here.",
        "refused",
      );
    }
    const now = Date.now();
    if (
      rule !== undefined &&
      getWorkspaceConfig().mayScheduleChats?.() !== true
    ) {
      throw new CapabilityFailure(
        "new: scheduled chats are not available on this computer, so no chat was started.",
        "refused",
      );
    }
    const schedule =
      rule === undefined
        ? undefined
        : newSchedule({ instructions: words, nowMs: now, rule });
    const own = await chatById(ctx.chatId);
    const [filedUnder, { model, modelURI }, choice] = await Promise.all([
      projectFor(project, own?.project),
      chatModel("new", ctx),
      chatModelChoice(ctx.chatId),
    ]);
    if (!takeNewChatSlot(now)) {
      throw new CapabilityFailure(
        `new: ${NEW_CHAT_CAP} chats were started in the last 5 minutes, so this one was not. Start the rest in a few minutes.`,
        "refused",
      );
    }

    const sessionId = StoreId.newSessionId();
    const chatId = await ensureChat(sessionId, name);
    const title = await finishNewChat(chatId, async () => {
      await renameChat(chatId, name);
      if (filedUnder !== undefined) {
        await setChatProject(chatId, filedUnder);
      }
      const made = await newMessage({
        chatId,
        modelChoice: choice ?? null,
        modelURI,
        prompt: words,
        sessionId,
        startedFrom: {
          chat: ctx.chatId,
          title: own?.title ?? ctx.chatId,
          ...(schedule && { waits: true as const }),
        },
      });
      if (made.isErr()) {
        throw made.error;
      }
      const written = await ChatWrites.sendMessage(made.value, chatId);
      if (written.isErr()) {
        throw written.error;
      }
      if (schedule) {
        await schedulesChat(chatId, schedule);
      } else {
        getWorkspaceActorRef().send({
          type: "addMessage",
          value: {
            id: chatId,
            message: written.value,
            model,
            saved: true,
            sessionId,
          },
        });
      }
      return (await chatById(chatId))?.title ?? name;
    });
    recordChatChange({
      after: true,
      before: false,
      chat: chatId,
      field: "created",
      ...(schedule && { schedule: schedule.name }),
      title,
    });
    return {
      id: chatId,
      said: schedule
        ? `Made ${chatId}: ${title}. It starts at its first run.\n${await scheduleText(schedule, now)}`
        : `Started ${chatId}: ${title}. It is working now, as a chat of its own: it answers the user there, and nothing comes back here when it finishes.`,
    };
  },
  summary:
    "Start another chat of the user's, one for each piece of work they asked to have as a chat of its own, now or on a schedule.",
  surfaces: {
    cli: {
      help: `stdin is the new chat's first message. It has none of this conversation, none
of its files and none of the folders allowed here, so say everything the work
needs, with full paths. It runs on this chat's model. Prints the chat's id.
Work the user wants back in this conversation is a task instead.`,
      stdin: "brief",
      words: ["chats", "new"],
    },
  },
  text: ({ said }) => said,
  where: { roleRefusal: CHATS_ARE_THE_CHATS, roles: ["chat"] },
});

async function schedulesChat(chatId: ChatId, schedule: Schedule) {
  const set = await setChatSchedule(chatId, schedule);
  if (set.isErr()) {
    throw set.error;
  }
}

/** Finishes making a chat, or removes the part of it made before `finish` failed. */
async function finishNewChat<T>(
  chatId: ChatId,
  finish: () => Promise<T>,
): Promise<T> {
  try {
    return await finish();
  } catch (error) {
    await removeUnfinishedChat(chatId).catch((unremoved: unknown) => {
      getWorkspaceConfig().captureException(unremoved);
    });
    throw error;
  }
}
