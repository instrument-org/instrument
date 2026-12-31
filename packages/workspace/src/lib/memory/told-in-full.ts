/** How much one memory may hold. A memory is a fact, not a document. */
export const MEMORY_TEXT_MAX = 2000;

/** How many characters of memories a new chat is told in full, newest first. */
const IN_FULL_MAX = 32_000;

/** How many of the memories, newest first, a new chat is told in full. */
export function countToldInFull(
  memories: { name: string; text: string }[],
): number {
  return countFitting(memories, MEMORY_TEXT_MAX, IN_FULL_MAX);
}

/** How many of the memories, from the first, fit in `room` characters at up to `each` of their text. */
export function countFitting(
  memories: { name: string; text: string }[],
  each: number,
  room: number,
): number {
  let size = 0;
  const cutAt = memories.findIndex(({ name, text }) => {
    size += name.length + Math.min(text.length, each);
    return size > room;
  });
  return cutAt === -1 ? memories.length : cutAt;
}
