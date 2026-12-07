import { type Memory, memoryHeadline } from "./store";

/** How many related memories a save names at most. */
const RELATED_MAX = 3;

/** Letters a word is compared by, so "recordings" meets "record". */
const STEM_LENGTH = 6;

/** Words too short to say what a memory is about. */
const WORD_MIN = 4;

/**
 * Words that say nothing about a memory's subject, in its name or its text.
 * In its text, a word most memories have is left out as well.
 */
const COMMON_WORDS = new Set([
  "about",
  "after",
  "also",
  "been",
  "before",
  "does",
  "each",
  "from",
  "have",
  "into",
  "just",
  "like",
  "more",
  "most",
  "only",
  "other",
  "over",
  "preference",
  "preferences",
  "some",
  "than",
  "that",
  "their",
  "them",
  "then",
  "there",
  "they",
  "this",
  "what",
  "when",
  "where",
  "which",
  "will",
  "with",
  "would",
  "your",
]);

/** A memory's stems: from its name, and from its name and first line. */
function stems(memory: Pick<Memory, "name" | "text">): {
  all: Set<string>;
  name: Set<string>;
} {
  const of = (text: string) =>
    (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      .filter((word) => word.length >= WORD_MIN && !COMMON_WORDS.has(word))
      .map((word) => word.slice(0, STEM_LENGTH));
  const name = of(memory.name.replaceAll("-", " "));
  return {
    all: new Set([...name, ...of(memoryHeadline(memory.text))]),
    name: new Set(name),
  };
}

/**
 * The memories a new one shares its subject with, most shared first, so the
 * agent saving it sees what it may now contradict. Two memories share a
 * subject when their names share a word, or their names and first lines
 * share three words few memories have (an eighth of them, and at least
 * three), so a word most memories have, such as the user's name, relates
 * nothing.
 */
export function relatedMemories(
  saved: Pick<Memory, "name" | "text">,
  others: readonly Memory[],
): Memory[] {
  const rest = others
    .filter((memory) => memory.name !== saved.name)
    .map((memory) => ({ memory, stems: stems(memory) }));
  const counts = new Map<string, number>();
  for (const { stems: each } of rest) {
    for (const stem of each.all) {
      counts.set(stem, (counts.get(stem) ?? 0) + 1);
    }
  }
  const rareAt = Math.max(3, Math.floor(rest.length / 8));
  const isRare = (stem: string) => (counts.get(stem) ?? 0) <= rareAt;
  const subject = stems(saved);
  const subjectAll = [...subject.all].filter(isRare);
  return rest
    .map(({ memory, stems: each }) => ({
      memory,
      named: [...subject.name].some((stem) => each.name.has(stem)),
      shared: subjectAll.filter((stem) => each.all.has(stem)).length,
    }))
    .filter(({ named, shared }) => named || shared >= 3)
    .sort(
      (a, b) =>
        Number(b.named) - Number(a.named) ||
        b.shared - a.shared ||
        b.memory.at - a.memory.at,
    )
    .slice(0, RELATED_MAX)
    .map(({ memory }) => memory);
}
