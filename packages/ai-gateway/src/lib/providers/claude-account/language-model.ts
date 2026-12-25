import {
  type LanguageModelV4,
  type LanguageModelV4CallOptions,
  type LanguageModelV4Content,
  type LanguageModelV4FinishReason,
  type LanguageModelV4FunctionTool,
  type LanguageModelV4Message,
  type LanguageModelV4StreamPart,
} from "@ai-sdk/provider";
import { type EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import { type ContentBlockParam } from "@anthropic-ai/sdk/resources/messages";
import { createHash, randomUUID } from "node:crypto";

import { CLIENT_SESSION_ID_HEADER } from "../../../constants";
import { noteReportedContextLength } from "../../reported-context-windows";
import { noteReportedFastMode } from "../../reported-fast-mode";
import {
  branchIsSaid,
  coldStartReason,
  planStep,
  splitPrompt,
  type StepStart,
} from "./continuation";
import {
  coldStartContent,
  type ReplayFrame,
  replayFrames,
  splitSystemPrompt,
  turnContent,
} from "./prompt";
import {
  type GivenText,
  shortenedTexts,
  type TranscriptEntry,
  transcriptSize,
  unreadHistory,
  writeReplayTranscript,
} from "./replay-transcript";
import { reportReplayProblem } from "./replay-problems";
import {
  readResumeRecord,
  removeResumeRecord,
  removeTranscript,
  sweepResumeRecords,
  writeResumeRecord,
} from "./resume-record";
import {
  ClaudeCodeSession,
  loadAgentSdk,
  type SessionShape,
  sessionShapeKey,
  TOOL_PREFIX,
  type TranscriptStart,
} from "./session";
import {
  CLAUDE_ACCOUNT_PROVIDER_ID,
  emptyUsage,
  pumpStep,
} from "./step-stream";

/**
 * The live CLI processes, keyed by our session id and the request's shape. A
 * session sends more than its agent's steps under its id (a title, a
 * summary), each with a prompt and tools of its own, and those must not take
 * over the process its steps run in.
 */
const sessions = new Map<string, ClaudeCodeSession>();

/**
 * The slot each session's last finished step ran in, by our session id, so
 * an aside reads that step's transcript whatever shape it asks in.
 */
const latestSlots = new Map<string, string>();

/**
 * The process writing each Claude Code transcript, by its session id, until
 * it has exited: closed ones stay here while they write their last entries.
 */
const writers = new Map<string, ClaudeCodeSession>();

/**
 * The processes that have finished a step, so the slot's record names the
 * transcript each writes. Any other process writes a transcript no record
 * names, which the next request never goes on from: it is removed once that
 * process has exited.
 */
const recorded = new WeakSet<ClaudeCodeSession>();

/**
 * Ends the process writing a transcript, if one still is, and settles once
 * it has exited, so the transcript holds all it will.
 */
async function settleTranscript(claudeSessionId: string) {
  const writer = writers.get(claudeSessionId);
  writer?.close();
  await writer?.exited;
}

/**
 * The sweep of each config folder, started once since this process did:
 * while it runs, when it ends and the slots it leaves alone, and "ended"
 * from then on.
 */
const sweeps = new Map<
  string | undefined,
  "ended" | { ended: Promise<void>; keep: Set<string> }
>();

/**
 * Sweeps the records in `configDir` left unused for a month, with their
 * transcripts, the first time a step runs on it, and settles once that sweep
 * has ended, so a step reads its records only after. The sweep leaves the
 * records of `slots`, the ones the step reads, when it has not passed them.
 */
async function sweepOnce(configDir: string | undefined, slots: string[]) {
  const running = sweeps.get(configDir);
  if (running === "ended") {
    return;
  }
  if (running !== undefined) {
    for (const slot of slots) {
      running.keep.add(slot);
    }
    await running.ended;
    return;
  }
  const keep = new Set(slots);
  const ended = sweepResumeRecords(configDir, Date.now(), keep)
    .then((removed) => {
      if (removed > 0) {
        console.info(
          `[claude-account] removed ${removed} resume records no step had written for a month, with their transcripts`,
        );
      }
    })
    .catch((error: unknown) => {
      console.warn(
        `[claude-account] could not sweep resume records: ${String(error)}`,
      );
    })
    .finally(() => {
      sweeps.set(configDir, "ended");
    });
  sweeps.set(configDir, { ended, keep });
  await ended;
}

/**
 * Removes a transcript no record names any more, once the process writing it
 * has exited, so a session keeps one Claude Code transcript rather than one
 * per resume or cold start.
 */
function dropTranscript(
  configDir: string | undefined,
  claudeSessionId: string | undefined,
) {
  if (claudeSessionId === undefined) {
    return;
  }
  void (async () => {
    await writers.get(claudeSessionId)?.exited;
    await removeTranscript(configDir, claudeSessionId);
  })().catch((error: unknown) => {
    console.warn(
      `[claude-account] could not remove transcript ${claudeSessionId}: ${String(error)}`,
    );
  });
}

/**
 * Ends every live process, as an idle timeout or quitting would, and settles
 * once each has exited. Their transcripts stay, so the next request resumes
 * them.
 */
export async function closeClaudeAccountSessions() {
  for (const session of sessions.values()) {
    session.close();
  }
  await Promise.all([...writers.values()].map((writer) => writer.exited));
}

/**
 * A Claude account's subscription as an AI SDK model, run through the Claude
 * Code at `executablePath`, signed in through `configDir`. Each step the model
 * takes is one `doStream`, so our agent loop, tools and transcript work as
 * they do for any other model.
 */
export function createClaudeAccountLanguageModel({
  configDir,
  executablePath,
  providerConfigId,
}: {
  configDir: string | undefined;
  executablePath: string;
  /** The connection the account is, which a reported window is noted under. */
  providerConfigId: string;
}) {
  return (modelId: string): LanguageModelV4 => {
    const doStream = (options: LanguageModelV4CallOptions) =>
      Promise.resolve({
        stream: streamStep({
          configDir,
          executablePath,
          modelId,
          options,
          providerConfigId,
        }),
      });
    return {
      doGenerate: async (options) => collect(await doStream(options)),
      doStream,
      modelId,
      provider: CLAUDE_ACCOUNT_PROVIDER_ID,
      specificationVersion: "v4",
      supportedUrls: {},
    };
  };
}

function streamStep({
  configDir,
  executablePath,
  modelId,
  options,
  providerConfigId,
}: {
  configDir: string | undefined;
  executablePath: string;
  modelId: string;
  options: LanguageModelV4CallOptions;
  providerConfigId: string;
}) {
  const key = sessionKeyOf(options);
  const parentKey = parentKeyOf(options);
  const aside = isAside(options);
  const { rest, systemPrompt } = splitSystemPrompt(options.prompt);
  const shape: SessionShape = {
    builtInTools: toolNamesAsked(options, "builtInTools"),
    configDir,
    effort: effortOf(options),
    fast: options.providerOptions?.[CLAUDE_ACCOUNT_PROVIDER_ID]?.fast === true,
    executablePath,
    modelId,
    startsTogether: toolNamesAsked(options, "startsTogether"),
    systemPrompt,
    tools: (options.tools ?? []).filter(
      (tool): tool is LanguageModelV4FunctionTool => tool.type === "function",
    ),
  };
  let running: ClaudeCodeSession | undefined;
  let canceled = false;
  // A step stopped before it has a process has nothing to close, so each
  // wait on the way to starting one ends by asking.
  const throwIfStopped = () => {
    options.abortSignal?.throwIfAborted();
    if (canceled) {
      throw new DOMException("The step was canceled.", "AbortError");
    }
  };

  return new ReadableStream<LanguageModelV4StreamPart>({
    // The reader went away mid-step: its process cannot finish the step for
    // anyone, so it ends here.
    cancel: () => {
      canceled = true;
      running?.close();
    },
    start: async (controller) => {
      const shapeHash = createHash("sha256")
        .update(sessionShapeKey(shape))
        .digest("hex");
      // A request with no tools is a one-off (a title, a summary), and so is
      // one that arrives while its session's process is mid-step. Each gets
      // a process of its own that ends with it, and keeps no transcript. An
      // aside is a one-off too, on its session's transcript as its last
      // finished step left it.
      const slot =
        aside || key === undefined || shape.tools.length === 0
          ? undefined
          : `${key}:${shapeHash}`;
      // Before this process has run a step for the session, the slot the
      // aside's own shape names, whose record a step before a launch left.
      const besideSlot =
        aside && key !== undefined
          ? (latestSlots.get(key) ?? `${key}:${shapeHash}`)
          : undefined;
      const existing = slot === undefined ? undefined : sessions.get(slot);
      const persistent = existing?.busy === true ? undefined : slot;
      const prompt = splitPrompt(options.prompt);
      let planned: StepStart<ClaudeCodeSession>["kind"] | undefined;
      let replay: Replay | undefined;
      const runStep = async (
        session: ClaudeCodeSession,
        begin: () => Promise<void> | void,
      ) => {
        running = session;
        session.beginStep(prompt.keptPrints);
        try {
          // Before the step starts, so it runs on the model and effort now
          // asked for.
          await session.useModel(modelId);
          await session.useEffort(shape.effort);
          await session.useFast(shape.fast ?? false);
          await begin();
          await pumpStep(session, controller);
        } finally {
          session.endStep();
        }
      };
      const onAbort = () => {
        running?.close();
      };
      options.abortSignal?.addEventListener("abort", onAbort, { once: true });

      try {
        controller.enqueue({ type: "stream-start", warnings: [] });
        // Before any record is read: the sweep removes a record left for a
        // month, which is what a chat opened again after one resumes from.
        // The SDK loads meanwhile, for the session the step starts.
        await Promise.all([
          sweepOnce(
            configDir,
            [
              persistent,
              besideSlot,
              parentKey === undefined ? undefined : `${parentKey}:${shapeHash}`,
            ].filter((read) => read !== undefined),
          ),
          loadAgentSdk(),
        ]);
        throwIfStopped();
        // A live process for this slot, or else the transcript its last one
        // left, resumed at its last finished step, or else for a branch's
        // first step, its parent's transcript forked where it branched off.
        const resumed = await withResumeReplay(
          configDir,
          await planStep(
            {
              live: persistent === undefined ? undefined : existing,
              parentRecord: () =>
                persistent === undefined || parentKey === undefined
                  ? Promise.resolve(undefined)
                  : readResumeRecord(configDir, `${parentKey}:${shapeHash}`, {
                      readFor: "fork",
                    }),
              record: () =>
                besideSlot !== undefined
                  ? readResumeRecord(configDir, besideSlot, {
                      readFor: "resume",
                      // The session's own process stays up: an aside reads
                      // only the steps its transcript already holds.
                      settled: () => Promise.resolve(),
                    })
                  : persistent === undefined
                    ? Promise.resolve({ missing: "no process of its own" })
                    : readResumeRecord(configDir, persistent, {
                        readFor: "resume",
                        // The slot's own process, when it is the one that
                        // cannot continue, goes either way: a resume carries
                        // its transcript on, and a cold start leaves it.
                        settled: settleTranscript,
                      }),
            },
            prompt,
          ),
        );
        const { plan } = resumed;
        ({ replay } = resumed);
        throwIfStopped();
        if (aside && plan.kind !== "resume") {
          // Asked again from nothing, an aside would cost what the whole
          // conversation does, for an answer its caller can go without.
          console.info(
            `[claude-account] session ${key ?? "(none)"} answered an aside with nothing: ${plan.kind === "cold" ? plan.why.detail : `a ${plan.kind} plan`}`,
          );
          controller.enqueue({
            finishReason: { raw: "aside", unified: "other" },
            type: "finish",
            usage: emptyUsage(),
          });
          controller.close();
          return;
        }
        const changedShape =
          key === undefined || persistent === undefined
            ? undefined
            : shapeChangeOf(key, shape);
        if (plan.kind === "cold" && persistent !== undefined) {
          // What the live process saw is not what this request continues,
          // and the slot goes on in a new transcript, which its record does
          // not name.
          existing?.close();
          dropTranscript(
            configDir,
            await removeResumeRecord(configDir, persistent),
          );
          if (key !== undefined) {
            closeOtherIdleSlots(key, persistent);
          }
        }
        planned = plan.kind;
        if (plan.kind === "resume") {
          // Its transcript goes on in a new process, cut back to its last
          // finished step.
          existing?.close();
        }
        if (plan.kind === "cold") {
          replay = await coldReplay(configDir, rest);
          // A replay re-sends the history uncached and loses what Claude
          // Code's own tools found, so each one says why it happened.
          const why = coldStartReason({
            busy: slot !== undefined && persistent === undefined,
            changedShape,
            kept: prompt.kept,
            oneOff: slot === undefined,
            why: plan.why,
          });
          if (why !== undefined && slot !== undefined) {
            console.warn(
              `[claude-account] session ${slot} cold start (${why.tag}), ${replay.how} replay of ${rest.length} messages: ${why.detail}`,
            );
          }
        }
        // A new process has yet to write its own.
        const writtenBefore =
          plan.kind === "live" && plan.session.transcript !== undefined
            ? await transcriptSize(
                configDir,
                plan.session.transcript.claudeSessionId,
              )
            : 0;
        throwIfStopped();
        let session = startOn(
          plan,
          replay?.onto,
          persistent,
          slot,
          shape,
          parentKey !== undefined,
        );
        let onTranscript = replay?.onto !== undefined;
        try {
          await runStep(session, async () => {
            if (plan.kind === "live") {
              await session.continueWith(plan.continuation);
              return;
            }
            const messages = plan.kind === "cold" ? rest : plan.messages;
            session.noteGiven(messages, { newTurn: true });
            session.send(replay?.send ?? turnContent(messages));
          });
        } catch (error) {
          // Claude Code did not get as far as a reply on the transcript
          // written for it, as when a release reads another format, and would
          // not on the next step's either, so the step goes on as text. A
          // spent plan or a refused sign-in, which the text would meet too,
          // is reported as a reply.
          if (
            replay?.onto === undefined ||
            aside ||
            session.replied ||
            session.closed
          ) {
            throw error;
          }
          throwIfStopped();
          console.warn(
            `[claude-account] session ${session.key} did not start on the transcript written for it, replaying as text: ${String(error)}`,
          );
          onTranscript = false;
          session.close();
          session = startOn(
            { kind: "cold", why: { detail: String(error), tag: "transcript" } },
            undefined,
            persistent,
            slot,
            shape,
            parentKey !== undefined,
          );
          const text = session;
          await runStep(text, () => {
            text.noteGiven(rest, { newTurn: true });
            text.send(coldStartContent(rest));
          });
          // Only now that the text went through, since a Claude Code that
          // starts on nothing would fail on a transcript too.
          reportReplayProblem(
            "Claude Code did not start on the history written for it",
            {
              cause: error,
              data: { claudeCode: executablePath, messages: rest.length },
              leftOut: false,
              sessionId: key,
            },
          );
        }
        const lost =
          onTranscript &&
          persistent !== undefined &&
          (await lostHistory(shape, key, replay, session));
        if (lost) {
          // The next step starts over from our own records, as text, rather
          // than going on from a conversation with a hole in it.
          session.close();
          dropTranscript(
            configDir,
            await removeResumeRecord(configDir, persistent),
          );
        } else if (persistent !== undefined) {
          // Beside the reply, which does not wait on it.
          void reportShortenedTexts(shape, key, session, writtenBefore);
        }
        if (shape.fast && session.fastMode) {
          const { disabledReason, state } = session.fastMode;
          // A pause after a rate limit ends by itself, so it is no reason.
          noteReportedFastMode(
            providerConfigId,
            state === "off" ? (disabledReason ?? "unknown") : undefined,
          );
        }
        if (session.contextWindow !== undefined) {
          // Claude Code's own word on the window, which the context budget
          // reads in place of the catalog's from the next request on.
          noteReportedContextLength(
            { params: { providerConfigId }, providerId: modelId },
            session.contextWindow,
          );
        }
        // Only a finished step moves the record on: one stopped or failed
        // leaves it naming the step before, which the next request resumes.
        if (
          !lost &&
          persistent !== undefined &&
          session.transcript &&
          session.leaf !== undefined
        ) {
          // Before the write, so a process that exits during it leaves the
          // transcript the record may already name.
          recorded.add(session);
          dropTranscript(
            configDir,
            await writeResumeRecord(configDir, persistent, {
              awaitingToolCallIds: session.awaitingToolCallIds,
              claudeSessionId: session.transcript.claudeSessionId,
              forkPoint: session.forkPoint,
              leaf: session.leaf,
              seen: session.seen,
              ...(session.seenAtForkPoint && {
                seenAtForkPoint: session.seenAtForkPoint,
              }),
            }),
          );
          if (key !== undefined) {
            latestSlots.set(key, persistent);
          }
        }
        if (persistent === undefined) {
          // Nothing continues a one-off, so a tool call it ended on would
          // only hold its process open.
          session.close();
        }
        controller.close();
      } catch (error) {
        // A resumed process that failed by itself before any of a reply
        // failed at the resume, whatever it said, which a retry does not
        // change, so the slot starts cold next time. One the person stopped,
        // or whose reader went away, was closed here; one that reached
        // Claude's API, to be refused for its sign-in or its plan's usage,
        // reported that as an assistant entry.
        const resumeFailed =
          planned === "resume" &&
          persistent !== undefined &&
          running !== undefined &&
          !running.replied &&
          !running.closed &&
          options.abortSignal?.aborted !== true;
        running?.close();
        if (resumeFailed) {
          dropTranscript(
            configDir,
            await removeResumeRecord(configDir, persistent),
          );
        }
        // An abort closes the process, which reads as Claude Code exiting by
        // itself. The signal's own reason says it was stopped or timed out,
        // as a fetch aborted by it would.
        const { abortSignal } = options;
        controller.enqueue({
          error: abortSignal?.aborted ? abortSignal.reason : error,
          type: "error",
        });
        controller.close();
      } finally {
        // The process the transcript was written for has read it into one of
        // its own by the end of its step.
        dropTranscript(configDir, replay?.onto?.claudeSessionId);
        options.abortSignal?.removeEventListener("abort", onAbort);
      }
    },
  });
}

/**
 * The process a step starts on: the live one, or a new one on the transcript
 * the plan names, or on a new transcript for a cold start, or in place of
 * either on the entry of the one written for a replay. A one-off's keeps no
 * transcript, and is not among the live processes.
 */
function startOn(
  plan: StepStart<ClaudeCodeSession>,
  written: TranscriptEntry | undefined,
  persistent: string | undefined,
  slot: string | undefined,
  shape: SessionShape,
  isBranch: boolean,
) {
  const open = (
    planned: TranscriptStart,
    claudeSessionId: string = randomUUID(),
  ) => {
    const start: TranscriptStart =
      written === undefined
        ? planned
        : { at: written.at, from: written.claudeSessionId, kind: "fork" };
    const created = new ClaudeCodeSession(
      slot ?? randomUUID(),
      shape,
      () => {
        if (sessions.get(created.key) === created) {
          sessions.delete(created.key);
        }
      },
      persistent !== undefined
        ? { claudeSessionId, start }
        : // An aside's process reads the transcript it starts on and
          // leaves it as it was.
          start.kind === "fork"
          ? { claudeSessionId, start: { ...start, kind: "read" } }
          : undefined,
      isBranch,
    );
    if (persistent !== undefined) {
      sessions.set(created.key, created);
      writers.set(claudeSessionId, created);
      void created.exited.then(() => {
        if (writers.get(claudeSessionId) === created) {
          writers.delete(claudeSessionId);
        }
        if (!recorded.has(created)) {
          dropTranscript(shape.configDir, claudeSessionId);
        }
      });
    }
    return created;
  };
  switch (plan.kind) {
    case "live": {
      return plan.session;
    }
    case "resume": {
      // Into a transcript of its own, cut at the record's last entry, so
      // every transcript is one line of entries. Resumed in place, the file
      // branches where the stopped step's reply did, and Claude Code loads a
      // branched transcript from its newest `last-prompt` checkpoint, which
      // the stopped process wrote on its dead branch as it exited: until the
      // resumed process ends a turn, a branch forking at an entry on the live
      // branch is refused ("No message found with message.uuid").
      const session = open({
        at: plan.at,
        from: plan.claudeSessionId,
        kind: "fork",
      });
      console.info(
        persistent === undefined
          ? `[claude-account] an aside read its session's Claude Code transcript at its last finished step, asking ${plan.messages.length} messages after it`
          : `[claude-account] session ${session.key} resumed its Claude Code transcript at its last finished step, replaying ${plan.messages.length} messages after it${plan.restart === undefined ? "" : ` (its live process could not continue: ${plan.restart})`}`,
      );
      return session;
    }
    case "fork": {
      const session = open({ at: plan.at, from: plan.from, kind: "fork" });
      console.info(
        `[claude-account] session ${session.key} forked its parent's Claude Code transcript`,
      );
      return session;
    }
    case "cold": {
      return open({ kind: "new" });
    }
  }
}

/** History of ours a step starts by replaying. */
interface Replay {
  /** The messages `onto` was written with. */
  history: ReplayFrame[];
  how: "native" | "text";
  /**
   * The transcript written with everything but the last message, when there
   * is anything else.
   */
  onto?: TranscriptEntry;
  /** The last message, which starts the step. */
  send: ContentBlockParam[];
}

/**
 * Whether this process met a Claude Code that passes over part of a
 * transcript written for it. History goes to it as text from then on.
 */
let passesOverHistory = false;

/** Whether Claude Code answered without some of the history it was given. */
async function lostHistory(
  { configDir, executablePath }: SessionShape,
  sessionId: string | undefined,
  replay: Replay | undefined,
  { forkPoint, transcript }: ClaudeCodeSession,
) {
  if (
    replay === undefined ||
    forkPoint === undefined ||
    transcript === undefined
  ) {
    return false;
  }
  const read = await unreadHistory(configDir, replay.history, {
    at: forkPoint,
    claudeSessionId: transcript.claudeSessionId,
  });
  if (read === undefined) {
    console.warn(
      `[claude-account] could not tell whether Claude Code read all of the history written for it`,
    );
    return false;
  }
  if (read.unread === 0) {
    return false;
  }
  passesOverHistory = true;
  reportReplayProblem(
    "Claude Code left out part of the history written for it",
    {
      data: { ...read, claudeCode: executablePath },
      leftOut: true,
      sessionId,
    },
  );
  return true;
}

/** Reports any text of a finished step that Claude Code did not give the model whole. */
async function reportShortenedTexts(
  { configDir, executablePath }: SessionShape,
  sessionId: string | undefined,
  { given, leaf, transcript }: ClaudeCodeSession,
  writtenBefore: number,
) {
  if (leaf === undefined || transcript === undefined) {
    return;
  }
  const shortened = await shortenedTexts(
    configDir,
    given,
    { at: leaf, claudeSessionId: transcript.claudeSessionId },
    writtenBefore,
  ).catch(() => undefined);
  if (shortened === undefined) {
    console.warn(
      `[claude-account] could not tell whether Claude Code gave the model all of a step's text`,
    );
    return;
  }
  if (shortened.length === 0) {
    return;
  }
  const count = (as: GivenText["as"]) =>
    shortened.filter((each) => each.as === as).length;
  reportReplayProblem(
    "Claude Code shortened or left out text it was given in a step",
    {
      data: {
        claudeCode: executablePath,
        given: given.length,
        longest: Math.max(...shortened.map(({ text }) => text.length)),
        messages: count("message"),
        notes: count("note"),
        results: count("result"),
      },
      leftOut: true,
      sessionId,
    },
  );
}

/** Replays frames after an entry of a transcript, or on their own. */
async function nativeReplay(
  configDir: string | undefined,
  frames: ReplayFrame[],
  after?: TranscriptEntry,
): Promise<Replay> {
  const last = frames.at(-1);
  if (last === undefined) {
    throw new Error("There is nothing to replay.");
  }
  const history = frames.slice(0, -1);
  if (history.length > 0 && passesOverHistory) {
    throw new Error("This Claude Code passes over part of a transcript.");
  }
  return {
    history,
    how: "native",
    // One message starts the step on the entry the plan names.
    ...(frames.length > 1 && {
      onto: await writeReplayTranscript(configDir, history, after),
    }),
    send: last.content,
  };
}

/**
 * What a resume, or a fork adding its parent's step, replays onto its
 * transcript, or a cold start in its place when what the request adds cannot
 * be told that way.
 */
async function withResumeReplay(
  configDir: string | undefined,
  plan: StepStart<ClaudeCodeSession>,
): Promise<{ plan: StepStart<ClaudeCodeSession>; replay?: Replay }> {
  // A fork adding only said messages sends them as a turn; one adding its
  // parent's step replays it.
  if (
    plan.kind === "live" ||
    plan.kind === "cold" ||
    (plan.kind === "fork" && branchIsSaid(plan.messages))
  ) {
    return { plan };
  }
  try {
    const frames = replayFrames(
      plan.messages,
      TOOL_PREFIX,
      plan.kind === "resume" ? plan.awaitingToolCallIds : [],
      plan.kind === "fork",
    );
    return {
      plan,
      replay: await nativeReplay(configDir, frames, {
        at: plan.at,
        claudeSessionId:
          plan.kind === "fork" ? plan.from : plan.claudeSessionId,
      }),
    };
  } catch (error) {
    const detail = `what follows its transcript cannot be replayed: ${String(error)}`;
    return {
      plan: {
        kind: "cold",
        why:
          plan.kind === "fork"
            ? { detail, tag: "fork" }
            : plan.restart === undefined
              ? { detail, tag: "transcript" }
              : { detail: `${plan.restart}; ${detail}`, tag: "restart" },
      },
    };
  }
}

/**
 * How a process that has seen nothing is given the request's messages:
 * natively, as turns of its own, when the history can be told that way, else
 * as the lossy text of `coldStartContent`.
 */
async function coldReplay(
  configDir: string | undefined,
  rest: LanguageModelV4Message[],
): Promise<Replay> {
  try {
    return await nativeReplay(configDir, replayFrames(rest, TOOL_PREFIX));
  } catch (error) {
    console.warn(
      `[claude-account] native replay refused, replaying as text: ${String(error)}`,
    );
    return { history: [], how: "text", send: coldStartContent(rest) };
  }
}

/**
 * A fingerprint of each part of the shape each session's last step ran
 * with, kept for as long as this process runs.
 */
const lastShapes = new Map<string, Record<string, string>>();

/**
 * Which parts of `shape` differ from the one the session's last step ran
 * with, named for the log ("system prompt and tools"), if any. Notes `shape`
 * as the session's latest.
 */
function shapeChangeOf(key: string, shape: SessionShape) {
  const parts: Record<string, string> = Object.fromEntries(
    Object.entries({
      "Claude Code": [shape.executablePath, shape.configDir],
      "built-in tools": shape.builtInTools,
      "system prompt": shape.systemPrompt,
      tools: shape.tools.map((tool) => [
        tool.name,
        tool.description,
        tool.inputSchema,
      ]),
    }).map(([name, value]) => [
      name,
      createHash("sha256").update(JSON.stringify(value)).digest("hex"),
    ]),
  );
  const last = lastShapes.get(key);
  lastShapes.set(key, parts);
  if (last === undefined) {
    return undefined;
  }
  const changed = Object.keys(parts).filter(
    (name) => parts[name] !== last[name],
  );
  return changed.length > 0 ? changed.join(" and ") : undefined;
}

/**
 * Close a session's processes for request shapes it has moved on from (its
 * tools or prompt changed), so each does not wait out its idle time.
 */
function closeOtherIdleSlots(key: string, keep: string | undefined) {
  for (const [slot, session] of sessions) {
    if (slot !== keep && slot.startsWith(`${key}:`) && !session.busy) {
      session.close();
    }
  }
}

const EFFORTS: EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

/**
 * Tools a request names for Claude Code, as a search does with
 * `{ "claude-account": { builtInTools: ["WebSearch"] } }`: those of its own to
 * run, or those of ours it may start beside other calls.
 */
function toolNamesAsked(
  options: LanguageModelV4CallOptions,
  option: "builtInTools" | "startsTogether",
) {
  const asked = options.providerOptions?.[CLAUDE_ACCOUNT_PROVIDER_ID]?.[option];
  return Array.isArray(asked)
    ? asked.filter((tool): tool is string => typeof tool === "string")
    : [];
}

/**
 * Whether a request asks something beside its session, `{ "claude-account":
 * { aside: true } }`, as a suggested next message does: the session's
 * messages and one question, answered from what its transcript holds and
 * never added to it.
 */
function isAside(options: LanguageModelV4CallOptions) {
  return options.providerOptions?.[CLAUDE_ACCOUNT_PROVIDER_ID]?.aside === true;
}

/**
 * Which of our sessions a request belongs to, and so which process and
 * transcript answer it: `{ "claude-account": { sessionId } }`, its own even
 * for a branch, whose client session header may name its parent's for the
 * caches other providers route by. The header stands in where no id is given.
 */
function sessionKeyOf(options: LanguageModelV4CallOptions) {
  const asked =
    options.providerOptions?.[CLAUDE_ACCOUNT_PROVIDER_ID]?.sessionId;
  return typeof asked === "string"
    ? asked
    : options.headers?.[CLIENT_SESSION_ID_HEADER];
}

/**
 * The session a branch left, `{ "claude-account": { parentSessionId } }`,
 * whose transcript its first step can fork rather than replay.
 */
function parentKeyOf(options: LanguageModelV4CallOptions) {
  const asked =
    options.providerOptions?.[CLAUDE_ACCOUNT_PROVIDER_ID]?.parentSessionId;
  return typeof asked === "string" ? asked : undefined;
}

function effortOf(options: LanguageModelV4CallOptions) {
  const asked = options.providerOptions?.[CLAUDE_ACCOUNT_PROVIDER_ID]?.effort;
  return EFFORTS.find((effort) => effort === asked);
}

/** One whole step from `doStream`, for callers that do not stream. */
async function collect({
  stream,
}: {
  stream: ReadableStream<LanguageModelV4StreamPart>;
}) {
  const content: LanguageModelV4Content[] = [];
  const texts = new Map<string, { text: string; type: "reasoning" | "text" }>();
  let finishReason: LanguageModelV4FinishReason = {
    raw: undefined,
    unified: "other",
  };
  let usage = emptyUsage();
  for await (const part of stream) {
    // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- the AI SDK's stream parts; a collected step keeps only text, reasoning and tool calls
    switch (part.type) {
      case "text-start":
      case "reasoning-start": {
        const entry = {
          text: "",
          type:
            part.type === "text-start"
              ? ("text" as const)
              : ("reasoning" as const),
        };
        texts.set(part.id, entry);
        content.push(entry);
        break;
      }
      case "text-delta":
      case "reasoning-delta": {
        const entry = texts.get(part.id);
        if (entry) {
          entry.text += part.delta;
        }
        break;
      }
      case "tool-call": {
        content.push(part);
        break;
      }
      case "finish": {
        finishReason = part.finishReason;
        usage = part.usage;
        break;
      }
      case "error": {
        throw part.error;
      }
      default: {
        break;
      }
    }
  }
  return { content, finishReason, usage, warnings: [] };
}
