import { err, ok, type Result } from "neverthrow";
import { z } from "zod";

import {
  type PageTools,
  PageToolsSchema,
} from "../../model-text/notes/page-tools-model-text";
import { askDaemon } from "../agent-browser-socket";
import { report } from "../reporter";

/**
 * One of the commands the wrapper runs around the agent's own: a wait for the
 * document, a read of the page's messages, the list of tabs, the snapshot a
 * call ends with. Each is defined once, beside the feature that asks for it,
 * as what the daemon is sent, what the CLI is run with in its place, and what
 * either answers.
 *
 * agent-browser's CLI is a thin client: the first command of a session starts
 * a daemon, and each command is one line of JSON over a local socket, answered
 * with one line, which `--json` prints as it came. A check goes over that
 * socket itself, so it costs no program start. The agent's own command stays
 * the CLI's, which starts the daemon, settles its settings and version, and
 * prints what the agent reads. A check sends no settings, so the daemon runs
 * it with the ones the CLI last gave it.
 *
 * Upstream documents nothing about the socket.
 * `script:record-agent-browser-output` records what each check is answered
 * over it and by the CLI, and a test reads both.
 */
export interface PageCheck<Answer> {
  /** Reads the `data` of a reply. */
  answer: z.ZodType<Answer>;
  /** What the CLI is run with where no daemon listens, `--json` included. */
  args: readonly string[];
  /** What the CLI sends the daemon for `args`. */
  request: { action: string; [field: string]: unknown };
}

/** A check that came to nothing, as a command that failed. */
interface CheckFailure {
  exitCode: number;
  stderr: string;
  stdout: string;
}

export type CheckResult<Answer> = Result<Answer, CheckFailure>;

const ReplySchema = z.discriminatedUnion("success", [
  z.object({ data: z.unknown().optional(), success: z.literal(true) }),
  z.object({
    data: z.unknown().optional(),
    error: z.string().nullish(),
    success: z.literal(false),
  }),
]);

const PageToolsReplySchema = z.object({ webmcp: PageToolsSchema });

/**
 * Runs a check in the session's daemon, or through the CLI where none listens:
 * before a session's first command, and once one has ended for being idle. One
 * that was sent and got no answer has failed, never the CLI's to take again,
 * since it may have run.
 *
 * The daemon announces the tools a page offers once, on the reply to whichever
 * command comes next, so one on a check's reply goes to `onPageTools`: the
 * agent hears of them there or not at all.
 */
export async function runCheck<Answer>(
  check: PageCheck<Answer>,
  {
    onPageTools,
    runCli,
    sessionName,
    signal,
  }: {
    onPageTools: (tools: PageTools) => void;
    runCli: (
      args: readonly string[],
    ) => Promise<{ stderr: string; stdout: string }>;
    sessionName: string;
    signal: AbortSignal | undefined;
  },
): Promise<CheckResult<Answer>> {
  const { request } = check;
  const line = await askDaemon({ request, sessionName, signal });
  if (line === undefined) {
    const { stderr, stdout } = await runCli(check.args);
    return (
      readReply(check, stdout, onPageTools) ??
      err({ exitCode: 1, stderr: stderr || UNREADABLE, stdout: "" })
    );
  }
  const reply = readReply(check, line, onPageTools);
  if (reply === undefined && signal?.aborted !== true) {
    reportOnce(
      request.action,
      line === "" ? "gave no answer" : "gave an answer of another shape",
    );
  }
  return reply ?? err({ exitCode: 1, stderr: UNREADABLE, stdout: "" });
}

const UNREADABLE = "✗ No answer from agent-browser\n";

/** The check's answer or its refusal, or undefined for a reply of neither shape. */
function readReply<Answer>(
  check: PageCheck<Answer>,
  text: string,
  onPageTools: (tools: PageTools) => void,
): CheckResult<Answer> | undefined {
  const reply = ReplySchema.safeParse(parseJson(text)).data;
  const tools = PageToolsReplySchema.safeParse(reply?.data);
  if (tools.success) {
    onPageTools(tools.data.webmcp);
  }
  if (reply?.success === false) {
    const stderr = reply.error ? `✗ ${reply.error}\n` : UNREADABLE;
    return err({ exitCode: 1, stderr, stdout: "" });
  }
  const answer = reply && check.answer.safeParse(reply.data);
  return answer?.success ? ok(answer.data) : undefined;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const reported = new Set<string>();

/** Reports a check the daemon failed, once for each way in this process, since every command after it fails the same. */
function reportOnce(action: string, failure: string) {
  const message = `agent-browser's daemon ${failure} to ${action}`;
  if (!reported.has(message)) {
    reported.add(message);
    report(new Error(message));
  }
}
