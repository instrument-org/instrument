import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/**
 * Chats' session logs, read as they are on disk: from any folder holding
 * `ses_*.jsonl`, whatever build wrote them, with no workspace in place. A line
 * that does not read is passed over.
 */

const PartSchema = z.looseObject({
  data: z.unknown().optional(),
  errorText: z.string().optional().catch(undefined),
  input: z.unknown().optional(),
  metadata: z
    .looseObject({
      createdAt: z.string().optional().catch(undefined),
      id: z.string().optional().catch(undefined),
      messageId: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
  output: z.unknown().optional(),
  state: z.string().optional().catch(undefined),
  text: z.string().optional().catch(undefined),
  toolCallId: z.string().optional().catch(undefined),
  type: z.string(),
});

const LineSchema = z.discriminatedUnion("t", [
  z.looseObject({ at: z.string(), part: PartSchema, t: z.literal("part") }),
  z.looseObject({
    at: z.string(),
    message: z.looseObject({ id: z.string(), role: z.string() }),
    t: z.literal("message"),
  }),
]);

const RunSchema = z.looseObject({
  count: z.number().catch(1),
  exitCode: z.number().optional().catch(undefined),
  failed: z.number().optional().catch(undefined),
  name: z.string(),
  refused: z.array(z.string()).optional().catch(undefined),
  stderr: z.string().optional().catch(undefined),
});

const ResultSchema = z.looseObject({
  exitCode: z.number().optional().catch(undefined),
  output: z.string().optional().catch(undefined),
  ran: z.array(RunSchema).optional().catch(undefined),
  stderr: z.string().optional().catch(undefined),
});

export type CommandRun = z.output<typeof RunSchema>;

export interface LoggedPart {
  /** When it began, or when its last line was written where it does not say. */
  at: string;
  /** The call's id, else the part's. */
  id: string | undefined;
  part: z.output<typeof PartSchema>;
  /** Who wrote the message it is in, where the log has that message. */
  role: string | undefined;
}

export interface LoggedCall {
  failed: boolean;
  /** What the call returned, with the fields a `bash` result has read. */
  result: z.output<typeof ResultSchema>;
  tool: string;
}

export async function sessionLogs(folder: string): Promise<string[]> {
  const entries = await fs.readdir(folder, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile() && /^ses_.*\.jsonl$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * A session log's parts in the order they began. A part is written again as
 * it changes, a call when it starts and when it ends, so each is taken as its
 * last line has it.
 */
export async function readLoggedParts(file: string): Promise<LoggedPart[]> {
  const parts = new Map<string, Omit<LoggedPart, "role">>();
  const roles = new Map<string, string>();
  const lines = (await fs.readFile(file, "utf8")).split("\n");
  for (const [index, line] of lines.entries()) {
    if (line === "") {
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      continue;
    }
    const read = LineSchema.safeParse(json).data;
    if (!read) {
      continue;
    }
    if (read.t === "message") {
      roles.set(read.message.id, read.message.role);
      continue;
    }
    const { part } = read;
    const id = part.toolCallId ?? part.metadata?.id;
    parts.set(id ?? `line ${index}`, {
      at: part.metadata?.createdAt ?? read.at,
      id,
      part,
    });
  }
  return [...parts.values()].map((logged) => ({
    ...logged,
    role: roles.get(logged.part.metadata?.messageId ?? ""),
  }));
}

/** The tool call a part is, or undefined for a part of any other kind. */
export function loggedCall(part: LoggedPart["part"]): LoggedCall | undefined {
  if (!part.type.startsWith("tool-")) {
    return undefined;
  }
  const tool = part.type.slice("tool-".length);
  const result = ResultSchema.safeParse(part.output).data ?? {};
  return {
    failed:
      part.state === "output-error" ||
      (tool === "bash" && (result.exitCode ?? 0) !== 0),
    result,
    tool,
  };
}
