import { defineCommand, latin1FromBytes } from "just-bash";

import fs from "node:fs/promises";
import path from "node:path";

import { FOLDER_VARIABLES } from "../../constants";
import { type ChatId } from "../../schemas/chat-id";
import {
  answerFrom,
  type ChannelAnswer,
  openScriptChannel,
} from "../capabilities/channel";
import {
  ensurePythonRuntime,
  linkPythonRuntime,
} from "../capabilities/python-runtime";
import { scriptSurfaceOpen } from "../capabilities/script-surface";
import { ensureDarkline, linkDarkline } from "../darkline/install";
import {
  ensureAgentBrowserStub,
  ensureInstrumentStub,
} from "../capabilities/stub";
import { filterShellOutput } from "../filter-shell-output";
import { DARKLINE_COMMAND } from "../../model-text/commands/darkline-command";
import { pythonBaseDir } from "../python-base";
import {
  environmentBinDir,
  pythonLayerEnv,
  skillPythonToRun,
  trustedSkillFolder,
} from "../skill-environments";
import { venvPython } from "../uv";
import { pythonToRun } from "../venv";
import { getWorkspaceConfig } from "../workspace-config";
import { type WorkspaceFsLayout } from "../workspace-fs-layout";
import { binaryStdout, mapStreams, shimOutput } from "./exec-shim";
import { currentShellOutputSink } from "./output-sink";
import { runNative } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext } from "./utils";

/**
 * `python` (and `python3`) is a real process held to the same native sandbox
 * as every other binary the shell runs. A script in a skill's folder runs in
 * that skill's environment, with the virtualenv nearest the shell's folder,
 * where `pip install` put packages, behind it; anything else runs in that
 * virtualenv, with the environment of the skill loaded last behind it, or
 * where there is none, in that skill's environment, or the managed Python's
 * own.
 */
export const PYTHON_COMMAND = {
  description: `Run Python as a real process: a skill's script with that skill's packages, your own code with what \`pip\` installed, each falling back to the other's.`,
  name: "python",
  /** What the description adds where a script reaches \`instrument\`. */
  scripting: `\`import instrument\` reaches connected apps: \`instrument.app("<slug>").<tool>(...)\` for an MCP app, \`.get("<path>", params={...})\` (\`.post(path, body=...)\`, ...) for an API app, returning the parsed body; calls are synchronous and thread-safe, and raise \`instrument.ReadGuideFirst\` with the guide before an app's first request. Run the \`instrument\` command only in the shell, never with \`subprocess\`.`,
} as const;

export const PYTHON3_COMMAND = {
  description: "Alias for python.",
  name: "python3",
} as const;

export function createPython3Command(
  chatId: ChatId,
  _layout: WorkspaceFsLayout,
  answerScript?: ChannelAnswer,
) {
  return createPythonCommandNamed(chatId, PYTHON3_COMMAND.name, answerScript);
}

/**
 * With `answerScript`, a script's `import instrument` reaches the shell's
 * capabilities over a loopback channel opened for that one process.
 */
export function createPythonCommand(
  chatId: ChatId,
  _layout: WorkspaceFsLayout,
  answerScript?: ChannelAnswer,
) {
  return createPythonCommandNamed(chatId, PYTHON_COMMAND.name, answerScript);
}

function createPythonCommandNamed(
  chatId: ChatId,
  name: string,
  answerScript: ChannelAnswer | undefined,
) {
  return {
    ...defineCommand(name, (args, ctx) =>
      runNativePython(
        chatId,
        name,
        args,
        ctx,
        answerScript && answerFrom(answerScript, ctx),
      ),
    ),
    acceptsPipeHandoff: true,
  };
}

