import type { ExecResult } from "just-bash";
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";

import {
  systemNoteBody,
  withoutSystemNotes,
} from "../../model-text/notes/system-note";

/**
 * What answered one command name in a bash call, recorded where the code
 * decides it, so a session log says which implementation ran and under what
 * sandbox without reading it back out of the output. Identical runs are one
 * row with a count. Lookups (`type`, `command -v`) and what the interpreter
 * answers itself (`cd`, `echo`, `export`) are not runs.
 */
export const CommandRunSchema = z.object({
  /** As the shell dispatched it, after aliases. */
  name: z.string(),
  /**
   * `bundled`: a program the app ships (uutils, rg, git, python, uv, node,
   * pnpm, ffmpeg, agent-browser). `system`: the computer's own program a text
   * route runs (`diff`, `file`, `tar`, `ps`). `path`: a program found on the
   * computer's PATH. `builtin`: just-bash's TypeScript command. `instrument`:
   * the app's own command that is not a process (`instrument`, `du`, `which`,
   * `jobs`).
   */
  source: z.enum(["builtin", "bundled", "instrument", "path", "system"]),
  /** The program's path on this computer, when a process ran. */
  program: z.string().optional(),
  /**
   * What held that process: Seatbelt, bubblewrap or MXC; `none` where no
   * sandbox could (Windows without MXC, or the person let programs run
   * without one); `skipped` where the call was chosen to run outside it (a
   * uutils call the reviewed rules allow, a process listing, an app the
   * person allowed).
   */
  sandbox: z.enum(["bwrap", "mxc", "none", "seatbelt", "skipped"]).optional(),
  /** Why a builtin answered a name the app routes to a program. */
  reason: z
    .enum(["builtin-args", "no-bundled-program", "no-system-program"])
    .optional(),
  count: z.number(),
  /**
   * How many of the row's runs ended in failure. Absent where none did, in a
   * record from before a run's end was recorded, and for just-bash's own
   * commands, whose ends the shell does not tell.
   */
  failed: z.number().optional(),
  /** The status the row's last failed run ended with. */
  exitCode: z.number().optional(),
  /**
   * The start and end of what the row's last failed run wrote to stderr
   * ({@link keptStderr}), read before the shell applies a redirect such as
   * `2>/dev/null`, without the app's system notes. Never its stdout.
   */
  stderr: z.string().optional(),
  /**
   * What the row's last failed run, one of the app's own commands, said went
   * wrong, where its stderr goes on past that to its usage or what to do next.
   */
  error: z.string().optional(),
  /**
   * Each refusal the app's rules gave the row's runs for a path the command
   * named, as the command wrote it to stderr. Kept whatever a redirect or a
   * pipe then did with that stderr.
   */
  refused: z.array(z.string()).optional(),
});

export type CommandRun = z.output<typeof CommandRunSchema>;

type RunKey = Pick<
  CommandRun,
  "name" | "program" | "reason" | "sandbox" | "source"
>;

/** Distinct rows one call keeps; a pathological script's further ones are dropped. */
export const MAX_COMMAND_RUN_ROWS = 64;

/** Distinct used paths one call keeps; a loop over thousands adds no more. */
const MAX_USED_PATHS = 64;

/** The status of a producer its reader stopped early (`pipe-stage.ts`), which is not a failure. */
const CUT_OFF_STATUS = 141;

/** The most refusals one row keeps. */
const MAX_REFUSALS = 8;

/** The most of the start of a failed run's stderr a record keeps, where one that goes on to its usage says the error. */
const KEPT_STDERR_START = 200;

/** The most of its end, where one that printed its progress says it. */
const KEPT_STDERR_END = 300;

/**
 * What a record keeps of what a failed run wrote to stderr: all of it, or its
 * start and its end around a `…`, each in whole lines unless one line is all
 * that fits.
 */
export function keptStderr(stderr: string): string {
  const text = stderr.replace(/^\s*\n/, "").trimEnd();
  if (text.length <= KEPT_STDERR_START + KEPT_STDERR_END) {
    return text;
  }
  const start = text.slice(0, KEPT_STDERR_START).replace(/\n[^\n]*$/, "");
  const end = text.slice(-KEPT_STDERR_END).replace(/^[^\n]*\n/, "");
  return `${start}\n…\n${end}`;
}

