import ms from "ms";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type StoreId } from "../../schemas/store-id";
import { lastLoadedSkillDir } from "../loaded-skill";
import { truncateMiddle } from "../truncate-buffer";
import { getWorkspaceConfig, hasWorkspaceConfig } from "../workspace-config";
import { folderReach } from "./folder-reach";

/**
 * What a run card does on the computer that asked: on Run, runs the command
 * in the chat's own shell, as the agent's bash would.
 */

/**
 * Whether this computer's Developer flag for run cards is on: without it
 * the agent is never told of `instrument card run`, and the command
 * refuses.
 */
export function runCardsOn(): boolean {
  // The bash worker's config has no functions; the command runs on the
  // main thread.
  if (!hasWorkspaceConfig()) {
    return false;
  }
  const config = getWorkspaceConfig();
  return "isFeatureOn" in config && config.isFeatureOn?.("run_cards") === true;
}

/** The longest command a run card carries, as a command run as an administrator. */
export const RUN_COMMAND_MAX_CHARS = 8000;

/** The longest detail a run card shows: each write of its ask carries it whole. */
export const RUN_DETAIL_MAX_CHARS = 20_000;

/** How long a run goes before it is stopped: the bash tool's longest wait. */
const RUN_LIMIT_MS = ms("10 minutes");

/** What a run keeps of what the command printed, head and tail each. */
const OUTPUT_KEPT_BYTES = 8 * 1024;

/** What stops each run card's command running on this computer, by ask, with the chat it is in. */
const runStops = new Map<string, { chatId: ChatId; stop: AbortController }>();

/**
 * What stops a run card's command, held while it runs so the chat's Stop
 * reaches it; `done` lets go of it once the run has ended.
 */
export function holdRunStop(
  chatId: ChatId,
  askId: string,
): { done: () => void; signal: AbortSignal } {
  const stop = new AbortController();
  runStops.set(askId, { chatId, stop });
  return {
    done: () => {
      runStops.delete(askId);
    },
    signal: stop.signal,
  };
}

/** Stops every run card's command running on this computer in a chat. */
export function stopRunsOf(chatId: ChatId): void {
  for (const run of runStops.values()) {
    if (run.chatId === chatId) {
      run.stop.abort();
    }
  }
}

type Ran = Pick<
  SessionMessageDataPart.RunAnswerDataPart,
  "exitCode" | "message" | "output" | "result"
>;

/** What a run printed, head and tail kept. */
function kept(output: string): string {
  return truncateMiddle(output, {
    headBytes: OUTPUT_KEPT_BYTES,
    tailBytes: OUTPUT_KEPT_BYTES,
  }).content;
}

/**
 * Runs a card's command in the chat's own shell, as the chat's agent's bash
 * would: its folders and rules, the skill it loaded last, the work folder
 * to start in. `stop` stops it, from the chat's Stop; past
 * {@link RUN_LIMIT_MS} it is stopped too. Never throws: a failure is a run that says why.
 */
export async function runCardCommand({
  chatId,
  command,
  limitMs = RUN_LIMIT_MS,
  sessionId,
  stop,
}: {
  chatId: ChatId;
  command: string;
  limitMs?: number;
  sessionId: StoreId.Session;
  stop: AbortSignal;
}): Promise<Ran> {
  const limit = AbortSignal.timeout(limitMs);
  const signal = AbortSignal.any([stop, limit]);
  const ended = (): Ran["result"] =>
    stop.aborted ? "stopped" : limit.aborted ? "timed-out" : "ran";
  let bash: Awaited<
    ReturnType<typeof import("../create-bash-env").createBashEnv>
  >;
  try {
    // Loaded here: the shell's commands reach the asks this module serves.
    const { createBashEnv } = await import("../create-bash-env");
    bash = await createBashEnv({
      chatId,
      folders: await folderReach(chatId),
      loadedSkillDir: await lastLoadedSkillDir({ chatId, sessionId }),
      role: "chat",
      sessionId,
    });
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : String(error),
      result: "failed",
    };
  }
  try {
    const result = await bash.exec(command, { signal });
    return {
      exitCode: result.exitCode,
      output: kept([result.stdout, result.stderr].filter(Boolean).join("\n")),
      result: ended(),
    };
  } catch (error) {
    if (signal.aborted) {
      return { result: ended() };
    }
    // just-bash throws for some filesystem failures instead of exiting
    // non-zero, as the bash tool reports them.
    return {
      exitCode: 1,
      output: kept(error instanceof Error ? error.message : String(error)),
      result: "ran",
    };
  }
}
