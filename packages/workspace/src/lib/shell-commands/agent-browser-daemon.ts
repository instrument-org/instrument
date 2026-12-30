import { z } from "zod";

import {
  PageToolsSchema,
  pageToolsModelText,
} from "../../model-text/notes/page-tools-model-text";
import { askDaemon } from "../agent-browser-socket";
import { FOLLOW_UP_SNAPSHOT_ARGS } from "./agent-browser-follow-up";

/**
 * A line of its own to agent-browser's daemon, for the commands the wrapper
 * adds around the agent's.
 *
 * The CLI is a thin client: the first command of a session starts a daemon,
 * and each command is one line of JSON over a local socket, answered with one
 * line. The wrapper's checks and the snapshot a call ends with go over that
 * socket themselves, so each costs no program start. The agent's own command
 * stays the CLI's, which starts the daemon, settles its settings and version,
 * and prints what the agent reads. A check sends no settings, so the daemon
 * runs it with the ones the CLI last gave it.
 *
 * Upstream documents nothing about the socket.
 * `script:record-agent-browser-output` records what the CLI prints and the
 * daemon answers for the same pages, and a test compares the two.
 */

/** What a run of the CLI comes to, which an answer from the daemon is given as. */
interface Output {
  exitCode: number;
  stderr: string;
  stdout: string;
}

const ReplySchema = z.object({
  data: z.unknown().optional(),
  error: z.string().nullish(),
  success: z.boolean(),
});

/**
 * Runs one of the wrapper's own commands in the session's daemon, answering
 * what the CLI would have printed for it. Undefined when the command is not
 * one of those, or no daemon answers (before a session's first command, and
 * once one has ended for being idle), where the CLI runs it. One that was
 * sent and got no answer has failed, since it may have run.
 */
export async function runInDaemon({
  args,
  sessionName,
  signal,
}: {
  args: readonly string[];
  sessionName: string;
  signal: AbortSignal | undefined;
}): Promise<Output | undefined> {
  const request = daemonRequest(args);
  const answer = request && (await askDaemon({ request, sessionName, signal }));
  if (answer === undefined) {
    return undefined;
  }
  const reply = ReplySchema.safeParse(parseJson(answer));
  if (!reply.success || !reply.data.success) {
    return {
      exitCode: 1,
      stderr: `✗ ${reply.data?.error ?? "No answer from agent-browser"}\n`,
      stdout: "",
    };
  }
  if (request?.action !== "snapshot") {
    return { exitCode: 0, stderr: "", stdout: `${answer}\n` };
  }
  // One it cannot read has failed, never the CLI's to take again: the daemon
  // has counted it as seen and would answer that nothing changed.
  const text = daemonSnapshotText(reply.data.data);
  return text === undefined
    ? { exitCode: 1, stderr: "✗ Unreadable snapshot\n", stdout: "" }
    : { exitCode: 0, stderr: "", stdout: text };
}

/**
 * What the CLI sends the daemon for one of the wrapper's own commands. Only
 * the shapes the wrapper writes are known, each spelled as it writes them.
 */
export function daemonRequest(
  args: readonly string[],
): undefined | { action: string; [field: string]: unknown } {
  const [first, second, third, fourth, fifth] = args;
  if (first === "wait" && second === "--load" && third !== undefined) {
    if (args.length === 3) {
      return { action: "waitforloadstate", state: third };
    }
    return args.length === 5 && fourth === "--timeout"
      ? { action: "waitforloadstate", state: third, timeout: Number(fifth) }
      : undefined;
  }
  if (args.length === 3 && first === "--json" && second === "eval") {
    return { action: "evaluate", script: third };
  }
  switch (args.join(" ")) {
    case "tab list --json": {
      return { action: "tab_list" };
    }
    case FOLLOW_UP_SNAPSHOT_ARGS.join(" "): {
      return { action: "snapshot", delta: true, interactive: true };
    }
    default: {
      return undefined;
    }
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const RefChangeSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), ref: z.string() }),
  z.object({ op: z.literal("remove"), ref: z.string() }),
  z.object({
    field: z.string(),
    op: z.literal("replace"),
    ref: z.string(),
    value: z.unknown(),
  }),
]);

