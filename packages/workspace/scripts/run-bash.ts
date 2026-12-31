/**
 * Runs commands in the same just-bash sandbox the agent uses. Useful for
 * validating bash environment fixes without booting Studio. `--help` prints
 * `USAGE`.
 *
 * Header/metadata always go to stderr so stdout stays clean for agent use.
 */

import "./lib/dev-node-env";

import "dotenv/config";

import "./lib/define-globals-apply";

import { execa } from "execa";
import { createRequire } from "node:module";
import { makeToolBinIn } from "./lib/tool-bin-dir";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { ulid } from "ulid";

import { CHAT_FOLDER_NAMES } from "../src/constants";
import { setBashWorkerFactory } from "../src/lib/bash-worker/client";
import { createBashEnv } from "../src/lib/create-bash-env";
import { placeChat, resolveChat } from "../src/lib/record-folders";
import { prepareBundledSkills } from "../src/lib/prepare-bundled-skills";
import { ensurePythonBase, pythonBaseDir } from "../src/lib/python-base";
import { getSkillRuntime } from "../src/lib/skill-runtime";
import {
  findSkills,
  getSkillSources,
  resolveSkillName,
} from "../src/lib/skills";
import { installForScript, loadChatsForScript } from "./lib/install-for-script";
import { parseScriptArgs } from "./lib/parse-script-args";
import { createStubServices } from "./lib/stub-services";
import {
  type WorkspacePlaces,
  workspacePlaces,
} from "../src/lib/workspace-places";
import { setUpSkill } from "../src/tools/load-skill";
import { claimWorkFolders } from "../src/lib/work-folders";
import { workspaceLayout } from "../src/lib/workspace-layout";
import { MountedFolder } from "../src/schemas/mounted-folder";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../src/schemas/paths";
import { StoreId } from "../src/schemas/store-id";
import { ChatIdSchema } from "../src/schemas/chat-id";
import { writeWorkspaceRecord } from "../src/test/helpers/workspace-record";
import { createTsxBashWorker } from "../src/test/helpers/tsx-bash-worker";
import { newDeviceId } from "../src/lib/records/device-id";

const USAGE = `Usage: script:run-bash -- [options] ["<command>"...]

Runs each command in one chat's work folder, and exits with the first exit code that isn't 0. With no command, reads them from stdin, one a line.

  --bail                   stop after the first failure
  --task <id>              run in an existing chat, by the id an earlier run printed
  --chats-dir <dir>        keep chats' records under another folder
  --attach <dir>           reach a folder at its own path, as one a chat was granted, repeatable
  --attach-writable <dir>  the same, for a folder meant to be changed
  --skill <name>           load a skill first, as load_skill does ($INSTRUMENT_SKILL_DIR)
  --python-base            install the base Python packages first, as a launch does`;

const { positionals, values: args } = parseScriptArgs(USAGE, {
  allowPositionals: true,
  options: {
    attach: { default: [], multiple: true, type: "string" },
    "attach-writable": { default: [], multiple: true, type: "string" },
    bail: { default: false, type: "boolean" },
    "chats-dir": { type: "string" },
    "python-base": { default: false, type: "boolean" },
    skill: { type: "string" },
    task: { type: "string" },
  },
});

const rootDir = path.resolve(os.tmpdir(), "instrument-bash-repl");
const layout = workspaceLayout(rootDir);
const chatsDir = args["chats-dir"]
  ? path.resolve(args["chats-dir"])
  : layout.chatsDir;
// Outside the workspace, as the app keeps this computer's folder for it.
const machineDir = path.resolve(os.tmpdir(), "instrument-bash-repl-machine");
// Settled as a launch settles them, in a home folder of the REPL's own.
const { workFoldersDir } = claimWorkFolders({
  home: path.resolve(os.tmpdir(), "instrument-bash-repl-home"),
  label: () => "bash-repl",
  machineDir,
  workspaceId: () => undefined,
});

const runtimeDir = path.join(rootDir, "runtime");
const repoRoot = path.resolve(import.meta.dirname, "../../..");

await fs.mkdir(chatsDir, { recursive: true });
await writeWorkspaceRecord(rootDir);
makeToolBinIn(runtimeDir);

const SEATBELT_LAUNCHER = path.resolve(
  import.meta.dirname,
  "../../../apps/studio/native/mac-helper/.build/bridge/instrument-seatbelt",
);

const MAC_HELPER = path.join(path.dirname(SEATBELT_LAUNCHER), "instrument-mac");