/** Run the interpreter for the shell's folder as a real subprocess. */
async function runNativePython(
  chatId: ChatId,
  name: string,
  args: string[],
  ctx: Parameters<Parameters<typeof defineCommand>[1]>[1],
  answerScript: ChannelAnswer | undefined,
) {
  // Catch `python -m pip` before hitting the interpreter; the venv has no
  // seeded pip module, so it would fail with "No module named pip". Direct
  // the agent to the `pip` command instead.
  if (args[0] === "-m" && args[1] === "pip") {
    return {
      exitCode: 1,
      stderr: `\`${name} -m pip\` is not available (pip is not seeded in the venv). Use the \`pip\` command instead, e.g. \`pip install <package>\`.\n`,
      stdout: "",
    };
  }

  const { env, hostCwd } = resolveCommandContext(chatId, ctx);
  const finalArgs = hostPathArgs(args);
  const stdin = latin1FromBytes(ctx.stdin);

  const script = pythonScript(finalArgs);
  const hostScript =
    script === undefined ? undefined : path.resolve(hostCwd, script);
  const skill = await skillPythonToRun({
    chatId,
    cwd: hostCwd,
    loadedSkillDir: env[FOLDER_VARIABLES.skill],
    script: hostScript,
    signal: ctx.signal,
  });
  if ("error" in skill) {
    return { exitCode: 1, stderr: skill.error.output, stdout: "" };
  }
  const interpreter = skill.venv
    ? { python: venvPython(skill.venv), venv: skill.venv }
    : await pythonToRun({ chatId, cwd: hostCwd, signal: ctx.signal });
  if ("error" in interpreter) {
    return { exitCode: 1, stderr: interpreter.error.output, stdout: "" };
  }

  // The base packages every chat is pointed at. A virtualenv is given them by
  // a `.pth` written inside it (`linkPythonBase`). The managed Python run bare
  // has the same `.pth` in its own site-packages, which is what a Python that
  // `nohup` or a script starts reads, and the folder on `PYTHONPATH` here,
  // which a skill's layer is handed so it goes in front of the set.
  // `instrument` reaches a script the same two ways: a `.pth` in whichever
  // virtualenv runs, or its folders on `PYTHONPATH`, the `sitecustomize`
  // that takes the channel first.
  // With the script surface closed, `import instrument` finds nothing.
  const scripted = scriptSurfaceOpen();
  const venv = skill.venv ?? interpreter.venv;
  const bare = venv === undefined;
  const instrument = bare && scripted ? await ensurePythonRuntime() : undefined;
  if (venv !== undefined && scripted) {
    await linkPythonRuntime(venv, chatId);
  }
  const base = bare ? pythonBaseDir() : undefined;
  // `-I` and `-E` have Python ignore every `PYTHON*` variable, the command's
  // own `PYTHONPATH` with the shell's. Where the command puts something
  // there, it does the ignoring itself: the shell's variables are left out
  // and the flag is not passed on, so the folders it added are still read,
  // and with them the `sitecustomize` that takes the channel.
  const isolation = withoutEnvironmentFlags(finalArgs);
  const isolates =
    isolation.ignoresEnvironment &&
    (instrument !== undefined || base !== undefined || Boolean(skill.layer));
  const shellEnv = isolates
    ? Object.fromEntries(
        Object.entries(env).filter(
          ([key]) => !(key.startsWith("PYTHON") && ctx.env.has(key)),
        ),
      )
    : env;
  const pythonPath =
    [instrument?.site, instrument?.modules, base, shellEnv.PYTHONPATH]
      .filter(Boolean)
      .join(path.delimiter) || undefined;

  if (hostScript !== undefined) {
    await installDarklineForSkillScript(hostScript);
  }
  await ensureAgentBrowserStub();
  const answer = scriptSurfaceOpen() ? answerScript : undefined;
  if (answer) {
    await ensureInstrumentStub();
  }
  const scriptChannel =
    answer &&
    (await openScriptChannel((request, stageSignal) =>
      answer(request, stageSignal ?? ctx.signal),
    ));

  try {
    return await runNative(
      ctx,
      interpreter.python,
      isolates ? isolation.args : finalArgs,
      {
        cancelSignal: ctx.signal,
        ...(scriptChannel && { scriptChannel }),
        cwd: hostCwd,
        // A skill's environment, and the one layered behind the interpreter's,
        // are what a Python the script starts finds too. The managed Python run
        // bare reads no packages of the person's own (their user
        // site-packages), as a virtualenv reads none.
        env: {
          // `node` on the PATH is the app, which runs as Node only with these.
          ...getWorkspaceConfig().nodeExecEnv,
          ...shellEnv,
          ...(skill.venv
            ? {
                PATH: [environmentBinDir(skill.venv), env.PATH]
                  .filter(Boolean)
                  .join(path.delimiter),
                VIRTUAL_ENV: skill.venv,
              }
            : interpreter.venv
              ? {}
              : { PYTHONNOUSERSITE: "1" }),
          ...(pythonPath === undefined ? {} : { PYTHONPATH: pythonPath }),
          // Last, and handed what `PYTHONPATH` now holds, so a skill's layer
          // goes in front of the base set rather than over it.
          ...(skill.layer && pythonLayerEnv(skill.layer, pythonPath)),
        },
        // Buffer, not the latin1-packed string: execa UTF-8 encodes string
        // input, which would double-encode every non-ASCII byte.
        ...(stdin
          ? { input: Buffer.from(stdin, "latin1") }
          : { stdin: "ignore" as const }),
      },
      (result) => ({
        exitCode: result.exitCode ?? 1,
        ...mapStreams(shimOutput(result, name), (text) =>
          filterShellOutput(text),
        ),
        ...binaryStdout(result),
      }),
    );
  } catch (error) {
    scriptChannel?.close();
    throw error;
  }
}

