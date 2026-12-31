import { APP_NAME } from "@instrument-org/shared";
import { findSecrets } from "@instrument-org/shared/secrets";
import { z } from "zod";

import {
  forgetMemory,
  listDeletedMemories,
  listMemories,
  listMemoriesAtHand,
  type Memory,
  memoryDir,
  memoryHeadline,
  MemoryNameSchema,
  readMemory,
  saveMemory,
} from "../memory/store";
import { learnedIn } from "../memory/learned-in";
import { relatedMemories } from "../memory/related";
import { isRunAlone } from "../schedule/last-run";
import { recordMemoryChange } from "../setup-changes";
import { type ChangeMaker } from "../synced-store/synced-record";
import { APP_COMMAND } from "../../model-text/commands/app-command";
import { MEMORY_COMMAND } from "../../model-text/commands/memory-command";
import { type ChatId } from "../../schemas/chat-id";
import { defineCapability } from "./define";

const NAME = MEMORY_COMMAND.name;

/**
 * Why a task's `memory save` and `memory forget` change nothing: what is kept
 * for every chat is the chat's to decide, from what the task reports.
 */
const MEMORY_IS_THE_CHATS =
  "only the chat saves and forgets memories. Say in your report what the chat should remember or forget.";

/** One memory as a list or a read gives it back. */
const MemoryOutput = z.object({
  name: z.string(),
  /** The day it was saved or last corrected, YYYY-MM-DD. */
  day: z.string(),
  /** The title of the chat it was learned in, as that chat is titled now. */
  learned_in: z.string().optional(),
  /** Its first line, which is the fact when the rest is detail. */
  headline: z.string(),
});

/** A memory whose file can't be read right now, named in a list all the same. */
const UnreadMemory = z.object({ name: z.string(), unread: z.literal(true) });

/** A memory the user deleted, of which its name and when are all that is stored. */
const DeletedMemory = z.object({
  name: z.string(),
  /** When, to the minute, in UTC as the chats' records are. */
  deleted: z.string(),
});

const ShownMemory = MemoryOutput.extend({ text: z.string() });

const Said = z.string();

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function described(
  memory: Memory,
  titles: ReadonlyMap<ChatId, string>,
): z.output<typeof MemoryOutput> {
  const title = memory.chat && titles.get(memory.chat);
  return {
    day: day(memory.at),
    headline: memoryHeadline(memory.text),
    ...(title ? { learned_in: title } : {}),
    name: memory.name,
  };
}

function minute(at: Date): string {
  return `${at.toISOString().slice(0, 16)}Z`;
}

function counted(count: number): string {
  return `${count} ${count === 1 ? "memory" : "memories"}`;
}

/** Where a memory was learned, by the chat's title as it is now, and when. */
function origin(memory: z.output<typeof MemoryOutput>): string {
  return memory.learned_in
    ? `from "${memory.learned_in}" · ${memory.day}`
    : memory.day;
}

/** What a save or a forget in the chat is marked as made by: nothing where the user asked. */
async function changeMaker(chatId: ChatId): Promise<ChangeMaker | undefined> {
  return (await isRunAlone(chatId)) ? "run" : undefined;
}

/** A field naming one memory, with what to do when it is left out. */
function memoryName(verb: string) {
  return z.string({
    error: `${verb}: which memory? ${NAME} list names them.`,
  });
}

function noMemory(name: string): Error {
  return new Error(`no memory named "${name}". ${NAME} list names them.`);
}

/**
 * Why a memory is still there when the Trash refused its file: the app
 * moves it there itself, so no folder the agent asks for changes that, and
 * a file moved by hand leaves Memory with no way back.
 */
function notForgotten(error: unknown): Error {
  const why = error instanceof Error ? error.message : String(error);
  return new Error(
    `${why}\nThe memory is kept. ${APP_NAME} moves memory files to the Trash itself, so no folder permission fixes this. The user doesn't know forgetting failed. Never move or delete memory files by hand.`,
  );
}

export const memoryList = defineCapability({
  input: z.object({}),
  name: "memory.list",
  output: z.array(z.union([MemoryOutput, UnreadMemory, DeletedMemory])),
  async run(_input, ctx) {
    const { memories, notAtHand, unreadable } =
      await listMemoriesAtHand(memoryDir());
    const titles = await learnedIn(memories);
    // Only a run goes back through chats from before the user deleted
    // something. Anywhere else a save is of what they just said.
    const deleted = (await isRunAlone(ctx.chatId))
      ? await listDeletedMemories(memoryDir())
      : [];
    return [
      ...memories.map((memory) => described(memory, titles)),
      ...[...notAtHand, ...unreadable]
        .toSorted()
        .map((name) => ({ name, unread: true as const })),
      ...deleted.map(({ at, name }) => ({ deleted: minute(at), name })),
    ];
  },
  summary:
    "Everything you remember about the user, newest first: its name, the chat it came from, when, and the memory's first line.",
  surfaces: {
    cli: { help: "", words: ["memory", "list"] },
    script: {},
  },
  text(listed) {
    const memories = listed.flatMap((memory) =>
      "headline" in memory ? [memory] : [],
    );
    const unread = listed.flatMap((memory) =>
      "unread" in memory ? [memory.name] : [],
    );
    const deleted = listed.flatMap((memory) =>
      "deleted" in memory ? [memory] : [],
    );
    return [
      ...(memories.length === 0 && unread.length === 0
        ? [`Nothing remembered yet. ${NAME} save <name> keeps something.`]
        : []),
      ...(memories.length > 0
        ? [
            `${counted(memories.length)}, newest first (${NAME} show <name> for one whole):`,
            ...memories.map(
              (memory) =>
                `  ${memory.name}  ${origin(memory)}\n    ${memory.headline}`,
            ),
          ]
        : []),
      ...(unread.length > 0
        ? [
            `${memories.length > 0 ? `${unread.length} more` : counted(unread.length)} can't be read right now: ${unread.join(", ")}`,
          ]
        : []),
      ...(deleted.length > 0
        ? [
            "Deleted by the user, newest first, by name alone. Don't save what one of these says, under any name, unless the user has said it again since the time beside it:",
            ...deleted.map((memory) => `  ${memory.name}  ${memory.deleted}`),
          ]
        : []),
    ].join("\n");
  },
});