const uvBinPath = AbsolutePathSchema.parse(
  await execa({ reject: false })`which uv`.then(
    ({ stdout }) => stdout.trim() || "/usr/bin/uv",
  ),
);

const places: WorkspacePlaces = {
  appVersion: "0.0.0-repl",
  deviceId: newDeviceId(),
  nodeExecEnv: {},
  nativeSandbox: true,
  // The pnpm the app ships, as its JS entry, which the workspace runs with
  // node: a shell shim from PATH is neither JS nor readable in the sandbox.
  pnpmBinPath: AbsolutePathSchema.parse(
    path.join(
      path.dirname(
        createRequire(
          path.resolve(
            import.meta.dirname,
            "../../../apps/studio/package.json",
          ),
        ).resolve("pnpm"),
      ),
      "bin",
      "pnpm.mjs",
    ),
  ),
  // The skills this checkout ships, as the app reads them.
  registryDir: WorkspaceDirSchema.parse(path.join(repoRoot, "registry")),
  rootDir: WorkspaceDirSchema.parse(rootDir),
  runtimeDir: AbsolutePathSchema.parse(runtimeDir),
  systemSkillsDir: AbsolutePathSchema.parse(
    path.resolve(import.meta.dirname, "../system-skills"),
  ),
  chatsDir: AbsolutePathSchema.parse(chatsDir),
  uvBinPath,
  // The Seatbelt launcher `pnpm --filter @instrument-org/studio
  // build:mac-helper` builds, so native commands start the way the app's
  // do; without it they start through sandbox-exec.
  ...(await fs
    .access(SEATBELT_LAUNCHER)
    .then(() => ({
      seatbeltHelperPath: AbsolutePathSchema.parse(SEATBELT_LAUNCHER),
    }))
    .catch(() => ({}))),
  // The helper the same build makes, which `instrument maps` asks.
  ...(await fs
    .access(MAC_HELPER)
    .then(() => ({ macHelperBinPath: AbsolutePathSchema.parse(MAC_HELPER) }))
    .catch(() => ({}))),
  // MXC's launcher, so programs on Windows are held as they are in the app.
  // Without it they run unsandboxed there, and a check of the sandbox proves
  // nothing. Other platforms ignore it.
  mxcExecPath: AbsolutePathSchema.parse(
    path.resolve(
      import.meta.dirname,
      "../../../apps/studio/resources/mxc/wxc-exec.exe",
    ),
  ),
  // The uutils binaries Studio vendors (`pnpm --filter
  // @instrument-org/studio uutils:download`); without them the shell's GNU
  // text commands stay its own.
  uutilsDir: AbsolutePathSchema.parse(
    path.resolve(import.meta.dirname, "../../../apps/studio/resources/uutils"),
  ),
  uutilsOutsideSandbox: true,
  workFoldersDir: AbsolutePathSchema.parse(workFoldersDir),
  userDataDir: AbsolutePathSchema.parse(machineDir),
  workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
};
installForScript(places);
// Each run's chat in the runner's own folder has a record folder and no
// session log, so naming those says nothing.
await loadChatsForScript({ namesSkipped: args["chats-dir"] !== undefined });

// On this thread unless INSTRUMENT_BASH_WORKER=1 asks for the bash worker.
if (process.env.INSTRUMENT_BASH_WORKER === "1") {
  setBashWorkerFactory(createTsxBashWorker);
}

const chatId = ChatIdSchema.parse(args.task ?? ulid().toLowerCase());

const chatDir = path.join(chatsDir, chatId);
const workDir = path.join(workFoldersDir, chatId);
// The record folder with somewhere for attachments. The work folder is made
// by the first command, as a chat's is.
await fs.mkdir(path.join(chatDir, CHAT_FOLDER_NAMES.attachments), {
  recursive: true,
});
const sessionId = StoreId.newSessionId();
// The shell finds its folder through the chat index, which the repl's folder,
// made by hand, is put in.
if (resolveChat(chatId) === undefined) {
  placeChat(chatId, sessionId);
}

const attached: { access: MountedFolder.Access; dir: string }[] = [
  ...args.attach
    .filter(Boolean)
    .map((dir) => ({ access: "read-only" as const, dir })),
  ...args["attach-writable"]
    .filter(Boolean)
    .map((dir) => ({ access: "read-write" as const, dir })),
];
const folders = Object.fromEntries(
  attached.map(({ access, dir }, index): [string, MountedFolder.Type] => {
    const hostPath = AbsolutePathSchema.parse(path.resolve(dir));
    const id = MountedFolder.IdSchema.parse(`attach-${index}`);
    return [hostPath, { access, id, path: hostPath }];
  }),
);

