import ms from "ms";
import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CHAT_FOLDER_NAMES } from "../constants";
import { RelativePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { absolutePathJoin } from "./absolute-path-join";
import { noteTick, resetAwakeClock, startAwakeClock } from "./awake-clock";
import { BACKGROUND_PROCESS_TEARDOWN_MS } from "./background-process-teardown";
import {
  handOverBackgroundProcesses,
  killBackgroundProcess,
  killSessionBackgroundProcesses,
  listBackgroundProcesses,
  listChatBackgroundProcesses,
  MAX_RUNNING_BACKGROUND_PROCESSES,
  nextStatus,
  promoteBackgroundProcess,
  readBackgroundProcess,
  startBackgroundRun,
} from "./background-processes";
import { MAX_RUNNING_AGE_MS } from "./shell-commands/background-job-commands";
import { currentShellOutputSink } from "./shell-commands/output-sink";
import { spillLargeOutput } from "./shell-output-spill";
import { workDir } from "./work-dir";

const usedSessionIds: StoreId.Session[] = [];

/**
 * A run the test drives by hand: it emits through the sink the registry installs
 * (which is how the real native-binary shims stream) and finishes when told to.
 */
function controllableRun({
  settleOnAbort = true,
}: { settleOnAbort?: boolean } = {}) {
  let settle: (value: { exitCode: number; output: string }) => void = () => {
    return;
  };
  let emit: (text: string) => Promise<void> = async () => {
    await Promise.resolve();
  };
  let aborted = false;

  let fail: (reason: Error) => void = () => {
    return;
  };

  return {
    get aborted() {
      return aborted;
    },
    emit: async (text: string) => {
      await emit(text);
    },
    finish: (value: { exitCode: number; output: string }) => {
      settle(value);
    },
    run: ({ signal }: { signal: AbortSignal }) => {
      const sink = currentShellOutputSink();
      if (!sink) {
        throw new Error("expected an output sink to be installed");
      }
      emit = async (text) => {
        await sink(text);
      };
      signal.addEventListener("abort", () => {
        aborted = true;
        // A real killed subprocess settles: execa rejects once the child is gone.
        // Without this the double would look like a process ignoring SIGTERM,
        // which is what `settleOnAbort: false` is for.
        if (settleOnAbort) {
          fail(new Error("aborted"));
        }
      });
      return new Promise<{ exitCode: number; output: string }>(
        (resolve, reject) => {
          settle = resolve;
          fail = reject;
        },
      );
    },
  };
}

/**
 * A task to hold log files, plus its own session, which is what the registry keys
 * on. Separate sessions keep the module-level registry from leaking ids between
 * tests.
 *
 * The chat's folder is cleared because the mock workspace is a fixed path: logs
 * written by an earlier run would otherwise still be there, and ids are handed out
 * from what is on disk, so every run would start further along than the last.
 */
function makeOwner(name: string) {
  const chatId = ChatIdSchema.parse(
    `01k${name
      .replaceAll(/[^a-z0-9]/g, "")
      .padEnd(23, "0")
      .slice(0, 23)}`,
  );
  createMockChatConfig(chatId);
  rmSync(workDir(chatId), { force: true, recursive: true });
  const sessionId = StoreId.newSessionId();
  usedSessionIds.push(sessionId);
  return { sessionId, chatId };
}

function promote(
  owner: ReturnType<typeof makeOwner>,
  command: string,
  options?: {
    explanation?: string;
    settleOnAbort?: boolean;
  },
) {
  const controllable = controllableRun(options);
  const handle = startBackgroundRun({
    callerSignal: new AbortController().signal,
    command,
    explanation: options?.explanation,
    run: controllable.run,
  });
  const promoted = promoteBackgroundProcess({ handle, ...owner });
  if ("error" in promoted) {
    throw new Error(promoted.error);
  }
  return { controllable, handle, info: promoted.info };
}

/**
 * A promoted run that streams `streamed` live, then has its shell spill
 * `stdout` to the chat's spill file as bash does, too large to send whole.
 * With `streamsBeforePromotion`, `streamed` arrives before the run is
 * promoted, as a command that prints first and then outlives its window does.
 */
function promoteSpilling(
  owner: ReturnType<typeof makeOwner>,
  {
    streamed,
    streamsBeforePromotion = false,
    stdout,
  }: { streamed: string; streamsBeforePromotion?: boolean; stdout: string },
) {
  const spillPath = RelativePathSchema.parse(
    path.posix.join(CHAT_FOLDER_NAMES.toolOutput, "part-1.log"),
  );
  const spillTo = absolutePathJoin(workDir(owner.chatId), spillPath);
  let markPromoted: () => void = () => undefined;
  const promotedNow = new Promise<void>((resolve) => {
    markPromoted = resolve;
  });
  const handle = startBackgroundRun({
    callerSignal: new AbortController().signal,
    command: "node work/report.js",
    run: async () => {
      if (streamed && streamsBeforePromotion) {
        await currentShellOutputSink()?.(streamed);
      }
      // Promoted before it writes the rest, as one that outlives its window
      // is, so what streams after reaches the log.
      await promotedNow;
      if (streamed && !streamsBeforePromotion) {
        await currentShellOutputSink()?.(streamed);
      }
      const sent = await spillLargeOutput(
        { env: {}, exitCode: 0, stderr: "", stdout },
        async (output) => {
          await fs.mkdir(path.dirname(spillTo), { recursive: true });
          await fs.writeFile(spillTo, output);
        },
      );
      return {
        exitCode: 0,
        output: sent.stdout,
        ...(sent.spilled && {
          spilled: sent.spilled,
          spillFile: { absolute: spillTo, path: spillPath },
        }),
      };
    },
  });
  const promoted = promoteBackgroundProcess({ handle, ...owner });
  if ("error" in promoted) {
    throw new Error(promoted.error);
  }
  markPromoted();
  return { handle, info: promoted.info };
}

/** Output over the shell's spill size, with `MARKER` only in its middle. */
const spilledOutput = `${"a".repeat(600_000)}MARKER${"b".repeat(600_000)}\n`;

/**
 * Runs a stop of a process that never settles past the termination grace on a
 * fake clock, rather than waiting the grace out for real.
 */
async function pastTerminationGrace<T>(stop: () => Promise<T>) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let done = false;
    const stopped = stop().finally(() => {
      done = true;
    });
    while (!done) {
      // The stop reaches its grace timer after real I/O, which a fake clock
      // does not move, so let the event loop turn before each advance.
      await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(BACKGROUND_PROCESS_TEARDOWN_MS);
    }
    return await stopped;
  } finally {
    vi.useRealTimers();
  }
}

