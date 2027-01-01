import { formatDistanceStrict } from "date-fns/formatDistanceStrict";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { MEMORY_COMMAND } from "../commands/memory-command";
import { systemNote } from "./system-note";

type MemoryRow = SessionMessageDataPart.MemoryDataPart["memories"][number];

/** Ends a memory a whole note tells only the start of. */
export const MEMORY_CUT_MARK = "…";

/** How many characters of names a note lists before it counts the rest. */
const NAMES_MAX = 8000;

/**
 * Tells the agent what it remembers about the user: the whole of memory the
 * first time, and after that what was saved, corrected, or forgotten since
 * it was last told. Each memory is its name and what it says; the name is what
 * `instrument memory show` and `instrument memory save` take and what a link to the memory
 * carries, so the note names each one rather than leaving the agent to list
 * them again to find it. Past what a whole note tells in full, a memory is
 * its start, and past those its name, from the names in `told`, so the agent
 * can read the one a request is about.
 *
 * Rows are grouped under the chat they came from and the day, so a chat
 * that saved thirty memories in a sitting names itself once rather than on
 * every row. The part is written only on a change, so a chat is told once
 * and again only when memory changed.
 */
export function memoryModelNote(data: SessionMessageDataPart.MemoryDataPart) {
  if (data.tells === "whole" && data.memories.length === 0) {
    return systemNote`
      Memory is empty now: nothing you remembered about the user is left.
    `;
  }
  const standing = `Each is what was true when it was saved. When one disagrees with what the user says now or a task reports, the present wins, and \`${MEMORY_COMMAND.name} save\` under the same name corrects it.`;
  if (data.tells === "changes") {
    const saved =
      data.memories.length > 0
        ? `\nSaved or corrected:\n${groupedRows(data.memories, data.sentAt)}`
        : "";
    const forgotten =
      data.forgotten.length > 0
        ? `\nForgotten: ${data.forgotten.join(", ")}.`
        : "";
    return systemNote`
      Memory changed since you were last told.${saved}${forgotten}
      ${standing}
    `;
  }
  const count = data.memories.length + data.more;
  return systemNote`
    What you remember about the user, kept for every chat (${count}):
    ${groupedRows(data.memories, data.sentAt)}${startsOnly(data)}${leftOut(data)}
    ${standing}
  `;
}

/** How to read the memories a whole note tells only the start of, where there are any. */
function startsOnly(data: SessionMessageDataPart.MemoryDataPart): string {
  return data.memories.some(({ text }) => text.endsWith(MEMORY_CUT_MARK))
    ? `\nOnly the start is shown of a memory that ends in "${MEMORY_CUT_MARK}": \`${MEMORY_COMMAND.name} show <name>\` has the whole.`
    : "";
}

/** The memories a whole note does not show: by name while the names fit, then by count. */
function leftOut(data: SessionMessageDataPart.MemoryDataPart): string {
  if (data.more === 0) {
    return "";
  }
  const inFull = new Set(data.memories.map(({ name }) => name));
  const names: string[] = [];
  let size = 0;
  for (const name of Object.keys(data.told)) {
    if (inFull.has(name)) {
      continue;
    }
    size += name.length;
    if (size > NAMES_MAX) {
      break;
    }
    names.push(name);
  }
  const named =
    names.length > 0
      ? `\nNot shown: ${names.join(", ")}. Before you answer or start work, read each one whose name bears on it with \`${MEMORY_COMMAND.name} show <name>\`.`
      : "";
  const unnamed = data.more - names.length;
  const counted =
    unnamed > 0
      ? `\n...and ${unnamed} more; \`${MEMORY_COMMAND.name} list\` names them all.`
      : "";
  return `${named}${counted}`;
}

function day(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/**
 * The rows under a heading per source: the chat the run of memories came
 * from and how long ago, or that they came from no chat. A group holds one
 * chat's memories from one day, in the order given, and its "how long ago"
 * is its newest memory's.
 */
function groupedRows(memories: MemoryRow[], sentAt: number): string {
  const groups: { newest: MemoryRow; rows: MemoryRow[]; source: string }[] = [];
  for (const memory of memories) {
    const source = `${memory.from ?? ""}\n${day(memory.at)}`;
    const group = groups.at(-1);
    if (group?.source === source) {
      group.rows.push(memory);
      if (memory.at > group.newest.at) {
        group.newest = memory;
      }
    } else {
      groups.push({ newest: memory, rows: [memory], source });
    }
  }
  return groups
    .map(({ newest, rows }) => {
      // Two stored instants a fixed distance apart, so the words come out the
      // same every time the transcript is rebuilt.
      const when = formatDistanceStrict(new Date(newest.at), new Date(sentAt), {
        addSuffix: true,
      });
      const from = newest.from ? `From "${newest.from}"` : "From no chat";
      const lines = rows.map((row) => `- ${row.name}: ${row.text}`);
      return [`${from}, ${when}:`, ...lines].join("\n");
    })
    .join("\n");
}
