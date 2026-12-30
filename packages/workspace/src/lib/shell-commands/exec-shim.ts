import { execa, type Options } from "execa";
import { bytesOutput, type ExecResult, unsafeBytesFromLatin1 } from "just-bash";
import { isUtf8 } from "node:buffer";
import { statSync } from "node:fs";
import { constants } from "node:os";
import path from "node:path";

import { commandLineToolsNote } from "../command-line-tools-env";
import { maskFor } from "../filter-shell-output";
import {
  inheritedEnv,
  withSystemCertificates,
  withSystemProxy,
} from "../native-env";
import { programEnv } from "../program-search-path";
import { SCRIPT_CHANNEL_FD, type ScriptChannel } from "../capabilities/channel";

import {
  holdPlacesFor,
  launchNative,
  type NativeReach,
  NativeSandboxUnavailableError,
  packageScopeNote,
  type WrappedCommand,
  wrapNativeCommand,
} from "../native-sandbox";

import { watchSubprocessTree } from "../subprocess-tree";
import { WINDOW_COMMAND } from "../../model-text/commands/window-command";
import { recordUsedPath } from "./command-runs";
import {
  collectAndForward,
  currentShellOutputSink,
  decodeForDisplay,
} from "./output-sink";

/** A finished subprocess's two output streams, kept apart. */
export interface ShimStreams {
  stderr: string;
  stdout: string;
}

/**
 * Options a shim may set. The output-shaping ones are fixed by `execShim`, so
 * they are excluded rather than merely overridden: leaving them settable would
 * let a caller ask for line arrays or a different decoding, and this returns
 * stdout as its exact bytes and as UTF-8 text by construction.
 *
 * `detached` is fixed for a different reason: `watchSubprocessTree` signals the
 * process group named by the child's own pid, which is a group only because the
 * child leads one. A shim that turned detaching off would leave that signal with
 * no group to find, and a kill would report success having stopped nothing.
 */
type ShimOptions = Omit<
  Options,
  | "all"
  | "buffer"
  | "detached"
  | "encoding"
  | "lines"
  | "reject"
  | "stripFinalNewline"
>;

/**
 * What a native launch starts with, given the program's environment and
 * its script channel: the launch itself, the environment to spawn it with
 * (the system proxy's added, `withSystemProxy`), and the token's line for
 * descriptor 3 where the token travels on one.
 * Under MXC the program's environment, the token's included, goes in a
 * request file deleted once the program connects, and the launcher's own
 * environment leaves the channel out.
 *
 * With `stderrToStdout`, outside Windows, the launch runs under `/bin/sh`,
 * which points the program's fd 2 at its fd 1 and execs it, so the two share
 * one pipe and the bytes arrive in the order the program wrote them, as
 * under bash's `2>&1`. `stderrJoined` says that happened; Node has no other
 * way to hand a child one pipe for both, and Windows has no `/bin/sh`.
 */
export function launchWithChannel(
  spawned: WrappedCommand,
  env: Record<string, string | undefined>,
  channel: ScriptChannel | undefined,
  context: {
    cwd?: string;
    stderrToStdout?: boolean;
    windowsVerbatimArguments?: boolean;
  },
): {
  launch: { args: string[]; file: string };
  spawnEnv: Record<string, string | undefined>;
  stderrJoined: boolean;
  tokenLine?: Buffer;
} {
  const { stderrToStdout, ...launchContext } = context;
  if (context.cwd !== undefined) {
    recordUsedPath(context.cwd);
  }
  const handOver = channel?.handOver;
  const launchEnv = {
    ...withSystemCertificates(withSystemProxy(env)),
    ...handOver?.env,
  };
  const launch = launchNative(spawned, {
    ...launchContext,
    env: launchEnv,
    ...(handOver && spawned.kind === "mxc" ? { privateRequest: true } : {}),
  });
  if (launch.request !== undefined) {
    channel?.removeOnceConnected(launch.request);
  }
  const stderrJoined = stderrToStdout === true && process.platform !== "win32";
  return {
    launch: stderrJoined
      ? {
          args: ["-c", 'exec "$@" 2>&1', "sh", launch.file, ...launch.args],
          file: "/bin/sh",
        }
      : launch,
    spawnEnv: spawned.kind === "mxc" ? env : launch.env,
    stderrJoined,
    ...(handOver?.tokenLine && { tokenLine: handOver.tokenLine }),
  };
}