afterEach(async () => {
  await Promise.all(
    usedSessionIds.splice(0).map((id) => killSessionBackgroundProcesses(id)),
  );
});

describe("background processes", () => {
  it("streams a running command's output to successive reads", async () => {
    const owner = makeOwner("streams");
    const { controllable, info } = promote(owner, "node work/server.js");
    await controllable.emit("listening\n");

    const first = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });
    expect(first?.output).toBe("listening\n");
    expect(first?.info.status).toBe("running");

    await controllable.emit("request /\n");
    const second = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });
    // Only what arrived since the previous read.
    expect(second?.output).toBe("request /\n");

    const third = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });
    expect(third?.output).toBe("");
  });

  it("returns early from a long wait when the command exits", async () => {
    const owner = makeOwner("exits");
    const { controllable, info } = promote(owner, "pnpm build");
    await controllable.emit("building\n");

    const read = readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 60_000,
    });
    controllable.finish({ exitCode: 0, output: "building\ndone\n" });

    const result = await read;
    expect(result?.info.status).toBe("exited");
    expect(result?.info.exitCode).toBe(0);
    // The final shell output includes a builtin line that did not stream, so it
    // is labeled and appended instead of being silently lost.
    expect(result?.output).toMatchInlineSnapshot(`
      "building
      [final shell output]
      building
      done
      "
    `);
  });

  it("collects everything written during the wait, not just the first chunk", async () => {
    const owner = makeOwner("collects");
    const { controllable, info } = promote(owner, "node work/tick.js");

    const read = readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 80,
    });
    await controllable.emit("tick 1\n");
    await new Promise((resolve) => setTimeout(resolve, 10));
    await controllable.emit("tick 2\n");

    const collected = await read;
    expect(collected?.output).toBe("tick 1\ntick 2\n");
  });

  it("hands a command that streamed nothing its whole output at exit", async () => {
    const owner = makeOwner("builtins");
    const { controllable, info } = promote(
      owner,
      "for i in 1 2; do echo $i; done",
    );
    controllable.finish({ exitCode: 0, output: "1\n2\n" });

    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });
    expect(read?.output).toBe("1\n2\n");
  });

  it("aborts the run on kill and reports it as killed", async () => {
    const owner = makeOwner("kill");
    const { controllable, info } = promote(owner, "node work/server.js");

    const killed = await killBackgroundProcess({
      by: "agent",
      id: info.id,
      sessionId: owner.sessionId,
    });
    expect(killed?.info.status).toBe("killed");
    expect(killed?.stoppedByThisCall).toBe(true);
    expect(controllable.aborted).toBe(true);

    // A second kill is harmless, but must not claim it stopped anything.
    const again = await killBackgroundProcess({
      by: "agent",
      id: info.id,
      sessionId: owner.sessionId,
    });
    expect(again?.info.status).toBe("killed");
    expect(again?.stoppedByThisCall).toBe(false);
  });

  it("takes the real result of a process that outlives its own kill", async () => {
    const owner = makeOwner("stubborn");
    const { controllable, info } = promote(owner, "node work/server.js", {
      settleOnAbort: false,
    });

    // Nothing settles, so the stop gives up and says so rather than claiming a
    // process it could not confirm was gone.
    const killed = await pastTerminationGrace(() =>
      killBackgroundProcess({
        by: "agent",
        id: info.id,
        sessionId: owner.sessionId,
      }),
    );
    expect(killed?.info.status).toBe("termination-uncertain");
    expect(killed?.terminationConfirmed).toBe(false);

    controllable.finish({ exitCode: 3, output: "wrote this on the way out\n" });
    await vi.waitFor(() => {
      expect(listBackgroundProcesses(owner.sessionId)[0]?.status).toBe(
        "killed",
      );
    });

    // The exit code and the last output are the answer the kill could not give.
    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      signal: new AbortController().signal,
      waitMs: 0,
    });
    expect(read?.info.exitCode).toBe(3);
    expect(read?.output).toContain("wrote this on the way out");
  });

  it("refuses to promote when the log file cannot be opened", async () => {
    const owner = makeOwner("nolog");
    // A regular file where the log directory belongs, so creating it fails the
    // way a permission or layout problem on the real disk would.
    const toolOutput = absolutePathJoin(
      workDir(owner.chatId),
      CHAT_FOLDER_NAMES.toolOutput,
    );
    await fs.mkdir(workDir(owner.chatId), { recursive: true });
    await fs.writeFile(toolOutput, "not a directory", "utf8");

    const controllable = controllableRun();
    const caller = new AbortController();
    const handle = startBackgroundRun({
      callerSignal: caller.signal,
      command: "node work/server.js",
      run: controllable.run,
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });

    // Returned, not thrown: a throw here would escape with the caller's signal
    // already past the point of stopping it, leaving a process nothing lists.
    expect("error" in promoted && promoted.error).toContain(
      "Could not open a log file",
    );
    expect(listBackgroundProcesses(owner.sessionId)).toHaveLength(0);

    // The caller still holds the run, so it is stoppable.
    handle.abort();
    expect(controllable.aborted).toBe(true);
  });

  // The work folder is the agent's, so a program it ran may have put a link
  // where the next log goes, whose name a first command gave away. The log
  // is written by the app, which no sandbox holds, so a link followed there
  // overwrites whatever it leads to.
  it.skipIf(process.platform === "win32").each([
    {
      label: "the log's own name",
      plant: async (work: string, victims: string) => {
        const victim = path.join(victims, "victim.txt");
        await fs.symlink(
          victim,
          path.join(work, CHAT_FOLDER_NAMES.toolOutput, "bg_2.log"),
        );
        return victim;
      },
    },
    {
      label: "the log folder",
      plant: async (work: string, victims: string) => {
        const toolOutput = path.join(work, CHAT_FOLDER_NAMES.toolOutput);
        await fs.rm(toolOutput, { recursive: true });
        await fs.symlink(victims, toolOutput);
        return path.join(victims, "bg_2.log");
      },
    },
    {
      label: "the work folder itself",
      plant: async (work: string, victims: string) => {
        await fs.rm(work, { recursive: true });
        await fs.symlink(victims, work);
        await fs.mkdir(path.join(victims, CHAT_FOLDER_NAMES.toolOutput));
        return path.join(victims, CHAT_FOLDER_NAMES.toolOutput, "bg_2.log");
      },
    },
  ])("writes no log through a link at $label", async ({ label, plant }) => {
    const owner = makeOwner(`link ${label}`);
    const first = promote(owner, "node first.js");
    first.handle.abort();
    const victims = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "log-victim-")),
    );
    const victim = await plant(workDir(owner.chatId), victims);
    await fs.writeFile(victim, "keep me\n");

    const controllable = controllableRun();
    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node second.js",
      run: controllable.run,
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });
    if (!("error" in promoted)) {
      await controllable.emit("overwritten\n");
    }

    expect("error" in promoted && promoted.error).toContain(
      "Could not open a log file",
    );
    expect(await fs.readFile(victim, "utf8")).toBe("keep me\n");
    handle.abort();
    await fs.rm(workDir(owner.chatId), { force: true, recursive: true });
    await fs.rm(victims, { force: true, recursive: true });
  });

  // The agent writes one for every call; a surface with a single line to spend
  // on a process says this rather than making the reader parse the command.
  it("carries the starting call's explanation onto the process", () => {
    const owner = makeOwner("explained");
    const { info } = promote(owner, "node work/server.js", {
      explanation: "Starting the Node static server",
    });

    expect(info.explanation).toBe("Starting the Node static server");
    expect(listChatBackgroundProcesses(owner.chatId)[0]?.explanation).toBe(
      "Starting the Node static server",
    );
  });

  // Optional in the schema, so a model that skips it must not break the record.
  it("leaves the explanation unset when the call had none", () => {
    const owner = makeOwner("unexplained");
    const { info } = promote(owner, "node work/server.js");

    expect(info.explanation).toBeUndefined();
  });

  it("reports nothing for an unknown id", async () => {
    const owner = makeOwner("unknown");
    expect(
      await readBackgroundProcess({
        id: "bg_99",
        sessionId: owner.sessionId,
        waitMs: 0,
      }),
    ).toBeUndefined();
    expect(
      await killBackgroundProcess({
        by: "agent",
        id: "bg_99",
        sessionId: owner.sessionId,
      }),
    ).toBeUndefined();
  });

  it("refuses to promote past the running cap, naming what is live", () => {
    const owner = makeOwner("capped");
    for (let i = 0; i < MAX_RUNNING_BACKGROUND_PROCESSES; i++) {
      promote(owner, `node work/idle-${i}.js`);
    }

    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/one-too-many.js",
      run: controllableRun().run,
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });

    expect("error" in promoted && promoted.error).toContain(
      "Too many background processes",
    );
    expect("error" in promoted && promoted.error).toContain("bg_1");
    expect(listBackgroundProcesses(owner.sessionId)).toHaveLength(
      MAX_RUNNING_BACKGROUND_PROCESSES,
    );
  });

  it("applies the running cap across sessions in one task", () => {
    const chatId = makeOwner("sharedcap").chatId;
    const sessions = Array.from(
      { length: MAX_RUNNING_BACKGROUND_PROCESSES },
      () => {
        const sessionId = StoreId.newSessionId();
        usedSessionIds.push(sessionId);
        return { sessionId, chatId };
      },
    );
    for (const [index, session] of sessions.entries()) {
      promote(session, `node work/idle-${index}.js`);
    }

    const extraSession = {
      sessionId: StoreId.newSessionId(),
      chatId,
    };
    usedSessionIds.push(extraSession.sessionId);
    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/one-too-many.js",
      run: controllableRun().run,
    });

    const promoted = promoteBackgroundProcess({ handle, ...extraSession });

    // A kill only reaches the session that started the process, so naming
    // another session's id would send the agent after one it cannot stop.
    expect("error" in promoted && promoted.error).toMatchInlineSnapshot(
      `"Too many background processes already running for this task (8). 8 of them were started by another session and cannot be stopped from here."`,
    );
    handle.abort();
  });

  it("names only the processes the refused session can kill", () => {
    const chatId = makeOwner("mixedcap").chatId;
    const others = Array.from(
      { length: MAX_RUNNING_BACKGROUND_PROCESSES - 1 },
      () => {
        const sessionId = StoreId.newSessionId();
        usedSessionIds.push(sessionId);
        return { sessionId, chatId };
      },
    );
    for (const [index, session] of others.entries()) {
      promote(session, `node work/theirs-${index}.js`);
    }

    const owner = { sessionId: StoreId.newSessionId(), chatId };
    usedSessionIds.push(owner.sessionId);
    promote(owner, "node work/mine.js");

    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/one-too-many.js",
      run: controllableRun().run,
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });

    expect("error" in promoted && promoted.error).toMatchInlineSnapshot(
      `"Too many background processes already running for this task (8). Kill one before starting another: bg_8 (node work/mine.js). 7 of them were started by another session and cannot be stopped from here."`,
    );
    handle.abort();
  });

  it("keeps a promoted run alive after its caller's signal aborts", async () => {
    const owner = makeOwner("detaches");
    const controller = new AbortController();
    const controllable = controllableRun();
    const handle = startBackgroundRun({
      callerSignal: controller.signal,
      command: "node work/server.js",
      run: controllable.run,
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });
    if ("error" in promoted) {
      throw new Error(promoted.error);
    }

    // The tool call that started the run returns, aborting its signal.
    controller.abort();
    await controllable.emit("still here\n");

    expect(controllable.aborted).toBe(false);
    const read = await readBackgroundProcess({
      id: promoted.info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });
    expect(read?.output).toBe("still here\n");
  });

  it("cancels a run that was never promoted when its caller aborts", () => {
    makeOwner("unpromoted");
    const controller = new AbortController();
    const controllable = controllableRun();
    startBackgroundRun({
      callerSignal: controller.signal,
      command: "node work/short.js",
      run: controllable.run,
    });

    controller.abort();

    expect(controllable.aborted).toBe(true);
  });

  it("writes the complete output to the process's log file", async () => {
    const owner = makeOwner("logs");
    const { controllable, info } = promote(owner, "node work/tick.js");
    await controllable.emit("tick 1\n");
    controllable.finish({ exitCode: 0, output: "tick 1\n" });
    await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    const log = await fs.readFile(
      absolutePathJoin(workDir(owner.chatId), info.logFilePath),
      "utf8",
    );
    expect(log).toMatchInlineSnapshot(`
      "$ node work/tick.js
      tick 1
      "
    `);
  });

  it("appends same-length final shell output when its content differs", async () => {
    const owner = makeOwner("transformed");
    const { controllable, handle, info } = promote(
      owner,
      "node work/lower.js | transform",
    );
    await controllable.emit("lower\n");
    await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });

    controllable.finish({ exitCode: 0, output: "UPPER\n" });
    await handle.completion;
    const finalRead = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    expect(finalRead?.output).toMatchInlineSnapshot(`
      "[final shell output]
      UPPER
      "
    `);
  });

  it("explains when shell redirection consumes live subprocess output", async () => {
    const owner = makeOwner("redirected");
    const { controllable, handle, info } = promote(
      owner,
      "node work/report.js > work/report.txt",
    );
    await controllable.emit("written to the file\n");
    await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });

    controllable.finish({ exitCode: 0, output: "" });
    await handle.completion;
    const finalRead = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    expect(finalRead?.output).toMatchInlineSnapshot(`
      "[final shell output was empty; earlier live subprocess output was consumed or redirected by the shell]
      "
    `);
  });

  it("does not append final shell output when it matches streamed output", async () => {
    const owner = makeOwner("duplicate");
    const { controllable, handle, info } = promote(
      owner,
      "node work/report.js",
    );
    await controllable.emit("same\n");
    await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });

    controllable.finish({ exitCode: 0, output: "same\n" });
    await handle.completion;
    const finalRead = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    expect(finalRead?.output).toBe("");
  });

  it("names the spill file in the log of a promoted command whose large output never streamed", async () => {
    const owner = makeOwner("spillednostream");
    const { handle, info } = promoteSpilling(owner, {
      streamed: "",
      stdout: spilledOutput,
    });
    await handle.completion;
    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    const spillFilePath = read?.info.spillFilePath;
    if (spillFilePath === undefined) {
      throw new Error("expected the finished job to name its spill file");
    }
    const log = await fs.readFile(
      absolutePathJoin(workDir(owner.chatId), info.logFilePath),
      "utf8",
    );
    expect(log).not.toContain("MARKER");
    expect(log).toContain(
      `[Output truncated; the whole output is in ${spillFilePath}]`,
    );
    expect(read?.output).toContain(spillFilePath);
    expect(
      await fs.readFile(
        absolutePathJoin(workDir(owner.chatId), spillFilePath),
        "utf8",
      ),
    ).toContain("MARKER");
  });

  it("does not append a spilled final output that matches what streamed", async () => {
    const owner = makeOwner("spilledstreamed");
    const { handle, info } = promoteSpilling(owner, {
      streamed: spilledOutput,
      stdout: spilledOutput,
    });
    await handle.completion;
    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    const log = await fs.readFile(
      absolutePathJoin(workDir(owner.chatId), info.logFilePath),
      "utf8",
    );
    expect(log).toContain("MARKER");
    expect(log).not.toContain("[final shell output]");
    expect(read?.info.spillFilePath).toBe(undefined);
  });

  it("names the spill file of a matching output that streamed before promotion", async () => {
    const owner = makeOwner("spilledearly");
    const { handle, info } = promoteSpilling(owner, {
      streamed: spilledOutput,
      streamsBeforePromotion: true,
      stdout: spilledOutput,
    });
    await handle.completion;
    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });

    const spillFilePath = read?.info.spillFilePath;
    if (spillFilePath === undefined) {
      throw new Error("expected the finished job to name its spill file");
    }
    const log = await fs.readFile(
      absolutePathJoin(workDir(owner.chatId), info.logFilePath),
      "utf8",
    );
    // Promotion kept only the buffer's tail of what streamed.
    expect(log).not.toContain("MARKER");
    expect(log).not.toContain("[final shell output]");
    expect(log).toContain(
      `[Output truncated; the whole output is in ${spillFilePath}]`,
    );
    expect(read?.output).toContain(spillFilePath);
    expect(
      await fs.readFile(
        absolutePathJoin(workDir(owner.chatId), spillFilePath),
        "utf8",
      ),
    ).toContain("MARKER");
  });

  it("cancels a run whose caller had already aborted", () => {
    makeOwner("prealigned");
    const controller = new AbortController();
    // Stopped between the tool call being scheduled and this running, which
    // fires no listener because the abort already happened.
    controller.abort();

    let runSignal: AbortSignal | undefined;
    startBackgroundRun({
      callerSignal: controller.signal,
      command: "node work/short.js",
      run: ({ signal }) => {
        runSignal = signal;
        return new Promise<{ exitCode: number; output: string }>(() => {
          // Never settles; the assertion is on the signal it was handed.
        });
      },
    });

    // What a real shim reads: execa rejects an already-aborted cancelSignal,
    // and `watchSubprocessTree` tears the tree down on one.
    expect(runSignal?.aborted).toBe(true);
  });

  it("does not duplicate final output when a chunk redacts to nothing", async () => {
    const owner = makeOwner("emptied");
    const { controllable, handle, info } = promote(owner, "node work/app.js");

    // Redacted away entirely outside production, which hands the sink an empty
    // chunk even though a non-empty one arrived. It has to be the last chunk:
    // any chunk after it would set the ends-with-newline flag correctly again.
    await controllable.emit("same\n");
    await controllable.emit("Debugger attached.\n");
    controllable.finish({ exitCode: 0, output: "same\n" });
    await handle.completion;

    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });
    // The streamed copy and the final output agree, so there is nothing to add.
    expect(read?.output).not.toContain("[final shell output]");
  });

  it("does not duplicate output that differs only in path separators", async () => {
    const owner = makeOwner("separators");
    const { controllable, handle, info } = promote(owner, "git status");

    // The live view keeps backslashes; the final shell output has them rewritten
    // to forward slashes. Same content, so there is nothing to append.
    await controllable.emit("modified: work\\src\\index.ts\n");
    controllable.finish({
      exitCode: 0,
      output: "modified: work/src/index.ts\n",
    });
    await handle.completion;

    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 1000,
    });
    expect(read?.output).not.toContain("[final shell output]");
  });

  it("isolates one session's processes from another in the same task", async () => {
    const chatId = makeOwner("shared").chatId;
    const sessionA = { sessionId: StoreId.newSessionId(), chatId };
    const sessionB = { sessionId: StoreId.newSessionId(), chatId };
    usedSessionIds.push(sessionA.sessionId, sessionB.sessionId);

    const a = promote(sessionA, "node work/a.js");
    const b = promote(sessionB, "node work/b.js");
    await a.controllable.emit("from a\n");
    await b.controllable.emit("from b\n");

    // A read in one session cannot see or drain the other's output.
    const crossRead = await readBackgroundProcess({
      id: b.info.id,
      sessionId: sessionA.sessionId,
      waitMs: 0,
    });
    expect(crossRead).toBeUndefined();

    // Ending session A's turn must leave session B running.
    await killSessionBackgroundProcesses(sessionA.sessionId);
    expect(a.controllable.aborted).toBe(true);
    expect(b.controllable.aborted).toBe(false);

    const ownRead = await readBackgroundProcess({
      id: b.info.id,
      sessionId: sessionB.sessionId,
      waitMs: 0,
    });
    expect(ownRead?.output).toBe("from b\n");
  });

  it("hands a running process to another session under the same id", async () => {
    const chat = makeOwner("handchat");
    const fork = makeOwner("handfork");
    const handed = promote(chat, "node work/export.js");
    const kept = promote(chat, "node work/server.js");
    await handed.controllable.emit("half done\n");

    handOverBackgroundProcesses({
      from: chat.sessionId,
      ids: [handed.info.id],
      to: fork.sessionId,
      toChatId: fork.chatId,
    });

    expect(listBackgroundProcesses(chat.sessionId).map(({ id }) => id)).toEqual(
      [kept.info.id],
    );
    expect(
      listChatBackgroundProcesses(fork.chatId).map(({ id }) => id),
    ).toEqual([handed.info.id]);
    const forkRead = await readBackgroundProcess({
      id: handed.info.id,
      sessionId: fork.sessionId,
      waitMs: 0,
    });
    expect(forkRead?.output).toBe("half done\n");
    expect(handed.controllable.aborted).toBe(false);
  });

  it("refuses promotion while session cleanup is in flight", async () => {
    const owner = makeOwner("closing");
    let settle: (() => void) | undefined;
    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/first.js",
      run: ({ signal }) =>
        new Promise<{ exitCode: number; output: string }>((resolve) => {
          signal.addEventListener("abort", () => {
            settle = () => {
              resolve({ exitCode: 0, output: "" });
            };
          });
        }),
    });
    const first = promoteBackgroundProcess({ handle, ...owner });
    if ("error" in first) {
      throw new Error(first.error);
    }

    const cleanup = killSessionBackgroundProcesses(owner.sessionId);
    await Promise.resolve();
    const second = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/second.js",
      run: controllableRun().run,
    });
    const promoted = promoteBackgroundProcess({
      handle: second,
      ...owner,
    });

    expect(promoted).toMatchObject({
      error:
        "This session is closing, so it cannot start a background process.",
    });
    settle?.();
    await cleanup;
    second.abort();
  });

  it("does not reuse an id after a session's processes are killed", async () => {
    const chatId = makeOwner("reuse").chatId;
    const first = { sessionId: StoreId.newSessionId(), chatId };
    const second = { sessionId: StoreId.newSessionId(), chatId };
    usedSessionIds.push(first.sessionId, second.sessionId);

    const before = promote(first, "node work/a.js");
    await killSessionBackgroundProcesses(first.sessionId);
    const after = promote(second, "node work/b.js");

    // A persisted tool result names the log file, so a later turn must not open
    // the same path and overwrite it.
    expect(after.info.id).not.toBe(before.info.id);
    expect(after.info.logFilePath).not.toBe(before.info.logFilePath);
  });

  it("does not reuse an id a previous run already wrote a log for", async () => {
    const owner = makeOwner("restart");
    // The counter lives in memory, so a task it has never seen is the state every
    // task is in right after the app restarts.
    const outputDir = absolutePathJoin(
      workDir(owner.chatId),
      CHAT_FOLDER_NAMES.toolOutput,
    );
    await fs.mkdir(outputDir, { recursive: true });
    const staleOutput = "output an earlier transcript points at\n";
    const firstLog = absolutePathJoin(outputDir, "bg_1.log");
    await fs.writeFile(firstLog, staleOutput, "utf8");
    await fs.writeFile(absolutePathJoin(outputDir, "bg_3.log"), "", "utf8");

    const { info } = promote(owner, "node work/server.js");

    // Past the highest id on disk, not just past the ones this run handed out.
    expect(info.id).toBe("bg_4");
    // The log is opened for writing, which truncates, so starting over at bg_1
    // would have emptied a file a persisted tool result still names.
    expect(await fs.readFile(firstLog, "utf8")).toBe(staleOutput);
  });

  it("bounds what a single read accumulates", async () => {
    const owner = makeOwner("bounded");
    const { controllable, info } = promote(owner, "node work/flood.js");

    // Three megabytes, far past the megabyte a read retains, emitted before the
    // read drains. Written as few large chunks rather than many small ones: the
    // bound under test is on bytes, and every chunk pays for redaction and an
    // eviction pass, which is what made this the slowest test in the file.
    const line = `${"y".repeat(4095)}\n`;
    for (let i = 0; i < 750; i++) {
      await controllable.emit(line);
    }

    const read = await readBackgroundProcess({
      id: info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });
    expect(read?.omittedBytes).toBeGreaterThan(0);
    expect(Buffer.byteLength(read?.output ?? "", "utf8")).toBeLessThan(
      4 * 1024 * 1024,
    );
  }, 20_000);

  it("stops an unobserved process when its age limit expires", async () => {
    vi.useFakeTimers();
    try {
      const owner = makeOwner("expires");
      const { controllable, info } = promote(
        owner,
        "node work/forgotten-server.js",
      );

      await vi.advanceTimersByTimeAsync(MAX_RUNNING_AGE_MS);
      await Promise.resolve();

      expect(controllable.aborted).toBe(true);
      // Not "killed": that is what `kill` and the user's Stop produce, and an
      // agent told its dev server was killed concludes somebody wanted it gone
      // rather than that a cap fired on a process nobody had asked about.
      expect(
        listBackgroundProcesses(owner.sessionId).find(
          (process) => process.id === info.id,
        )?.status,
      ).toBe("expired");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a sleep out of a process's age", async () => {
    vi.useFakeTimers();
    try {
      const owner = makeOwner("asleep");
      const { controllable } = promote(owner, "node work/long-build.js");
      await vi.advanceTimersByTimeAsync(MAX_RUNNING_AGE_MS / 2);

      // An hour asleep, as macOS has it: no tick runs, but timers count the
      // hour, so the age timer's deadline passes with it.
      noteTick(Date.now());
      await vi.advanceTimersByTimeAsync(ms("1 hour"));
      noteTick(Date.now());
      startAwakeClock();

      await vi.advanceTimersByTimeAsync(
        MAX_RUNNING_AGE_MS / 2 - ms("1 minute"),
      );
      expect(controllable.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(ms("2 minutes"));
      expect(controllable.aborted).toBe(true);
    } finally {
      resetAwakeClock();
      vi.useRealTimers();
    }
  });

  it("reports a process that ignores the stop request", async () => {
    const owner = makeOwner("stubborn");
    let settle: (() => void) | undefined;
    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/stubborn.js",
      // Never settles, even once aborted: stands in for a child that ignores
      // SIGTERM and outlives execa's escalation.
      run: () =>
        new Promise<{ exitCode: number; output: string }>((resolve) => {
          settle = () => {
            resolve({ exitCode: 0, output: "" });
          };
        }),
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });
    if ("error" in promoted) {
      throw new Error(promoted.error);
    }

    const killed = await pastTerminationGrace(() =>
      killBackgroundProcess({
        by: "agent",
        id: promoted.info.id,
        sessionId: owner.sessionId,
      }),
    );

    expect(killed?.info.status).toBe("termination-uncertain");
    expect(killed?.terminationConfirmed).toBe(false);
    const read = await readBackgroundProcess({
      id: promoted.info.id,
      sessionId: owner.sessionId,
      waitMs: 0,
    });
    expect(read?.output).toContain("may still be running");
    settle?.();
    await handle.completion;
    await Promise.resolve();
    expect(
      listBackgroundProcesses(owner.sessionId).find(
        (process) => process.id === promoted.info.id,
      )?.status,
    ).toBe("killed");
  });

  it("releases a session holding a record an earlier kill could not confirm", async () => {
    const owner = makeOwner("stranded");
    const handle = startBackgroundRun({
      callerSignal: new AbortController().signal,
      command: "node work/stubborn.js",
      run: () =>
        new Promise<{ exitCode: number; output: string }>(() => {
          // Never settles, even once aborted, so the kill cannot confirm it.
        }),
    });
    const promoted = promoteBackgroundProcess({ handle, ...owner });
    if ("error" in promoted) {
      throw new Error(promoted.error);
    }
    await pastTerminationGrace(() =>
      killBackgroundProcess({
        by: "agent",
        id: promoted.info.id,
        sessionId: owner.sessionId,
      }),
    );

    // Nothing is running now, so deleting the session has nothing left to stop
    // and must not keep failing on the record the earlier kill gave up on.
    await expect(
      killSessionBackgroundProcesses(owner.sessionId),
    ).resolves.toBeUndefined();
    expect(listBackgroundProcesses(owner.sessionId)).toEqual([]);
  });

  it("kills every running process for a session at once", async () => {
    const owner = makeOwner("kills");
    const first = promote(owner, "node work/a.js");
    const second = promote(owner, "node work/b.js");

    await killSessionBackgroundProcesses(owner.sessionId);

    expect(first.controllable.aborted).toBe(true);
    expect(second.controllable.aborted).toBe(true);
    expect(listBackgroundProcesses(owner.sessionId)).toEqual([]);
  });
});