function keyOf(run: RunKey): string {
  return [run.name, run.source, run.program, run.sandbox, run.reason].join(
    "\0",
  );
}

/**
 * One bash call's runs: those recorded on this thread, and the bash worker's
 * as it last reported them.
 */
export class CommandRuns {
  private readonly local = new Map<string, CommandRun>();
  private remote: CommandRun[] = [];
  private readonly localPaths = new Set<string>();
  private remotePaths: readonly string[] = [];

  /** Told when a row is first recorded or a run of one fails or is refused, which a count never is. */
  constructor(private readonly onNews?: () => void) {}

  record(run: RunKey): void {
    const key = keyOf(run);
    const row = this.local.get(key);
    if (row) {
      row.count += 1;
      return;
    }
    if (this.local.size >= MAX_COMMAND_RUN_ROWS) {
      return;
    }
    this.local.set(key, { ...run, count: 1 });
    this.onNews?.();
  }

  /** One run of a recorded row ended in failure. */
  recordFailure(
    run: RunKey,
    exitCode: number,
    stderr?: string,
    error?: string,
  ): void {
    const row = this.local.get(keyOf(run));
    if (!row) {
      return;
    }
    row.failed = (row.failed ?? 0) + 1;
    row.exitCode = exitCode;
    if (stderr) {
      row.stderr = stderr;
    } else {
      delete row.stderr;
    }
    if (error) {
      row.error = error;
    } else {
      delete row.error;
    }
    this.onNews?.();
  }

  /** The app's rules refused a recorded row's run what `refusals` say. */
  recordRefusals(run: RunKey, refusals: readonly string[]): void {
    const row = this.local.get(keyOf(run));
    if (!row) {
      return;
    }
    row.refused = withRefusals(row.refused, refusals);
    this.onNews?.();
  }

  /** The call used `hostPath`, a path on this computer (`recordUsedPath`). */
  recordPath(hostPath: string): void {
    if (this.localPaths.size < MAX_USED_PATHS) {
      this.localPaths.add(hostPath);
    }
  }

  /** The paths the call used, folders and files. */
  usedPaths(): string[] {
    return [...new Set([...this.remotePaths, ...this.localPaths])];
  }

  /** The bash worker's rows and used paths for this call, replacing what it reported before. */
  setRemote(rows: CommandRun[], usedPaths: readonly string[]): void {
    this.remote = rows;
    this.remotePaths = usedPaths;
  }

  rows(): CommandRun[] {
    const merged = new Map<string, CommandRun>();
    for (const row of [...this.remote, ...this.local.values()]) {
      const key = keyOf(row);
      const seen = merged.get(key);
      if (seen) {
        seen.count += row.count;
        if (row.failed) {
          seen.failed = (seen.failed ?? 0) + row.failed;
          seen.exitCode = row.exitCode;
          seen.stderr = row.stderr;
          seen.error = row.error;
        }
        if (row.refused) {
          seen.refused = withRefusals(seen.refused, row.refused);
        }
      } else if (merged.size < MAX_COMMAND_RUN_ROWS) {
        merged.set(key, { ...row });
      }
    }
    return [...merged.values()];
  }
}

function withRefusals(
  kept: readonly string[] | undefined,
  refusals: readonly string[],
): string[] {
  return [...new Set([...(kept ?? []), ...refusals])].slice(0, MAX_REFUSALS);
}

const runsStorage = new AsyncLocalStorage<CommandRuns>();

/** Runs a bash call with `runs` collecting what answered each command. */
export function withCommandRuns<T>(runs: CommandRuns, run: () => T): T {
  return runsStorage.run(runs, run);
}

/** The runs the calling bash call collects into, if any. */
export function currentCommandRuns(): CommandRuns | undefined {
  return runsStorage.getStore();
}

export function recordCommandRun(run: RunKey): void {
  runsStorage.getStore()?.record(run);
}