/**
 * Keep only the last state of each carriage-return progress line, which is what
 * a terminal would have shown.
 *
 * A tool that redraws a counter in place writes one enormous line: `git clone`
 * does it with "Updating files: 1%...2%", ffmpeg with a `frame=... speed=...`
 * line per second. A long run arrives as tens of kilobytes on a single line, so
 * line-based truncation cannot trim it and it buries whatever the command
 * actually reported.
 */
export function collapseProgress(output: string) {
  // Most output has no carriage return, and is left without a second look.
  if (!output.includes("\r")) {
    return output;
  }
  // Tried only where a line starts: from each character of a line it would
  // read the rest of the line again, a second for one of 40 KB. The
  // lookahead spares \r\n, so Windows line endings are left intact.
  return output.replaceAll(/^[^\n]*\r(?!\n)/gm, "");
}

/**
 * Run a real binary on behalf of a sandbox command, with the settings every
 * shim needs to behave like a shell command rather than a library call:
 *
 * - stdout and stderr are kept apart, because that is what makes a redirection
 *   mean what it says. Merging them costs the agent the interleaving of a
 *   process that writes to both, but handing the merged text back as stdout
 *   costs far more: `cmd > file` writes the diagnostics into the file and
 *   leaves the agent an empty result to explain a non-zero exit, and
 *   `2>/dev/null` silences nothing because nothing is on stderr to silence.
 *   Real bash separates them under redirection too. Where the shell joined
 *   them (`2>&1`, `|&`), `stderrToStdout` gives the program one pipe for
 *   both, so the interleaving is kept exactly when it was asked for.
 * - `stripFinalNewline` is off. execa drops a subprocess's trailing newline by
 *   default; because the interpreter concatenates each command's output, losing
 *   it runs one command's last line into the next command's first.
 * - `reject` is off so a non-zero exit arrives as an exit code, the way a shell
 *   reports it, rather than as a thrown error.
 *
 * When a background run has installed an output sink, a second reader of the
 * merged stream forwards lines to it as the process writes them. execa tees
 * that stream rather than handing it over, so buffering stays on and the split
 * streams above remain authoritative: the sink shows the interleaving a
 * terminal would have, and a redirection still means what it says.
 */