export const memoryShow = defineCapability({
  input: z.object({ name: memoryName("show") }),
  name: "memory.show",
  output: ShownMemory,
  async run({ name }) {
    const memory = await readMemory(memoryDir(), name);
    if (!memory) {
      throw noMemory(name);
    }
    return {
      ...described(memory, await learnedIn([memory])),
      text: memory.text,
    };
  },
  summary: "One memory, whole.",
  surfaces: {
    cli: { help: "", positional: ["name"], words: ["memory", "show"] },
    script: { positional: ["name"] },
  },
  text: (memory) => `${memory.name}  ${origin(memory)}\n\n${memory.text}`,
});

export const memorySave = defineCapability({
  input: z.object({
    name: z.string({ error: "save: a name is required." }),
    text: z.string().default(""),
  }),
  name: "memory.save",
  output: Said,
  async run({ name, text }, ctx) {
    const before = await readMemory(memoryDir(), name);
    const parsedName = MemoryNameSchema.safeParse(name);
    if (!before && !parsedName.success) {
      throw new Error(
        `save: "${name}" is not a name a memory can have. ${parsedName.error.issues[0]?.message ?? ""}`.trim(),
      );
    }
    const body = text.trim();
    if (!body) {
      throw new Error(
        "save: the memory is required, on stdin through a quoted heredoc.",
      );
    }
    const secrets = [...new Set(findSecrets(body).map(({ label }) => label))];
    if (secrets.length > 0) {
      throw new Error(
        `save: not saved, it has a secret in it (${secrets.join(", ")}). A memory never keeps a key or password: save the fact without it. A service's key belongs to its app (\`${APP_COMMAND.name} new\`).`,
      );
    }
    const { memory, replaced } = await saveMemory(memoryDir(), {
      by: await changeMaker(ctx.chatId),
      chat: ctx.chatId,
      name,
      text: body,
    });
    recordMemoryChange(memory.name, {
      after: memory.text,
      before: before?.text ?? null,
    });
    if (replaced && before) {
      return `Replaced "${memory.name}" (was: ${memoryHeadline(before.text)}): ${memoryHeadline(memory.text)}`;
    }
    const saved = `Saved "${memory.name}": ${memoryHeadline(memory.text)}`;
    const related = relatedMemories(memory, await listMemories(memoryDir()));
    if (related.length === 0) {
      return saved;
    }
    const titles = await learnedIn(related);
    return `${saved}\nOther memories on this:\n${related
      .map((other) => {
        const shown = described(other, titles);
        return `  ${shown.name}  ${origin(shown)}\n    ${shown.headline}`;
      })
      .join(
        "\n",
      )}\nWhere one of them now says otherwise, correct it (save to its name) or forget it.`;
  },
  summary: "Keep something for every chat to come.",
  surfaces: {
    cli: {
      help: `The name is a slug saying what it is about (pacific-time, no-stevia); saving
to a name that exists replaces what it held, which is how a memory is
corrected. Write the memory to the user ("You are on Pacific
time and mornings are best for calls"), on stdin through a quoted heredoc
so the shell leaves it alone, or as one quoted argument.`,
      positional: ["name", "text"],
      rest: true,
      stdin: "text",
      words: ["memory", "save"],
    },
  },
  text: (said) => said,
  where: { roleRefusal: MEMORY_IS_THE_CHATS, roles: ["chat"] },
});

export const memoryForget = defineCapability({
  input: z.object({ name: memoryName("forget") }),
  name: "memory.forget",
  output: Said,
  async run({ name }, ctx) {
    const memory = await forgetMemory(memoryDir(), name, {
      by: await changeMaker(ctx.chatId),
      trash: ctx.services.trash,
    }).catch((error: unknown) => {
      throw notForgotten(error);
    });
    if (!memory) {
      throw noMemory(name);
    }
    recordMemoryChange(memory.name, { after: null, before: memory.text });
    return `Forgot "${memory.name}": ${memoryHeadline(memory.text)}`;
  },
  summary: "Drop it.",
  surfaces: {
    cli: { help: "", positional: ["name"], words: ["memory", "forget"] },
  },
  text: (said) => said,
  where: { roleRefusal: MEMORY_IS_THE_CHATS, roles: ["chat"] },
});
