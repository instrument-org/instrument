import {
  REPLY_BLOCK_NAMES,
  REPLY_BLOCKS,
  type ReplyBlockName,
} from "@instrument-org/workspace/client";

export { type ReplyBlockName } from "@instrument-org/workspace/client";

/** Other words a reply uses for a block, from the catalog. */
const ALIASES: Partial<Record<string, ReplyBlockName>> = Object.fromEntries(
  REPLY_BLOCK_NAMES.flatMap((name) =>
    REPLY_BLOCKS[name].aliases.map((alias: string) => [alias, name]),
  ),
);

/** Every word that names a block: the names and their aliases. */
export const REPLY_BLOCK_WORDS: readonly string[] = [
  ...REPLY_BLOCK_NAMES,
  ...Object.keys(ALIASES),
];

/** The block a name written in a reply means, any case and alias; undefined for any other word. */
export const replyBlockNameOf = (
  written: string,
): ReplyBlockName | undefined => {
  const name = written.trim().toLowerCase();
  return REPLY_BLOCK_NAMES.find((known) => known === name) ?? ALIASES[name];
};