export async function execShim(
  file: string,
  args: string[],
  options: ShimOptions & {
    /** Where the program calls `instrument`, closed once it exits. */
    scriptChannel?: ScriptChannel;
    /**
     * Run outside the native sandbox: only for a command the person allowed
     * to act on its own, such as a script to an app they allowed.
     */
    unsandboxed?: true;
    /**
     * The environment is `env` alone, with nothing of the app's own: for a
     * program run outside the sandbox on an environment built for it.
     */
    ownEnvOnly?: true;
    /**
     * The shell put the command's fd 2 on its fd 1 (`2>&1`, `|&`): what the
     * program writes to either comes back as `stdout`, in write order.
     */
    stderrToStdout?: boolean;
  },
) {
  const sink = currentShellOutputSink();
  const {
    cancelSignal,
    scriptChannel,
    ownEnvOnly,
    stderrToStdout,
    unsandboxed,
    ...subprocessOptions
  } = options;
  let spawned: ReturnType<typeof wrapNativeCommand>;
  try {
    spawned = wrapNativeCommand(
      file,
      args,
      unsandboxed ? null : undefined,
      scriptChannel?.handOver.tokenLine ? SCRIPT_CHANNEL_FD : undefined,
    );
  } catch (error) {
    if (!(error instanceof NativeSandboxUnavailableError)) {
      throw error;
    }
    scriptChannel?.close();
    // 126, the shell's "found but could not run".
    return {
      exitCode: 126,
      file,
      isMaxBuffer: false,
      shortMessage: undefined,
      stderr: `${error.message}\n`,
      stdout: "",
      stdoutBytes: Buffer.alloc(0),
    };
  }
  // Only what a program needs of the app's own environment, so a key or
  // token set for the app never reaches a script the agent runs.
  const { input, stdin, ...spawnOptions } = subprocessOptions;
  const { launch, spawnEnv, stderrJoined, tokenLine } = launchWithChannel(
    spawned,
    {
      ...(ownEnvOnly ? {} : inheritedEnv(programEnv(), spawned)),
      ...subprocessOptions.env,
    },
    scriptChannel,
    {
      cwd:
        typeof subprocessOptions.cwd === "string"
          ? subprocessOptions.cwd
          : undefined,
      stderrToStdout,
      windowsVerbatimArguments: subprocessOptions.windowsVerbatimArguments,
    },
  );
  const subprocess = execa(launch.file, launch.args, {
    ...spawnOptions,
    // Descriptor 3 is the token's line, which execa writes and closes.
    ...(tokenLine
      ? {
          stdio: [
            input === undefined
              ? (stdin ?? "pipe")
              : typeof input === "string"
                ? Buffer.from(input)
                : input,
            "pipe",
            "pipe",
            tokenLine,
          ],
        }
      : {
          ...(input === undefined ? {} : { input }),
          ...(stdin === undefined ? {} : { stdin }),
        }),
    env: spawnEnv,
    // Under MXC the program's command line is in the launcher's request,
    // and the launcher's own arguments take Node's quoting.
    ...(spawned.kind === "mxc" ? { windowsVerbatimArguments: false } : {}),
    extendEnv: false,
    all: true,
    cancelSignal: sink ? undefined : cancelSignal,
    detached: sink !== undefined && process.platform !== "win32",
    // Bytes, so stdout reaches the shell as the program wrote it; decoding
    // it is up to whoever reads it as text.
    encoding: "buffer",
    reject: false,
    stripFinalNewline: false,
  });
  holdPlacesFor(spawned, subprocess);
  if (cancelSignal) {
    scriptChannel?.attach(cancelSignal);
  }
  const finishTreeTermination = sink
    ? watchSubprocessTree({ pid: subprocess.pid, signal: cancelSignal })
    : undefined;
  const mask = maskFor(file);
  const streamed = sink
    ? collectAndForward(subprocess.readable({ from: "all" }), (text) =>
        sink(mask(text)),
      )
    : undefined;
  const result = await subprocess;
  scriptChannel?.close();
  await streamed;
  await finishTreeTermination?.();
  // Where the program could not be given one pipe for both (Windows), the
  // two are merged in the order their chunks arrived.
  const mergedByArrival = stderrToStdout === true && !stderrJoined;
  const stderr = mergedByArrival
    ? ""
    : decodeForDisplay(asBuffer(result.stderr));
  // Stopped at `maxBuffer`, execa's 100 MB unless the shim set one. A prefix
  // reads as the whole output, and a redirect would write it as the whole file.
  if (result.isMaxBuffer) {
    return {
      exitCode: result.exitCode || 1,
      file,
      isMaxBuffer: true,
      shortMessage: result.shortMessage,
      stderr: tooMuchOutput(file),
      stdout: "",
      stdoutBytes: Buffer.alloc(0),
    };
  }
  const stdoutBytes = asBuffer(mergedByArrival ? result.all : result.stdout);
  const stdout = stdoutBytes.toString("utf8");
  // The signal of a stopped call is the app's own, which says nothing about
  // the program, so that program is left without a status.
  const signal = cancelSignal?.aborted ? undefined : result.signal;
  const noted = withShimNotes({
    exitCode: shellStatus(result.exitCode, signal),
    file,
    reach: spawned.reach,
    stderr,
    stdout,
  });
  return {
    exitCode: noted.exitCode,
    // The binary that was launched, kept so a diagnostic can name the command
    // the way the agent spells it rather than by its path on this machine.
    file,
    isMaxBuffer: false,
    // Set when the subprocess failed without producing output of its own, which
    // is the only diagnostic a shim can report in that case.
    shortMessage: result.shortMessage,
    signal,
    stderr: noted.stderr,
    stdout,
    stdoutBytes,
  };
}

