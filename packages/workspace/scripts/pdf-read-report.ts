import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

/**
 * What opening PDFs with `read_file` costs a chat, from the chats' own records:
 *
 *   node packages/workspace/scripts/pdf-read-report.ts <folder>... [--since 2026-12-01]
 *
 * A folder is anything holding chats' records, such as a workspace's
 * `.instrument/chats`. It prints counts, and never a file's name or words.
 */
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { since: { default: "", type: "string" } },
});
if (positionals.length === 0) {
  throw new Error("Usage: pdf-read-report.ts <folder>... [--since <date>]");
}

/** Replies after a read in which making room is counted as following it. */
const SOON = 5;

const LineSchema = z.discriminatedUnion("t", [
  z.object({
    message: z.object({
      id: z.string(),
      metadata: z.object({
        usage: z
          .object({ inputTokens: z.number().optional() })
          .optional()
          .catch(undefined),
      }),
      role: z.string(),
    }),
    t: z.literal("message"),
  }),
  z.object({
    at: z.string(),
    part: z.object({
      metadata: z.object({ id: z.string(), messageId: z.string() }),
      output: z.unknown().optional(),
      type: z.string(),
    }),
    t: z.literal("part"),
  }),
]);

const PdfOutputSchema = z.object({
  content: z.string(),
  filePath: z.string(),
  pdf: z.object({
    asked: z.unknown().optional(),
    littleRoom: z.boolean().optional(),
    pageCount: z.number(),
    pages: z.array(z.object({ picture: z.unknown().optional() })),
  }),
});

const logs = (
  await Promise.all(
    positionals.map(async (folder) =>
      (await fs.readdir(folder, { recursive: true, withFileTypes: true }))
        .filter(({ name }) => /^ses_.*\.jsonl$/.test(name))
        .map((entry) => path.join(entry.parentPath, entry.name)),
    ),
  )
).flat();

const added: number[] = [];
const pictures: number[] = [];
let again = 0;
let littleRoom = 0;
let long = 0;
let cleared = 0;
let rolledOver = 0;
const sessions = new Set<string>();

for (const log of logs) {
  const usage = new Map<string, number | undefined>();
  const parts = new Map<
    string,
    { at: string; messageId: string; output: unknown; type: string }
  >();
  for (const line of (await fs.readFile(log, "utf8")).split("\n")) {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      continue;
    }
    const read = LineSchema.safeParse(json).data;
    if (read?.t === "message" && read.message.role === "assistant") {
      const { id, metadata } = read.message;
      usage.set(id, metadata.usage?.inputTokens ?? usage.get(id));
    } else if (read?.t === "part") {
      const { metadata, output, type } = read.part;
      parts.set(metadata.id, {
        at: read.at,
        messageId: metadata.messageId,
        output,
        type,
      });
    }
  }

  const replies = [...usage.keys()].sort();
  const opened = new Set<string>();
  for (const { at, messageId, output } of parts.values()) {
    const read = PdfOutputSchema.safeParse(output).data;
    if (!read || at < values.since) {
      continue;
    }
    const { asked, littleRoom: little, pageCount, pages } = read.pdf;
    sessions.add(log);
    pictures.push(pages.filter(({ picture }) => picture !== undefined).length);
    littleRoom += little ? 1 : 0;
    long += pageCount > 20 ? 1 : 0;
    // Asking for other pages of a long file is the read working as meant.
    again += asked === undefined && opened.has(read.filePath) ? 1 : 0;
    opened.add(read.filePath);

    const index = replies.indexOf(messageId);
    const before = usage.get(messageId);
    const after = usage.get(replies[index + 1] ?? "");
    const until = replies[index + SOON] ?? "\uFFFF";
    const followed = (type: string) =>
      [...parts.values()].some(
        (part) =>
          part.type === type &&
          part.messageId >= messageId &&
          part.messageId <= until,
      );
    cleared += followed("data-toolResultsCleared") ? 1 : 0;
    rolledOver += followed("data-contextRollover") ? 1 : 0;
    if (before !== undefined && after !== undefined && after > before) {
      added.push(after - before);
    }
  }
}

const quantile = (numbers: number[], share: number) =>
  numbers.toSorted((a, b) => a - b)[
    Math.min(numbers.length - 1, Math.floor(numbers.length * share))
  ] ?? 0;
const reads = pictures.length;
const of = (count: number) =>
  `${count} of ${reads}${reads > 0 ? ` (${Math.round((100 * count) / reads)}%)` : ""}`;

process.stdout.write(
  `${[
    `PDF reads: ${reads}, in ${sessions.size} sessions of ${logs.length}`,
    `Pictures a read: median ${quantile(pictures, 0.5)}, 90th percentile ${quantile(pictures, 0.9)}`,
    `Prompt tokens the next reply grew by: median ${quantile(added, 0.5)}, 90th percentile ${quantile(added, 0.9)}, over ${added.length} reads`,
    `Files over 20 pages: ${of(long)}`,
    `Shown less for want of room: ${of(littleRoom)}`,
    `Same file opened whole again in its session: ${of(again)}`,
    `Old results cleared within ${SOON} replies: ${of(cleared)}`,
    `Rolled over within ${SOON} replies: ${of(rolledOver)}`,
  ].join("\n")}\n`,
);
