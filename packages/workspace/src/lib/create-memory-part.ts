import { isEqual } from "radashi";

import { type SessionHistory } from "./records/fold";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ToldDigests } from "../schemas/told";
import { MEMORY_COMMAND } from "../model-text/commands/memory-command";
import { MEMORY_CUT_MARK } from "../model-text/notes/memory-model-text";
import { cutText } from "./cut-note";
import { partsInWindow } from "./last-told";
import { learnedIn } from "./memory/learned-in";
import {
  listMemoriesAtHand,
  type Memory,
  MEMORY_TEXT_MAX,
  memoryDigests,
  memoryDir,
  MemoryNameSchema,
} from "./memory/store";
import { type SetupChange } from "./setup-changes";
import { report } from "./reporter";
import { truncateAtWordBoundary } from "./sanitize-model-text";

/** How many characters of memories a whole note tells in full, newest first. */
const IN_FULL_MAX = 32_000;
/** How many characters of the memories after those it tells the start of; it names the rest. */
const STARTS_MAX = 8000;
/** How much of a memory its start is: enough for the rule or fact most open with. */
const START_LENGTH = 120;

/**
 * Each memory the session's model was last told of, by name, with a digest of
 * what it held, from the notes in the window it is sent: a whole note says
 * all of memory, a note of changes the memories it names, and the session's
 * own turns what they changed. What only a note a rollover cut told is told
 * again.
 */
function lastToldMemory(history: SessionHistory): ToldDigests {
  return partsInWindow(history, [
    "data-memory",
    "data-setupChanges",
  ]).reduce<ToldDigests>((known, part) => {
    if (part.type === "data-memory" && part.data.tells === "whole") {
      return part.data.told;
    }
    const changed =
      part.type === "data-memory"
        ? {
            ...Object.fromEntries(
              part.data.forgotten.map((name) => [name, null]),
            ),
            ...Object.fromEntries(
              part.data.memories.map(({ name }) => [
                name,
                part.data.told[name] ?? null,
              ]),
            ),
          }
        : (part.data.told?.memory ?? {});
    const next = { ...known };
    for (const [name, digest] of Object.entries(changed)) {
      if (digest === null) {
        delete next[name];
      } else {
        next[name] = digest;
      }
    }
    return next;
  }, {});
}

/**
 * What memory holds, for the turn about to run, on a chat's user message.
 *
 * Attached only when memory changed since this session was last told, the
 * way the browser status is: on the chat's first message, and again after
 * another chat, the user, or a file edit changed it. The first note is the
 * whole of memory; every later one carries only what was saved, corrected,
 * or forgotten since, because each note stays in the chat for good and a
 * chat that outlives many changes would otherwise carry the whole of
 * memory once per change. A change the chat made itself is told by its
 * turn's `data-setupChanges` part (`memoryToldByTurn`), so the note never
 * restates what the agent just did.
 */