const SnapshotSchema = z.object({
  snapshot: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("full"), tree: z.string() }),
    z.object({ kind: z.literal("unchanged"), revision: z.number() }),
    z.object({
      baseRevision: z.number(),
      changes: z.array(RefChangeSchema),
      hunks: z
        .array(
          z.object({
            added: z.array(z.string()),
            removed: z.array(z.string()),
            startLine: z.number(),
          }),
        )
        .optional(),
      kind: z.literal("delta"),
      revision: z.number(),
      treeChange: z.object({
        deleteCount: z.number(),
        lines: z.array(z.string()),
        startLine: z.number(),
      }),
    }),
  ]),
  webmcp: PageToolsSchema.optional().catch(undefined),
});

type Delta = Extract<
  z.output<typeof SnapshotSchema>["snapshot"],
  { kind: "delta" }
>;

/** What `snapshot --delta` prints for a snapshot the daemon answered with; undefined for a shape this does not know. */
export function daemonSnapshotText(data: unknown): string | undefined {
  const read = SnapshotSchema.safeParse(data);
  if (!read.success) {
    return undefined;
  }
  const { snapshot, webmcp } = read.data;
  const tools = webmcp && pageToolsModelText(webmcp);
  const text =
    snapshot.kind === "full"
      ? snapshot.tree.replace(/\n$/, "")
      : snapshot.kind === "unchanged"
        ? `unchanged (revision ${snapshot.revision})`
        : deltaText(snapshot);
  return `${text}\n${tools === undefined ? "" : `${tools}\n`}`;
}

/** The daemon counts lines from 0, and the CLI prints them from 1. */
function deltaText(delta: Delta): string {
  const { changes, hunks, treeChange } = delta;
  const { deleteCount, lines, startLine } = treeChange;
  const body =
    hunks === undefined
      ? deleteCount === 0 && lines.length === 0
        ? []
        : [
            `@@ line ${startLine + 1}${deleteCount === 0 ? "" : ` (-${deleteCount} ${deleteCount === 1 ? "line" : "lines"})`}`,
            ...lines.map((line) => `+ ${escapeInline(line)}`),
          ]
      : hunks.flatMap((hunk, index) => [
          ...(index === 0 ? [] : [""]),
          `@@ line ${hunk.startLine + 1}`,
          ...hunk.removed.map((line) => `- ${escapeInline(line)}`),
          ...hunk.added.map((line) => `+ ${escapeInline(line)}`),
        ]);
  const refs = changes.flatMap((change) => {
    if (change.op === "remove") {
      return [];
    }
    if (change.op === "add") {
      return [`+ ${escapeInline(change.ref)}`];
    }
    const value =
      typeof change.value === "string"
        ? change.value
        : JSON.stringify(change.value ?? null);
    return [
      `~ ${escapeInline(change.ref)} ${escapeInline(change.field)}: ${escapeInline(value)}`,
    ];
  });
  const removed = changes
    .filter(({ op }) => op === "remove")
    .map(({ ref }) => escapeInline(ref));
  return [
    `delta r${delta.baseRevision}→r${delta.revision}`,
    ...body,
    ...(body.length > 0 && refs.length > 0 ? [""] : []),
    ...refs,
    ...(removed.length > 0 ? [`removed: ${removed.join(", ")}`] : []),
  ].join("\n");
}

/** A page's own text on one line, where a character that could move or reorder it shows as its code. */
function escapeInline(text: string): string {
  return text.replaceAll(
    /[\p{Cc}\u061C\u200E\u200F\u2028-\u202E\u2066-\u2069]/gu,
    (character) =>
      `\\u{${(character.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}}`,
  );
}
