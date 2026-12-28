import { type Command, type ExternalCommandResolver } from "just-bash";
import { mkdtemp, open, realpath, rm } from "node:fs/promises";
import os from "node:os";
import nodePath from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import {
  ranWithoutSignIn,
  toolsInstead,
} from "../../model-text/commands/command-sign-in-model-text";
import { type AskAppCommandGate } from "../apps/command-gate";
import {
  type CommandSignIn,
  commandSignIn,
  programTakingSignIn,
  readCommandToken,
} from "../apps/command-sign-ins";
import { type Asker } from "../chat/asks";
import {
  appLevel,
  appRefusal,
  type MacApp,
  REACHABLE_APPS,
} from "../permissions/apps";
import { shellSpelledOutput } from "../filter-shell-output";
import {
  isProgramOnDisk,
  pathExtensions,
  programsOnPath,
} from "../programs-on-path";
import { heldNativeReach, withNativeReach } from "../native-sandbox";
import { nodeToolsEnv } from "../tool-isolation";
import { uvSubprocessEnv } from "../uv";
import { workspacePlaces } from "../workspace-places";
import {
  hostPathOf,
  noteFoundProgram,
  shellPath,
} from "../workspace-fs-layout";
import {
  binaryStdout,
  collapseProgress,
  mapStreams,
  shimOutput,
} from "./exec-shim";
import { quoteWindowsArgument } from "./native-text";
import { defineNativeCommand } from "./pipe-stage";
import { hostPathArgs, resolveCommandContext } from "./utils";

/** A variable of the app's environment, by its name without case, as Windows names them. */
function hostEnv(name: string) {
  return Object.entries(process.env).find(
    ([key]) => key.toUpperCase() === name,
  )?.[1];
}

/**
 * Whether a file named by path runs as a program of its own: a script that
 * names its interpreter (`#!`), or a Mach-O, ELF or PE binary. A file with
 * neither is a shell script with no interpreter line, which a shell runs
 * itself rather than handing to the system, and so does this one.
 */
async function runsNatively(hostPath: string): Promise<boolean> {
  if (!(await isProgramOnDisk(hostPath, process.platform))) {
    return false;
  }
  if (process.platform === "win32") {
    // Windows runs a file by its extension rather than its contents.
    return pathExtensions(hostEnv("PATHEXT")).includes(
      nodePath.win32.extname(hostPath).toLowerCase(),
    );
  }
  const file = await open(hostPath, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4), 0, 4, 0);
    const magic = buffer.subarray(0, bytesRead);
    return (
      magic.subarray(0, 2).toString("latin1") === "#!" ||
      magic.toString("latin1") === "\u007fELF" ||
      ["feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe"].includes(
        magic.toString("hex"),
      )
    );
  } finally {
    await file.close();
  }
}

/**
 * The PATH a program is looked up on from `cwd` (a shell path): the app's
 * own, with the virtualenv nearest it and the bundled uv ahead of it, the
 * same PATH a native command and the scripts it starts run with.
 */
function programPath(chatId: ChatId, cwd: string) {
  return uvSubprocessEnv({ chatId, cwd: hostPathOf(cwd) }).PATH;
}

/** The shell a program runs in, and what is asked before it may. */
interface ProgramShell {
  askAppCommandGate: AskAppCommandGate;
  /** The session a program's refusal for one of the person's apps tells what to ask for. */
  asker?: Asker | undefined;
  chatId: ChatId;
}

/**
 * Finds a program on the computer's PATH for a name the shell has no command
 * for, and a program a path names (`./build`, `/usr/bin/sips`), and runs it
 * as a native command. just-bash asks only once its builtins and our own
 * commands have passed on the name, so those keep it.
 */
export function createPathProgramResolver(
  shell: ProgramShell,
): ExternalCommandResolver {
  const { chatId } = shell;
  return async (name, { cwd }) => {
    if (name.includes("/")) {
      const hostPath = hostPathOf(nodePath.posix.resolve(cwd, name));
      return (await runsNatively(hostPath))
        ? {
            command: createPathProgramCommand(shell, name, hostPath),
            path: shellPath(hostPath),
          }
        : undefined;
    }
    const [hostPath] = await programsOnPath(name, {
      path: programPath(chatId, cwd),
      pathExt: hostEnv("PATHEXT"),
    });
    if (hostPath === undefined) {
      return undefined;
    }
    const programShellPath = shellPath(hostPath);
    noteFoundProgram(programShellPath);
    return {
      command: createPathProgramCommand(shell, name, hostPath),
      path: programShellPath,
    };
  };
}

