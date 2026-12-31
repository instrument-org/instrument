import {
  parseDecide,
  parseFilesBlock,
  parseMessage,
  parseTimeline,
  REPLY_BLOCK_NAMES,
  REPLY_BLOCKS,
  replyBlockExample,
  type ReplyBlockName,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { readBlockHeader } from "./parse-body";
import { parseChart } from "./parse-chart";
import { parseNumbers } from "./parse-numbers";
import { parseOptions } from "./parse-options";
import { parsePalette } from "./parse-palette";
import { parseTimelineGroups } from "./parse-timeline-groups";

/**
 * Every example the system prompt shows the agent, read by the parser the app
 * draws that block with. An example the app would draw short (a setting it
 * ignores, a value it doesn't take, a line it drops) teaches the agent to
 * write exactly that, so each one has to come through whole.
 */

const lines = (text: string) =>
  text.split("\n").filter((line) => line.trim() !== "");

/** What a block draws from its example: how many things, and what it was left with. */
const DRAWN: Record<
  ReplyBlockName,
  (example: string) => { count: number; dropped: string[] }
> = {
  chart: (example) => {
    const { body, header } = readBlockHeader(example, "chart");
    const chart = parseChart(body, header);
    return {
      count: chart?.labels.length ?? 0,
      dropped: [
        ...(chart?.table.before ? [chart.table.before] : []),
        ...(chart?.table.after ? [chart.table.after] : []),
        ...(header.highlight !== undefined && chart?.highlight === undefined
          ? [`highlight: ${header.highlight}`]
          : []),
      ],
    };
  },
  decide: (example) => {
    const { button, lines: things, rest, title } = parseDecide(example);
    return {
      count: things.length,
      dropped: [
        ...rest,
        ...(title === undefined ? ["title"] : []),
        ...(button === "Send" ? ["button"] : []),
      ],
    };
  },
  files: (example) => ({
    count: parseFilesBlock(example).length,
    dropped: [],
  }),
  message: (example) => {
    const message = parseMessage(example);
    return { count: message.body === "" ? 0 : 1, dropped: [] };
  },
  numbers: (example) => {
    const { figures, rest } = parseNumbers(example);
    return { count: figures.length, dropped: rest };
  },
  options: (example) => {
    const { body, header } = readBlockHeader(example, "options");
    const options = parseOptions(body, header);
    return {
      count: options?.table.rows.length ?? 0,
      dropped: [
        ...(options?.table.before ? [options.table.before] : []),
        ...(options?.table.after ? [options.table.after] : []),
        ...(header.pick !== undefined && options?.pick === undefined
          ? [`pick: ${header.pick}`]
          : []),
      ],
    };
  },
  palette: (example) => {
    const { entries, rest } = parsePalette(example);
    return { count: entries.length, dropped: rest };
  },
  timeline: (example) => {
    const groups = parseTimelineGroups(example);
    return {
      count: groups.flatMap((group) => parseTimeline(group.lines)).length,
      dropped: [],
    };
  },
};

/**
 * How many things each example shows: its lines, less the ones that are
 * settings, a table's head and delimiter, or a timeline's headings.
 */
const EXPECTED: Record<ReplyBlockName, (example: string) => number> = {
  chart: (example) =>
    lines(example).length - writtenSettings("chart", example).length - 2,
  decide: (example) =>
    lines(example).length - writtenSettings("decide", example).length,
  files: (example) => lines(example).length,
  message: () => 1,
  numbers: (example) => lines(example).length,
  options: (example) =>
    lines(example).length - writtenSettings("options", example).length - 2,
  palette: (example) => lines(example).length,
  timeline: (example) =>
    lines(example).filter((line) => !line.startsWith("#")).length,
};

/** The `key: value` settings an example opens with, as written. */
const writtenSettings = (name: ReplyBlockName, example: string) => {
  if (name === "message") {
    const front = /^---\n([\s\S]*?)\n---/.exec(example)?.[1] ?? "";
    return lines(front)
      .filter((line) => !line.startsWith("- "))
      .map((line) => line.split(":")[0]?.trim() ?? "");
  }
  if (REPLY_BLOCKS[name].settings.length === 0) {
    return [];
  }
  const written: string[] = [];
  for (const line of lines(example)) {
    const key = /^([a-z]+):/i.exec(line)?.[1];
    if (key === undefined) {
      break;
    }
    written.push(key.toLowerCase());
  }
  return written;
};

describe.each(REPLY_BLOCK_NAMES)("the %s example", (name) => {
  const example = replyBlockExample(name);
  const settings = REPLY_BLOCKS[name].settings;

  it("sets only settings the block reads, to values it takes", () => {
    const keys: readonly string[] = settings.map((setting) => setting.key);
    expect(
      writtenSettings(name, example).filter((key) => !keys.includes(key)),
    ).toEqual([]);
    for (const setting of settings) {
      const value = new RegExp(`^${setting.key}:\\s*(.+)$`, "im")
        .exec(example)?.[1]
        ?.trim();
      if (value !== undefined && "values" in setting) {
        expect(setting.values).toContain(value);
      }
    }
  });

  it("is drawn whole", () => {
    const { count, dropped } = DRAWN[name](example);
    expect(dropped).toEqual([]);
    expect(count).toBe(EXPECTED[name](example));
  });
});
