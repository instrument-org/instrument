import {
  AGENT_CHART_LANGUAGE,
  AGENT_DECIDE_LANGUAGE,
  AGENT_FILES_LANGUAGE,
  AGENT_MESSAGE_LANGUAGE,
  AGENT_NUMBERS_LANGUAGE,
  AGENT_OPTIONS_LANGUAGE,
  AGENT_PALETTE_LANGUAGE,
  AGENT_TIMELINE_LANGUAGE,
} from "../constants";
import { MESSAGE_FIELDS } from "./parse-message";

/**
 * A setting a block reads from a `key: value` line at its top. `values` lists
 * what the setting takes where the block draws only those; a setting without
 * it takes any text.
 */
export interface ReplyBlockSetting {
  key: string;
  values?: readonly string[];
}

/**
 * The blocks a reply may write, as fences named for their kind: the other
 * words a reply uses for each, and the settings each reads. The app reads
 * blocks by this list and the system prompt tells the agent about them from
 * it (`model-text/reply-block-guides.ts`), so the two name the same blocks and
 * the same settings.
 *
 * A block whose body is itself `label: value` lines (numbers, a palette, a
 * timeline) takes no settings, or its first figure would be read as one. A
 * message's settings are its own header fields.
 */
export const REPLY_BLOCKS = {
  [AGENT_FILES_LANGUAGE]: { aliases: [], settings: [] },
  [AGENT_MESSAGE_LANGUAGE]: {
    aliases: [],
    settings: MESSAGE_FIELDS.map((key) => ({ key })),
  },
  [AGENT_TIMELINE_LANGUAGE]: { aliases: [], settings: [] },
  [AGENT_OPTIONS_LANGUAGE]: {
    aliases: ["compare", "comparison"],
    settings: [{ key: "pick" }],
  },
  [AGENT_DECIDE_LANGUAGE]: {
    aliases: [],
    settings: [{ key: "title" }, { key: "button" }],
  },
  [AGENT_CHART_LANGUAGE]: {
    aliases: [],
    settings: [
      { key: "type", values: ["bar", "line"] },
      { key: "unit" },
      { key: "title" },
      { key: "highlight" },
    ],
  },
  [AGENT_NUMBERS_LANGUAGE]: { aliases: ["figures", "stats"], settings: [] },
  [AGENT_PALETTE_LANGUAGE]: { aliases: ["colors"], settings: [] },
} as const satisfies Record<
  string,
  { aliases: readonly string[]; settings: readonly ReplyBlockSetting[] }
>;

export type ReplyBlockName = keyof typeof REPLY_BLOCKS;

/** Every block's name, in the order the catalog lists them. */
export const REPLY_BLOCK_NAMES = Object.keys(REPLY_BLOCKS).filter(
  (name): name is ReplyBlockName => Object.hasOwn(REPLY_BLOCKS, name),
);

/** The keys of the settings a block reads. */
export const replyBlockSettingKeys = (
  name: ReplyBlockName,
): readonly string[] =>
  REPLY_BLOCKS[name].settings.map((setting: ReplyBlockSetting) => setting.key);
