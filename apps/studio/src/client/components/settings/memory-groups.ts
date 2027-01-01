import { countToldInFull, type Memory } from "@instrument-org/workspace/client";

/** A run of memories one chat saved on one day, in the order the list gave them. */
export interface MemoryGroup {
  /** The chat they came from; none for memories saved outside a chat. */
  chat: Memory["chat"];
  key: string;
  memories: Memory[];
  /** When the group's newest memory was saved, which its heading shows. */
  newest: number;
}

/**
 * The list cut into runs of one chat and one local day, the way the chat's
 * own memory note groups them: a chat that saved thirty memories in a
 * sitting is named once over the thirty rather than on every row. Only
 * neighbors join, so the list keeps its order and a chat that saved again a
 * week later starts a group of its own.
 */
export function groupMemories(memories: Memory[]): MemoryGroup[] {
  const groups: MemoryGroup[] = [];
  let lastSource: string | undefined;
  for (const memory of memories) {
    const source = [memory.chat ?? "", new Date(memory.at).toDateString()].join(
      "\u0000",
    );
    const group = groups.at(-1);
    if (group && source === lastSource) {
      group.memories.push(memory);
      group.newest = Math.max(group.newest, memory.at);
    } else {
      groups.push({
        chat: memory.chat,
        // The first memory's name, since a name is in one group only.
        key: memory.name,
        memories: [memory],
        newest: memory.at,
      });
    }
    lastSource = source;
  }
  return groups;
}

/**
 * A memory's name as a list shows it: its file's slug in words, the first
 * one capitalized (`gluten-free-diet` reads "Gluten free diet").
 */
export function memoryLabel(name: string) {
  const words = name.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Whether a memory's name or text holds the search, ignoring case. */
export function memoryMatches(memory: Memory, query: string) {
  const needle = query.trim().toLowerCase();
  return (
    !needle ||
    memory.text.toLowerCase().includes(needle) ||
    memory.name.toLowerCase().includes(needle)
  );
}

/**
 * The pick after a group's box is pressed: every memory in the group when
 * any of them was unpicked, and none of them when all of them were.
 */
export function toggleGroup(
  picked: ReadonlySet<string>,
  names: string[],
): ReadonlySet<string> {
  const next = new Set(picked);
  if (names.every((name) => picked.has(name))) {
    for (const name of names) {
      next.delete(name);
    }
  } else {
    for (const name of names) {
      next.add(name);
    }
  }
  return next;
}

/** How many memories saved since the last clean-up bring its offer back. */
const CLEAN_UP_AFTER = 20;

/** How many memories in all make the list worth cleaning up. */
const CLEAN_UP_AT = 50;

/**
 * Whether the Memory page offers a chat that cleans the list up, and why.
 *
 * Only memories saved after `since` count: the last clean-up or the last
 * time the offer was dismissed. Twenty of them bring it back once the list
 * has fifty in all. A run of twenty from one chat in one sitting, the shape
 * of an import, brings it back at any size, since an import is when
 * memories most often repeat ones already there. `batch` is that run's size,
 * or null when the list's size is the reason.
 *
 * So do twenty once there are more than a new chat is told in full, which
 * `isPastFull` says and which comes before either reason.
 */
export function cleanUpOffer(
  memories: Memory[],
  since: number,
): null | { batch: null | number; isPastFull: boolean } {
  const newer = memories.filter((memory) => memory.at > since);
  if (newer.length < CLEAN_UP_AFTER) {
    return null;
  }
  if (countToldInFull(memories) < memories.length) {
    return { batch: null, isPastFull: true };
  }
  const [latest] = groupMemories(memories);
  if (
    latest &&
    latest.memories.length >= CLEAN_UP_AFTER &&
    latest.memories.every((memory) => memory.at > since)
  ) {
    return { batch: latest.memories.length, isPastFull: false };
  }
  return memories.length >= CLEAN_UP_AT
    ? { batch: null, isPastFull: false }
    : null;
}