/**
 * The calling bash call used `hostPath`, a path on this computer: a program
 * started in that folder, or a command was handed that path to open.
 */
export function recordUsedPath(hostPath: string): void {
  runsStorage.getStore()?.recordPath(hostPath);
}

/** One of the app's commands, running. */
interface Dispatch {
  name: string;
  /** What it said went wrong, filed on its row if it fails. */
  error?: string;
  /** The row its end belongs to: the last it recorded. */
  run?: RunKey;
  /** What the app's rules refused it, filed on its row when it ends. */
  refused?: string[];
  source: CommandRun["source"];
}

const dispatchStorage = new AsyncLocalStorage<Dispatch>();

/**
 * Runs one of the app's commands so what it records is filed under its name:
 * each process it starts is a row with the program and sandbox, and one that
 * started none is a row of its own when it returns. A failure lands on the
 * row when the command ends, which for a stage handing its stdout to the next
 * is when the shell settles the handoff.
 */
export async function runDispatched(
  name: string,
  source: CommandRun["source"],
  run: () => Promise<ExecResult>,
): Promise<ExecResult> {
  const dispatch: Dispatch = { name, source };
  const runs = currentCommandRuns();
  const row = () => {
    if (!dispatch.run) {
      dispatch.run = { name, source };
      recordCommandRun(dispatch.run);
    }
    return dispatch.run;
  };
  const fileRefusals = () => {
    if (dispatch.refused) {
      runs?.recordRefusals(row(), dispatch.refused);
    }
  };
  const fileFailure = (exitCode: number, stderr: string) => {
    runs?.recordFailure(
      row(),
      exitCode,
      // One that says nothing but a note says why in it.
      keptStderr(withoutSystemNotes(stderr).trim() || systemNoteBody(stderr)),
      dispatch.error && keptStderr(dispatch.error),
    );
  };
  const ended = (result: ExecResult) => {
    fileRefusals();
    if (result.exitCode !== 0 && result.exitCode !== CUT_OFF_STATUS) {
      fileFailure(result.exitCode, result.stderr);
    }
    return result;
  };
  let result: ExecResult;
  try {
    result = await dispatchStorage.run(dispatch, run);
  } catch (error) {
    fileRefusals();
    // The shell turns what a command throws into a status of 1.
    fileFailure(1, error instanceof Error ? error.message : String(error));
    throw error;
  }
  row();
  const { pipeHandoff } = result;
  return pipeHandoff
    ? {
        ...result,
        pipeHandoff: {
          ...pipeHandoff,
          settle: async (options) => ended(await pipeHandoff.settle(options)),
        },
      }
    : ended(result);
}

/**
 * The app's rules refused the running command a path it named, each refusal
 * as the command writes it to stderr.
 */
export function recordRefusals(refusals: readonly string[]): void {
  const dispatch = dispatchStorage.getStore();
  if (!dispatch || refusals.length === 0) {
    return;
  }
  dispatch.refused = [...(dispatch.refused ?? []), ...refusals];
}

/**
 * What the running command, one of the app's own, says went wrong, where its
 * stderr goes on past that: a usage, a hint, a guide.
 */
export function recordError(error: string): void {
  const dispatch = dispatchStorage.getStore();
  if (dispatch) {
    dispatch.error = error;
  }
}

/** A process started for the running command, held as `sandbox` says. */
export function recordProgramStart(
  program: string,
  sandbox: NonNullable<CommandRun["sandbox"]>,
): void {
  const dispatch = dispatchStorage.getStore();
  if (!dispatch) {
    return;
  }
  dispatch.run = {
    name: dispatch.name,
    program,
    sandbox,
    source: dispatch.source,
  };
  recordCommandRun(dispatch.run);
}

/** The running command handed its call to the builtin it shadows. */
export function recordBuiltinAnswered(reason?: CommandRun["reason"]): void {
  const dispatch = dispatchStorage.getStore();
  if (!dispatch) {
    return;
  }
  dispatch.run = { name: dispatch.name, reason, source: "builtin" };
  recordCommandRun(dispatch.run);
}