// What a launch installs: the packages every chat's `python` imports
// without a `pip install`.
if (args["python-base"]) {
  const started = performance.now();
  const failure = await ensurePythonBase();
  process.stderr.write(
    failure
      ? `python base: failed (${failure.output})\n`
      : `python base: ${pythonBaseDir() ?? "none"} (${Math.round(performance.now() - started)}ms)\n`,
  );
}

const bash = await createBashEnv({
  folders,
  loadedSkillDir: args.skill ? await loadSkill(args.skill) : undefined,
  services: createStubServices(),
  sessionId,
  chatId,
});

process.stderr.write(
  `work folder: ${workDir}\nrecord folder: ${chatDir}\nchat: ${chatId}  session: ${sessionId}\n\n`,
);

/**
 * What `load_skill` does before the shell names the skill's folder: the
 * shipped skills prepared in the runtime folder, and the skill's
 * environments built. Says where it is and what was set up, on stderr.
 */
async function loadSkill(name: string): Promise<string> {
  await prepareBundledSkills(workspacePlaces());
  const resolved = resolveSkillName(
    await findSkills(getSkillSources(workspacePlaces())),
    name,
  );
  if (!("skill" in resolved)) {
    throw new Error(`No skill answers to ${name}.`);
  }
  const runtime = await getSkillRuntime(resolved.skill.skillDir, name);
  if ("error" in runtime) {
    throw new Error(runtime.error);
  }
  const started = performance.now();
  const { installResults, skillDir } = await setUpSkill({
    chatId,
    runtime,
    skill: resolved.skill,
  });
  process.stderr.write(
    `skill: ${skillDir} (${installResults.map((result) => `${result.runtime} ${result.state}`).join(", ") || "no dependencies"}, ${Math.round(performance.now() - started)}ms)\n`,
  );
  return skillDir;
}

// The exit is explicit, so nothing a command left running (a background job,
// a pooled worker) holds the process open, and waits for both pipes
// (asynchronous on macOS) to drain.
function exit(exitCode: number) {
  process.stdout.write("", () => {
    process.stderr.write("", () => process.exit(exitCode));
  });
}

async function runCommand(cmd: string) {
  const started = performance.now();
  let result;
  try {
    result = await bash.exec(cmd);
  } catch (error) {
    // Mirror the bash tool: just-bash raises some filesystem failures (e.g. a
    // redirect into a read-only mount) as thrown errors instead of exit codes.
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.stderr.write(
      `[exit 1 · ${Math.round(performance.now() - started)}ms]\n`,
    );
    return 1;
  }
  const durationMs = Math.round(performance.now() - started);

  if (result.stdout) {
    process.stdout.write(result.stdout);
    if (!result.stdout.endsWith("\n")) {
      process.stdout.write("\n");
    }
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
    if (!result.stderr.endsWith("\n")) {
      process.stderr.write("\n");
    }
  }

  process.stderr.write(`[exit ${result.exitCode} · ${durationMs}ms]\n`);
  return result.exitCode;
}

async function runCommands(commands: string[], { bail }: { bail: boolean }) {
  let exitCode = 0;
  for (const command of commands) {
    const commandExitCode = await runCommand(command);
    if (commandExitCode !== 0 && exitCode === 0) {
      exitCode = commandExitCode;
    }
    if (commandExitCode !== 0 && bail) {
      break;
    }
  }
  return exitCode;
}

if (positionals.length > 0) {
  exit(await runCommands(positionals, { bail: args.bail }));
} else {
  const isInteractive = process.stdin.isTTY;
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: "$ ",
    terminal: isInteractive,
  });

  if (isInteractive) {
    process.stderr.write("(cwd is /task; type 'exit' to quit)\n");
    rl.prompt();
  }

  let exitCode = 0;
  for await (const line of rl) {
    const cmd = line.trim();
    if (!cmd) {
      if (isInteractive) {
        rl.prompt();
      }
      continue;
    }
    if (cmd === "exit" || cmd === "quit") {
      break;
    }
    const commandExitCode = await runCommand(cmd);
    if (commandExitCode !== 0 && exitCode === 0) {
      exitCode = commandExitCode;
    }
    if (commandExitCode !== 0 && args.bail) {
      break;
    }
    if (isInteractive) {
      rl.prompt();
    }
  }

  rl.close();
  exit(exitCode);
}