/** The status a shell reports: the exit code, or 128 plus the signal. */
export function shellStatus(
  code: number | undefined,
  signal: NodeJS.Signals | undefined,
) {
  if (code !== undefined) {
    return code;
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- Windows numbers only a few signals
  return signal ? 128 + (constants.signals[signal] ?? 0) : undefined;
}

/**
 * Whether a signal ended a program, or its call was stopped. On Linux
 * bubblewrap exits with 128 plus the signal and reports none itself, so a
 * status in that range counts there. Elsewhere it is a number the program
 * chose, as a gawk script's `exit 130` is.
 */
export function wasKilled(ran: {
  exitCode: number | undefined;
  signal?: NodeJS.Signals;
}) {
  return (
    ran.exitCode === undefined ||
    ran.signal !== undefined ||
    (process.platform === "linux" && ran.exitCode > 128 && ran.exitCode < 160)
  );
}

/**
 * What a command says when it was stopped for printing more than the shell
 * keeps. Its output is dropped, and `>` is no way around that, since the shell
 * collects what a program prints before writing it.
 */
export function tooMuchOutput(file: string) {
  return `${path.basename(file)}: stopped after printing more than the shell can collect, so its output was dropped. \`> file\` has the same limit. Have the program write the file itself (an output option, or from inside the script), or pipe it into a program that reads as it goes (\`| head\`, \`| gzip > out.gz\`, \`| python script.py\`).\n`;
}

/**
 * One of execa's buffered outputs as a Buffer over the same memory. With
 * `encoding: "buffer"` and `lines` unsettable, a Uint8Array is the only shape
 * it can take; narrowing rather than asserting keeps that checked.
 */
function asBuffer(output: unknown): Buffer {
  return output instanceof Uint8Array
    ? Buffer.from(output.buffer, output.byteOffset, output.byteLength)
    : Buffer.alloc(0);
}

/**
 * A native program's stdout for the shell when it is not UTF-8 text: its
 * exact bytes, marked as bytes, so a redirect writes them and the next
 * command reads them unchanged. Only the shell's final output decodes them,
 * for display. Text gives nothing here and keeps the string the command
 * rendered from it (progress collapsed, credentials masked where it is
 * shown), which the shell encodes as UTF-8; the rendering's line handling
 * would corrupt bytes. A program that writes `data` (an archive) gets its
 * bytes passed on even where they happen to decode as UTF-8, as an
 * uncompressed tar of text files does.
 */
export function binaryStdout(
  result: { stdoutBytes: Buffer },
  { data = false }: { data?: boolean } = {},
) {
  const bytes = result.stdoutBytes;
  return bytes.length === 0 || (!data && isUtf8(bytes))
    ? {}
    : {
        ...bytesOutput(unsafeBytesFromLatin1(bytes.toString("latin1"))),
        shownAs: undefined,
      };
}

/**
 * A finished program's exit code and stderr with what the app adds to them:
 * the notes for a package.json, a setuid program, a signal, a program that
 * sandboxes itself or an `open` the sandbox refused, for an app the sandbox
 * hides from it, and the note for a developer tool stub on a Mac
 * without the tools.
 */
export function withShimNotes({
  exitCode,
  file,
  reach,
  stderr,
  stdout,
}: {
  exitCode: number | undefined;
  file: string;
  reach: NativeReach | undefined;
  stderr: string;
  stdout: string;
}): { exitCode: number | undefined; stderr: string } {
  // Node stopped by a package.json the sandbox refused it is told how to get
  // past that, rather than asked about a folder that holds no work.
  const packageScope =
    exitCode === 0 ? undefined : packageScopeNote(`${stderr}\n${stdout}`);
  // A program that runs as another user is refused whole, and the path the
  // refusal names is the program's, which no card or administrator opens.
  const setuid =
    reach && exitCode !== 0 ? setuidRefusalNote(file, stderr) : undefined;
  const signals =
    exitCode === 0
      ? undefined
      : signalRefusalNote(file, `${stderr}\n${stdout}`);
  const selfSandbox =
    exitCode === 0
      ? undefined
      : (selfSandboxNote(file, `${stderr}\n${stdout}`) ??
        openRefusalNote(file, `${stderr}\n${stdout}`));
  const hidden =
    reach && exitCode !== 0
      ? hiddenProcessNote(file, `${stderr}\n${stdout}`)
      : undefined;
  // A program that reached a developer tool stub on a Mac without the tools
  // fails with the stub's own error, which does not say what to do.
  // `xcode-select --install` reports a request the sandbox refused and still
  // exits 0, so its own output is read whatever the exit code, and it fails.
  const installRefused =
    path.basename(file) === "xcode-select" &&
    `${stderr}\n${stdout}`.includes("no install could be requested");
  const missingTools =
    exitCode !== 0 || installRefused
      ? commandLineToolsNote(`${stderr}\n${stdout}`)
      : undefined;
  const notes = [
    ...(packageScope ? [`${packageScope}\n`] : []),
    ...(setuid ? [`${setuid}\n`] : []),
    ...(signals ? [`${signals}\n`] : []),
    ...(selfSandbox ? [`${selfSandbox}\n`] : []),
    ...(hidden ? [`${hidden}\n`] : []),
    ...(missingTools ? [missingTools] : []),
  ].join("");
  return {
    exitCode: installRefused && exitCode === 0 ? 1 : exitCode,
    stderr: notes
      ? `${stderr}${stderr.endsWith("\n") || stderr === "" ? "" : "\n"}${notes}`
      : stderr,
  };
}

/** Programs that signal processes by pid or name. */
const SIGNALING_PROGRAMS: ReadonlySet<string> = new Set([
  "kill",
  "killall",
  "pkill",
]);

/**
 * What the agent reads when `kill`, `pkill` or `killall` ran as a program and
 * the sandbox kept it from a process: each command runs in a sandbox of its
 * own, which reaches only what that command started. On macOS the signal is
 * refused; on Linux the process is not there to be found.
 */
export function signalRefusalNote(
  file: string,
  output: string,
): string | undefined {
  const name = path.basename(file);
  if (!SIGNALING_PROGRAMS.has(name)) {
    return undefined;
  }
  const refused =
    output.includes("Operation not permitted") ||
    (process.platform === "linux" &&
      /No such process|no process found/.test(output));
  return refused
    ? `${name} reaches only processes started in this same command. Stop one you started earlier with the shell's \`kill <pid>\` or \`kill bg_1\`; any other process belongs to the person.`
    : undefined;
}

/**
 * What a program prints when it sandboxes itself and is refused inside the
 * shell's sandbox. On macOS Seatbelt does not nest: Quick Look's `qlmanage`
 * and every program that calls `sandbox_init` fail, and `log` checks first
 * and declines. On Linux bubblewrap's user namespace leaves no room for
 * another: a nested `bwrap` (Flatpak, Chromium's sandbox) blames the kernel,
 * and `snap-confine` refuses every snap.
 */
const SELF_SANDBOX_REFUSALS: Partial<Record<NodeJS.Platform, RegExp>> = {
  darwin:
    /sandbox initialization failed: Operation not permitted|Cannot run while sandboxed/,
  linux:
    /No permissions to create a new namespace|snap-confine has elevated permissions and is not confined/,
};

/**
 * The note for a program that could not start because it puts itself in a
 * sandbox of its own, which no rule or card can open, so the agent moves to
 * another program rather than retrying or asking for a folder.
 */
export function selfSandboxNote(
  file: string,
  output: string,
): string | undefined {
  if (!SELF_SANDBOX_REFUSALS[process.platform]?.test(output)) {
    return undefined;
  }
  // The shell runs `log` by name outside the sandbox (unsandboxed-log.ts).
  if (process.platform === "darwin" && output.includes("log: Cannot run")) {
    return "Run `log` as a shell command of its own (`log show --last 1h`), where it reads the system log; a program, a script or `/usr/bin/log` can't start it.";
  }
  return `\`${path.basename(file)}\` (or a program it started) can't run here: it won't run inside another sandbox, and every command here runs in one, so trying again or asking the person won't help. Use another program for the same work.`;
}

/**
 * The note for an opener the sandbox keeps from starting apps: macOS `open`,
 * which then reports only a Launch Services error code, and Linux
 * `xdg-open`, which finds no desktop session and reports each text browser
 * it fell back to as not found.
 */
export function openRefusalNote(
  file: string,
  output: string,
): string | undefined {
  const name = path.basename(file);
  const refused =
    (process.platform === "darwin" &&
      name === "open" &&
      output.includes("_LSOpen")) ||
    (process.platform === "linux" && name === "xdg-open");
  return refused
    ? `\`${name}\` can't start apps from here. To show the person a file, folder or page, use \`${WINDOW_COMMAND.name} show <path or url>\`. To hand something to another app, link its address in your reply (\`feed://...\`, \`obsidian://...\`): the person's click opens it there.`
    : undefined;
}

/**
 * The note for a program that says its app is not running where the sandbox
 * hides other processes from it: bubblewrap's process namespace on Linux and
 * MXC's container on Windows. A command line tool that checks its app's pid
 * before connecting to it finds none there. Seatbelt answers that check.
 */
export function hiddenProcessNote(
  file: string,
  output: string,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (
    (platform !== "linux" && platform !== "win32") ||
    !/\bnot[- ]running\b|\bisn['’]t running\b|\bno server running\b/i.test(
      output,
    )
  ) {
    return undefined;
  }
  const lister = platform === "win32" ? "tasklist" : "ps aux";
  return `\`${path.parse(file).name}\` may be wrong about what is running: a program here sees only the processes its own command started. Check with \`${lister}\` before starting anything or telling the person it is not running.`;
}

/**
 * How to run a process lister that a program or script tried to start: the
 * shell runs it by name outside the sandbox (unsandboxed-process-list.ts).
 */
const PROCESS_LISTERS: Record<string, string> = {
  ps: "Run `ps` as a shell command of its own (`ps aux | grep node`), where it lists every process; a program or script can't start it.",
  top: "Run `top -l 1` as a shell command of its own, where it lists every process; a program or script can't start it.",
};

/** Where a command `sudo` was for goes instead. */
const SUDO_INSTEAD =
  "Run the command without sudo in a bash call with `admin: true`: the user allows it on a card and enters their password in the system's own prompt.";

/**
 * The note for a program macOS kept from starting inside the sandbox because
 * it runs as another user (`ps`, `top`, `sudo`), in place of the note for a
 * refused path, which would send the agent to an administrator for its own
 * binary.
 */
export function setuidRefusalNote(
  file: string,
  stderr: string,
): string | undefined {
  if (process.platform !== "darwin" || !stderr.includes(file)) {
    return undefined;
  }
  if (!/Operation not permitted/.test(stderr) || !runsAsOwner(file)) {
    return undefined;
  }
  const name = path.basename(file);
  const instead = name === "sudo" ? SUDO_INSTEAD : PROCESS_LISTERS[name];
  return `\`${name}\` can't run here: it runs as another user, which the sandbox refuses.${instead ? ` ${instead}` : ""}`;
}

/** The set-user-id bit of a file's mode, which Node's constants leave out. */
const SET_USER_ID = 0o4000;

/** Whether a program runs as its file's owner (setuid) rather than its caller. */
function runsAsOwner(file: string): boolean {
  try {
    return (statSync(file).mode & SET_USER_ID) !== 0;
  } catch {
    return false;
  }
}

/**
 * A finished shim's streams, each through a text transform, with credentials
 * masked where the agent reads them: in stderr here, and in stdout by the
 * shell (`shownAs`), once it knows the output is the call's own. A redirect,
 * a pipe and a substitution get stdout unmasked, so `git remote -v > remotes`
 * keeps the tokens in the file. `program` is what printed it, where that is a
 * name the masking knows (`maskFor`).
 */
export function mapStreams(
  streams: ShimStreams,
  transform: (text: string) => string,
  program = "",
): ShimStreams & Required<Pick<ExecResult, "shownAs">> {
  const mask = maskFor(program);
  return {
    shownAs: mask,
    stderr: mask(transform(streams.stderr)),
    stdout: transform(streams.stdout),
  };
}

/**
 * The output to report for a finished shim, with a diagnostic substituted when
 * the subprocess never ran, and a line naming the signal when one ended it, as
 * bash prints "Segmentation fault: 11".
 *
 * A process that fails to spawn -- a cwd that does not exist, a missing binary
 * -- writes nothing, and every shim coerces its missing exit code to 1. The
 * agent then sees a bare `exit 1` with no text whatsoever, which is the least
 * debuggable failure the sandbox can produce: nothing distinguishes it from a
 * command that ran and legitimately found nothing, so the agent guesses.
 * `shortMessage` is execa's description of the spawn failure.
 *
 * The test is `exitCode === undefined`, which a process has only when it did
 * not run or was stopped with its call; one that ran and exited non-zero always
 * reports a number.
 * Output is otherwise passed through untouched, because empty output alongside
 * a non-zero exit is an ordinary and meaningful result -- it is how `rg`
 * reports no matches and how `git diff --quiet` reports a difference.
 *
 * The message is sanitized before it goes out. execa opens `shortMessage` with
 * `Command failed with <code>: <resolved binary> <args>`, and the resolved
 * binary is a real host path (the bundled dugite git, the app's ffmpeg) that
 * the sandbox otherwise never shows -- `filterShellOutput` masks the chat's folder
 * and the home dir, neither of which covers a path inside an installed app
 * bundle. That opening line is dropped and any remaining mention of the binary
 * becomes the command name, leaving the part that actually diagnoses the
 * failure: which cwd was invalid, or which file was not found.
 */
export function shimOutput(
  result: {
    exitCode: number | undefined;
    file?: string;
    shortMessage?: string;
    signal?: NodeJS.Signals;
    stderr: string;
    stdout: string;
  },
  commandName: string,
): ShimStreams {
  const streams = { stderr: result.stderr, stdout: result.stdout };
  // SIGPIPE goes unsaid, as in bash: a reader such as `head` had enough.
  if (result.signal && result.signal !== "SIGPIPE") {
    const gap = /[^\n]$/.test(streams.stderr) ? "\n" : "";
    streams.stderr += `${gap}${commandName} was killed by signal ${constants.signals[result.signal]} (${result.signal}).\n`;
    return streams;
  }
  if (result.exitCode !== undefined) {
    return streams;
  }
  if (result.stdout || result.stderr) {
    return streams;
  }

  const detail = (result.shortMessage ?? "")
    .split("\n")
    .slice(1)
    .map((line) =>
      result.file ? line.replaceAll(result.file, commandName) : line,
    )
    .join("\n")
    .trim();

  // A spawn failure is a diagnostic, so it goes where diagnostics go.
  return {
    stderr: detail
      ? `${commandName} could not start.\n${detail}\n`
      : `${commandName} failed without diagnostic output.\n`,
    stdout: "",
  };
}