describe("nextStatus", () => {
  const exit = (exitCode: number) => ({ exitCode, output: "" });
  const stopped = { errorMessage: "", terminationConfirmed: true };
  const crashed = { errorMessage: "spawn failed", terminationConfirmed: true };
  const timedOut = { errorMessage: "still up", terminationConfirmed: false };

  it.each([
    ["running", undefined, exit(0), "exited"],
    ["running", undefined, exit(1), "failed"],
    ["running", undefined, stopped, "killed"],
    ["running", undefined, crashed, "failed"],
    ["running", undefined, timedOut, "termination-uncertain"],
    // A stop that was asked for reads as one however the run ended.
    ["running", "requested", exit(0), "killed"],
    ["running", "expired", exit(1), "expired"],
    ["running", "requested", crashed, "killed"],
    ["running", "requested", timedOut, "termination-uncertain"],
    // The late answer to a stop that timed out.
    ["termination-uncertain", "requested", exit(143), "killed"],
    ["termination-uncertain", "expired", stopped, "expired"],
    ["termination-uncertain", undefined, exit(0), "failed"],
    ["termination-uncertain", "requested", timedOut, undefined],
    // Settled records take nothing further.
    ["exited", undefined, exit(1), undefined],
    ["killed", "requested", exit(0), undefined],
  ] as const)(
    "%s (stop: %s) on %j -> %s",
    (status, stopReason, outcome, expected) => {
      expect(
        nextStatus({ status, ...(stopReason ? { stopReason } : {}) }, outcome),
      ).toBe(expected);
    },
  );
});
