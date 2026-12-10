import { Worker } from "node:worker_threads";

/** A program to run to its end, as `runProgram` takes it. */
export interface ProgramRun {
  args: readonly string[];
  cwd?: string;
  /** The whole environment, inherited nothing. */
  env: Record<string, string | undefined>;
  file: string;
  /** Written to its stdin, which is closed after; otherwise stdin is ignored. */
  input?: string;
  /** Ends it this long after it starts, as having failed. */
  timeoutMs?: number;
}

/** What a run came to, in the fields of execa's result the app reads. */
export interface ProgramResult {
  /** stdout and stderr as they arrived, without the last newline. */
  all: string;
  /** Undefined when it never started or was ended by a signal. */
  exitCode: number | undefined;
  /** Why it failed, in a line: set only when it did. */
  shortMessage?: string;
  stdout: string;
}

/**
 * The worker's code, plain CommonJS so it runs as given with no build step
 * of its own. It starts each program asked of it and answers once the
 * program ends; starting a program is the one part that holds its thread.
 */
const WORKER_CODE = `
const { spawn } = require("node:child_process");
const { parentPort } = require("node:worker_threads");
const strip = (text) => text.replace(/\\r?\\n$/, "");
parentPort.on("message", ({ id, run }) => {
  let all = "";
  let stdout = "";
  let timedOut = false;
  let settled = false;
  const answer = (result) => {
    if (!settled) {
      settled = true;
      parentPort.postMessage({ id, result });
    }
  };
  let child;
  try {
    child = spawn(run.file, run.args, {
      cwd: run.cwd,
      env: run.env,
      stdio: [run.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (error) {
    answer({ all: "", exitCode: undefined, shortMessage: String(error && error.message || error), stdout: "" });
    return;
  }
  const timer = run.timeoutMs === undefined ? undefined : setTimeout(() => {
    timedOut = true;
    child.kill();
  }, run.timeoutMs);
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; all += chunk; });
  child.stderr.on("data", (chunk) => { all += chunk; });
  if (run.input !== undefined) {
    child.stdin.on("error", () => {});
    child.stdin.end(run.input);
  }
  child.on("error", (error) => {
    clearTimeout(timer);
    answer({ all: strip(all), exitCode: undefined, shortMessage: String(error.message), stdout: strip(stdout) });
  });
  child.on("close", (code, signal) => {
    clearTimeout(timer);
    const command = [run.file, ...run.args].join(" ");
    answer({
      all: strip(all),
      exitCode: code === null ? undefined : code,
      shortMessage: timedOut
        ? "Command timed out after " + run.timeoutMs + " milliseconds: " + command
        : code === 0
          ? undefined
          : signal
            ? "Command was killed with " + signal + ": " + command
            : "Command failed with exit code " + code + ": " + command,
      stdout: strip(stdout),
    });
  });
});
`;

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, (result: ProgramResult) => void>();

/** The runner's thread, started on first use and again after it ends. */
function runnerThread(): Worker {
  if (worker) {
    return worker;
  }
  const started = new Worker(WORKER_CODE, { eval: true });
  // Idle, it keeps the process alive no more than nothing would; a run
  // holds it, as a program started from here would.
  started.unref();
  started.on(
    "message",
    ({ id, result }: { id: number; result: ProgramResult }) => {
      const settle = waiting.get(id);
      waiting.delete(id);
      if (waiting.size === 0) {
        started.unref();
      }
      settle?.(result);
    },
  );
  const endAll = (why: string) => {
    if (worker === started) {
      worker = undefined;
    }
    for (const [id, settle] of waiting) {
      waiting.delete(id);
      settle({ all: "", exitCode: undefined, shortMessage: why, stdout: "" });
    }
  };
  started.on("error", (error: Error) => {
    endAll(`The program runner stopped: ${error.message}`);
  });
  started.on("exit", () => {
    endAll("The program runner stopped");
  });
  worker = started;
  return started;
}

/**
 * Runs a program to its end from a thread of its own and says what it came
 * to, never rejecting. Starting a program holds the thread that starts it:
 * on Windows the first start of a newly installed binary waits on its scan
 * for over a second, which on the main thread is a frozen window. So work
 * the app starts itself (installing Python, checking the sandbox) starts
 * its programs here.
 */
export function runProgram(run: ProgramRun): Promise<ProgramResult> {
  const thread = runnerThread();
  const id = nextId++;
  return new Promise((settle) => {
    waiting.set(id, settle);
    thread.ref();
    thread.postMessage({
      id,
      run: {
        ...run,
        args: [...run.args],
        env: Object.fromEntries(
          Object.entries(run.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
      },
    });
  });
}