/**
 * Darkline installed and on the PATH before a skill's script that names it
 * runs, as the `darkline` command would have it, so the script finds the
 * program on its first call. A failed install is left to the script, which
 * says to run `darkline` in the shell, where the reason shows.
 */
async function installDarklineForSkillScript(script: string): Promise<void> {
  if (trustedSkillFolder(script) === undefined) {
    return;
  }
  const text = await fs.readFile(script, "utf8").catch(() => "");
  if (!text.includes(DARKLINE_COMMAND.name)) {
    return;
  }
  const sink = currentShellOutputSink();
  const install = await ensureDarkline((line) => {
    void sink?.(`${line}\n`);
  });
  if (!("reason" in install)) {
    await linkDarkline(install).catch(() => undefined);
  }
}

/** Options of Python's own that take the argument after them. */
const VALUE_OPTIONS = new Set(["W", "X"]);

/**
 * A `python` command line with the options that have it ignore the
 * environment taken out, and whether it had one: `-E` goes, and `-I`, which
 * is `-E`, `-s` and `-P` together, is left as the other two. Only Python's
 * own options are read, the ones before the script, `-c` or `-m`.
 */
export function withoutEnvironmentFlags(args: string[]): {
  args: string[];
  ignoresEnvironment: boolean;
} {
  const kept: string[] = [];
  let ignoresEnvironment = false;
  let index = 0;
  for (; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "-" || arg === "--" || !arg.startsWith("-")) {
      break;
    }
    if (arg.startsWith("--")) {
      kept.push(arg);
      if (arg === "--check-hash-based-pycs" && index + 1 < args.length) {
        kept.push(args[++index] ?? "");
      }
      continue;
    }
    // A cluster of single-letter options (`-IB`), the last of which may take
    // a value, attached (`-Wignore`) or as the next argument.
    let letters = "";
    let rest = "";
    let ends = false;
    for (let position = 1; position < arg.length; position++) {
      const letter = arg[position] ?? "";
      if (letter === "c" || letter === "m" || VALUE_OPTIONS.has(letter)) {
        rest = arg.slice(position);
        ends = letter === "c" || letter === "m";
        if (position === arg.length - 1 && index + 1 < args.length) {
          kept.push(`-${letters}${rest}`, args[++index] ?? "");
          rest = "";
          letters = "";
        }
        break;
      }
      if (letter === "E" || letter === "I") {
        ignoresEnvironment = true;
        if (letter === "I") {
          letters += ["s", "P"]
            .filter((each) => !letters.includes(each))
            .join("");
        }
        continue;
      }
      letters += letter;
    }
    if (letters !== "" || rest !== "") {
      kept.push(`-${letters}${rest}`);
    }
    if (ends) {
      index++;
      break;
    }
  }
  return { args: [...kept, ...args.slice(index)], ignoresEnvironment };
}

/**
 * The script a `python` command line runs, as given: its first argument
 * that is not one of Python's own options. Undefined for code run from
 * `-c`, a module run with `-m`, or a program read from stdin.
 */
export function pythonScript(args: string[]): string | undefined {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "-") {
      return undefined;
    }
    if (arg === "--") {
      return args[index + 1];
    }
    if (arg.startsWith("--")) {
      if (arg === "--check-hash-based-pycs") {
        index++;
      }
      continue;
    }
    if (!arg.startsWith("-")) {
      return arg;
    }
    // A cluster of single-letter options (`-uB`), the last of which may
    // take a value, attached (`-Wignore`) or as the next argument.
    for (let position = 1; position < arg.length; position++) {
      const letter = arg[position] ?? "";
      if (letter === "c" || letter === "m") {
        return undefined;
      }
      if (VALUE_OPTIONS.has(letter)) {
        if (position === arg.length - 1) {
          index++;
        }
        break;
      }
    }
  }
  return undefined;
}