export async function createMemoryPart({
  createdAt,
  history,
  messageId,
  sessionId,
}: {
  createdAt: Date;
  /** The session's history the note is worked out from; see `newMessage`. */
  history: SessionHistory;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  try {
    const { memories, notAtHand, unreadable } =
      await listMemoriesAtHand(memoryDir());
    const state = lastToldMemory(history);
    // A memory whose file can't be read just now is taken to hold what the
    // session was last told of it, so it is neither forgotten now nor saved
    // again once it reads.
    const digests = {
      ...Object.fromEntries(
        [...notAtHand, ...unreadable].flatMap((name) =>
          state[name] === undefined ? [] : [[name, state[name]]],
        ),
      ),
      ...memoryDigests(memories),
    };

    // Told nothing is what an empty memory also reads as: a fresh chat with
    // nothing to remember gets no note.
    if (isEqual(state, digests)) {
      return undefined;
    }

    const metadata = {
      createdAt,
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    };
    const sentAt = createdAt.getTime();
    // A chat told nothing yet hears the whole; so does one whose memory is
    // gone, since "empty now" says more than a list of every name forgotten.
    if (Object.keys(state).length === 0 || Object.keys(digests).length === 0) {
      const inFull = memories.slice(
        0,
        countFitting(memories, MEMORY_TEXT_MAX, IN_FULL_MAX),
      );
      const others = memories.slice(inFull.length);
      const started = others.slice(
        0,
        countFitting(others, START_LENGTH, STARTS_MAX),
      );
      return {
        data: {
          forgotten: [],
          memories: [
            ...(await noteRows(inFull)),
            ...(await noteRows(started)).map((row) => ({
              ...row,
              text: startOf(row.text),
            })),
          ],
          more: others.length - started.length,
          sentAt,
          tells: "whole",
          told: digests,
        },
        metadata,
        type: "data-memory",
      };
    }
    return {
      data: {
        forgotten: Object.keys(state).filter((name) => !(name in digests)),
        memories: await noteRows(
          memories.filter(
            (memory) => state[memory.name] !== digests[memory.name],
          ),
        ),
        more: 0,
        sentAt,
        tells: "changes",
        told: digests,
      },
      metadata,
      type: "data-memory",
    };
  } catch (error) {
    report(error);
    return undefined;
  }
}

/**
 * What the session's own turn did to memory, for the turn's
 * `data-setupChanges` part to carry, so the next note does not tell the agent
 * what it did itself: each memory's digest now, `null` for one forgotten.
 * Only those names: a change another chat or the person made meanwhile is
 * still news. Nothing where memory can't be listed, so what the turn did is
 * told again once it can.
 */
export async function memoryToldByTurn(
  changes: SetupChange[],
): Promise<Record<string, string | null> | undefined> {
  const own = changes.filter((change) => change.kind === "memory");
  if (own.length === 0) {
    return undefined;
  }
  const listed = await listMemoriesAtHand(memoryDir()).catch(
    (error: unknown) => {
      report(error);
      return undefined;
    },
  );
  if (!listed) {
    return undefined;
  }
  const { memories, notAtHand, unreadable } = listed;
  const digests = memoryDigests(memories);
  const unread = [...notAtHand, ...unreadable];
  // One that can't be read just now is left as the session knows it.
  return Object.fromEntries(
    own.flatMap(({ name }) =>
      unread.includes(name) ? [] : [[name, digests[name] ?? null]],
    ),
  );
}

/** How many of the memories, from the first, fit in `room` characters at up to `each` of their text. */
function countFitting(memories: Memory[], each: number, room: number): number {
  let size = 0;
  const cutAt = memories.findIndex(({ name, text }) => {
    size += name.length + Math.min(text.length, each);
    return size > room;
  });
  return cutAt === -1 ? memories.length : cutAt;
}

/** A memory's first line or so, ending in the mark the note explains where there is more. */
function startOf(text: string): string {
  return text.length > START_LENGTH
    ? `${truncateAtWordBoundary(text, START_LENGTH)}${MEMORY_CUT_MARK}`
    : text;
}

/** A memory's name as one word of a command, quoted where the person's own file name needs it. */
function asShellWord(name: string): string {
  return MemoryNameSchema.safeParse(name).success
    ? name
    : `'${name.replaceAll("'", `'\\''`)}'`;
}

/** Memories as the note lists them, each by the title its chat goes by now. */
async function noteRows(memories: Memory[]) {
  const titles = await learnedIn(memories);
  return memories.map((memory) => {
    const from = memory.chat && titles.get(memory.chat);
    return {
      at: memory.at,
      ...(from ? { from } : {}),
      name: memory.name,
      // On one line, as each memory is one row of the note's list, and whole
      // for any the app saved: only a longer file written by hand is cut.
      text: cutText(
        memory.text.replaceAll(/\s+/g, " ").trim(),
        MEMORY_TEXT_MAX,
        `\`${MEMORY_COMMAND.name} show ${asShellWord(memory.name)}\` has the rest`,
      ),
    };
  });
}