/**
 * Every program a name names on the PATH programs are looked up on from
 * `cwd` (a shell path).
 */
export async function pathProgramsNamed(
  chatId: ChatId,
  name: string,
  cwd: string,
) {
  const found = await programsOnPath(name, {
    path: programPath(chatId, cwd),
    pathExt: hostEnv("PATHEXT"),
  });
  return found.map((hostPath) => shellPath(hostPath));
}

/**
 * The app a program acts through (`REACHABLE_APPS`), by where it is or where
 * a link to it leads, if it is one.
 */
async function programApp(hostPath: string): Promise<MacApp | undefined> {
  if (process.platform !== "darwin") {
    return undefined;
  }
  let resolved = hostPath;
  try {
    resolved = await realpath(hostPath);
  } catch {
    // Left to fail as itself.
  }
  return REACHABLE_APPS.find(({ programs }) => programs.includes(resolved))
    ?.app;
}

/**
 * `cmd.exe` running a batch file, the way Node's `shell: true` hands cmd a
 * line: the whole of it after `/c` in one pair of quotes, which `/s` strips,
 * so it goes verbatim. The path is quoted, so a space or `&` in it is cmd's
 * literal. Each argument is quoted as a program's C runtime reads it back,
 * then `&|<>^%` and its own quotes are escaped with `^`: an escaped quote
 * opens no quoted stretch, so cmd reads every caret and runs nothing in an
 * argument, and the batch file gets the argument whole.
 */
export function batchFileLaunch(
  comspec: string,
  hostPath: string,
  args: readonly string[],
): [string, string[]] {
  const line = [
    `"${hostPath}"`,
    ...args.map((arg) =>
      quoteWindowsArgument(arg).replaceAll(/[&|<>^%"]/g, "^$&"),
    ),
  ].join(" ");
  return [comspec, ["/d", "/s", "/c", `"${line}"`]];
}

/** How a command whose sign-in the sandbox hides (`commandSignIn`) runs this time. */
type SignInRun =
  | {
      /** The folder it has for its settings, for this run alone. */
      configFolder: string;
      env: Record<string, string>;
      kind: "token";
      program: string;
      token: string;
    }
  | {
      kind: "keychain";
      program: string;
      way: Extract<CommandSignIn["way"], { kind: "keychain" }>;
    }
  | { kind: "without"; note: string }
  | { kind: "refused"; refusal: string };

/**
 * How to run `hostPath` where it is the person's own copy of a command whose
 * sign-in the sandbox hides: with the sign-in once they connected it, and
 * otherwise refused, or run without and said so. Undefined for any other
 * program, a copy that gets no sign-in, and a run given one of its own.
 */
async function signInRun(
  askAppCommandGate: AskAppCommandGate,
  hostPath: string,
  env: Record<string, string | undefined>,
): Promise<SignInRun | undefined> {
  const signIn = commandSignIn(nodePath.parse(hostPath).name);
  if (signIn === undefined || signIn.ownVariables.some((name) => env[name])) {
    return undefined;
  }
  const program = await programTakingSignIn(signIn, hostPath);
  const gate = program && (await askAppCommandGate(signIn.command));
  // `connectedAs` is for a program that acts through a Mac app, which has no sign-in.
  if (!gate || "connectedAs" in gate) {
    return undefined;
  }
  if ("refusal" in gate) {
    return { kind: "refused", refusal: gate.refusal };
  }
  if (gate.signIn !== "use") {
    return { kind: "without", note: ranWithoutSignIn(signIn, gate.signIn) };
  }
  const { way } = signIn;
  if (way.kind === "keychain") {
    return { kind: "keychain", program: program.file, way };
  }
  const token = await readCommandToken(program, way);
  if (token === undefined) {
    return { kind: "without", note: ranWithoutSignIn(signIn, "signed-out") };
  }
  // Its own folder is closed to it, which it fails on rather than passing
  // over. One made for each run has no settings another run left.
  const configFolder = await realpath(
    await mkdtemp(nodePath.join(os.tmpdir(), `${signIn.command}-config-`)),
  );
  return {
    configFolder,
    env: {
      ...way.variables,
      [way.configVariable]: configFolder,
      [way.tokenVariable]: token,
    },
    kind: "token",
    program: program.path,
    token,
  };
}

/**
 * The program at `hostPath` as a native command: in the shell's working
 * directory, with the environment and sandbox every native command gets.
 * One that acts through one of the person's apps first asks for the app,
 * as the commands made for an app do.
 */
function createPathProgramCommand(
  { askAppCommandGate, asker, chatId }: ProgramShell,
  name: string,
  hostPath: string,
): Command {
  return defineNativeCommand({ name }, async (args, ctx, run) => {
    // By the program's file name, since a path names it as well as a bare name does.
    const programName = nodePath.posix.basename(name);
    const { env, hostCwd } = resolveCommandContext(chatId, ctx);
    const signedIn = await signInRun(askAppCommandGate, hostPath, env);
    const gate =
      commandSignIn(programName) === undefined
        ? await askAppCommandGate(programName)
        : undefined;
    const waits =
      signedIn?.kind === "refused"
        ? signedIn.refusal
        : gate && "refusal" in gate
          ? gate.refusal
          : undefined;
    if (waits !== undefined) {
      return {
        exitCode: 1,
        stderr: `${name}: refused: ${waits}\n`,
        stdout: "",
      };
    }
    const app = await programApp(hostPath);
    const refused = app && (await appRefusal(chatId, app, asker));
    if (refused) {
      const instead =
        gate && "connectedAs" in gate && (await appLevel(chatId, app)) === "ask"
          ? toolsInstead(programName, app.name, gate.connectedAs)
          : undefined;
      return {
        exitCode: 1,
        stderr: `${name}: refused: ${instead ?? refused}\n`,
        stdout: "",
      };
    }
    // cmd.exe runs a batch file; CreateProcess cannot.
    const batch = /\.(?:bat|cmd)$/i.test(hostPath);
    const [file, fileArgs] = batch
      ? batchFileLaunch(
          hostEnv("COMSPEC") ?? "cmd.exe",
          hostPath,
          hostPathArgs(args),
        )
      : [hostPath, hostPathArgs(args)];
    const keychain = signedIn?.kind === "keychain" ? signedIn : undefined;
    const programEnv = keychain
      ? // Nothing else of the shell's: a variable can load code into the
        // program or name one for it to start, with the keychain open.
        Object.fromEntries(
          keychain.way.passes.flatMap((passed) =>
            env[passed] === undefined ? [] : [[passed, env[passed]]],
          ),
        )
      : {
          ...workspacePlaces().nodeExecEnv,
          ...env,
          // A program that builds or installs packages uses the app's own npm
          // config, store and node-gyp headers, never the person's.
          ...nodeToolsEnv(),
          ...(signedIn?.kind === "token" ? signedIn.env : {}),
        };
    const token = signedIn?.kind === "token" ? signedIn.token : undefined;
    const start = () =>
      run(
        signedIn !== undefined && "program" in signedIn
          ? signedIn.program
          : file,
        fileArgs,
        {
          cwd: hostCwd,
          env: programEnv,
          ...(batch ? { windowsVerbatimArguments: true } : {}),
        },
        async (result) => {
          if (signedIn?.kind === "token") {
            await rm(signedIn.configFolder, { force: true, recursive: true });
          }
          const streams = mapStreams(
            shimOutput(result, name),
            (text) => {
              const shown = shellSpelledOutput(collapseProgress(text));
              return token === undefined
                ? shown
                : shown.replaceAll(token, "<token>");
            },
            name,
          );
          return {
            exitCode: result.exitCode ?? 1,
            ...streams,
            ...(signedIn?.kind === "without"
              ? { stderr: `${streams.stderr}${signedIn.note}\n` }
              : {}),
            ...binaryStdout(result),
          };
        },
      );
    const reach = heldNativeReach();
    if (reach && keychain) {
      return withNativeReach(
        {
          ...reach,
          keychainFor: {
            folders: keychain.way.folders.map((folder) =>
              nodePath.join(reach.rules.home, folder),
            ),
            program: keychain.program,
          },
        },
        start,
      );
    }
    return reach && signedIn?.kind === "token"
      ? withNativeReach(
          {
            ...reach,
            readWrite: [...reach.readWrite, signedIn.configFolder],
          },
          start,
        )
      : start();
  });
}
