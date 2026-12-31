import { TREE_STOP_MS } from "./subprocess-tree";
import ms from "ms";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Bash,
  type Command,
  type CommandName,
  type CommandNode,
  defineCommand,
  type ExecOptions,
  getCommandNames,
  getNetworkCommandNames,
  type ScriptNode,
  type SimpleCommandNode,
  type StatementNode,
  type TransformPlugin,
} from "just-bash";
import { dedent } from "radashi";

import { CHAT_VARIABLE, FOLDER_VARIABLES } from "../constants";
import { type MountedFolder } from "../schemas/mounted-folder";
import { type StoreId } from "../schemas/store-id";
import { TOOL_NAMES } from "../tools/name";
import { appCommandGate, type AskAppCommandGate } from "./apps/command-gate";
import { bashWorkerEnabled, createRemoteBash } from "./bash-worker/client";
import { shellPathReady } from "./login-shell-path";
import { recordSetupTouch } from "./setup-changes";
import {
  type SetupSnapshot,
  setupTouchesBetween,
  snapshotSetup,
} from "./setup-snapshot";
import {
  AGENT_BROWSER_COMMAND,
  agentBrowserCommandDescription,
  createAgentBrowserCommand,
} from "./shell-commands/agent-browser";
import { MAC_APPS } from "./mac-apps/apps";
import { APP_COMMAND, createAppCommand } from "./shell-commands/app";
import { BOOKMARKS_COMMAND } from "../model-text/commands/bookmarks-command";
import { SETTINGS_COMMAND } from "../model-text/commands/settings-command";
import { createSettingsCommand } from "./shell-commands/settings";
import { MESSAGE_COMMAND } from "../model-text/commands/message-command";
import { QUESTION_COMMAND } from "../model-text/commands/question-command";
import { createMessageCommand } from "./shell-commands/message";
import { createQuestionCommand } from "./shell-commands/question";
import { createBookmarksCommand } from "./shell-commands/bookmarks";
import { CHATS_COMMAND, createChatsCommand } from "./shell-commands/chats";
import {
  createProjectsCommand,
  PROJECTS_COMMAND,
} from "./shell-commands/projects";
import { browserThrough } from "./capabilities/browser";
import { answerChannel, type ChannelAnswer } from "./capabilities/channel";
import { unavailableReason } from "./capabilities/admit";
import { commandRefusal } from "./capabilities/cli";
import { picturesSort } from "./capabilities/pictures";
import { printersList } from "./capabilities/printers";
import { computersList } from "./capabilities/computers";
import { COMPUTERS_COMMAND } from "../model-text/commands/computers-command";
import { createComputersCommand } from "./shell-commands/computers";
import { locationGet } from "./capabilities/location";
import { mapsSearch } from "./capabilities/maps";
import { type CapabilityScope } from "./capabilities/context";
import { scriptSurfaceOpen } from "./capabilities/script-surface";
import {
  createFgCommand,
  createJobsCommand,
  createKillCommand,
  FG_COMMAND,
  JOBS_COMMAND,
  KILL_COMMAND,
  type SessionCommandContext,
  WAIT_MARKER,
} from "./shell-commands/background-jobs";
import { createInstrumentCommand } from "./shell-commands/instrument";
import { INSTRUMENT_COMMAND } from "../model-text/commands/instrument-command";
import { createActivityCommand } from "./shell-commands/activity";
import { createLocationCommand } from "./shell-commands/location";
import { createMapsCommand } from "./shell-commands/maps";
import { createPicturesCommand } from "./shell-commands/pictures";
import { LOCATION_COMMAND } from "../model-text/commands/location-command";
import { MAPS_COMMAND } from "../model-text/commands/maps-command";
import { PICTURES_COMMAND } from "../model-text/commands/pictures-command";
import { ACTIVITY_COMMAND } from "../model-text/commands/activity-command";
import { DOCUMENTS_COMMAND } from "../model-text/commands/documents-command";
import { createDocumentsCommand } from "./shell-commands/documents";
import { createDuCommand } from "./shell-commands/du";
import { createFfmpegCommand, FFMPEG_COMMAND } from "./shell-commands/ffmpeg";
import {
  createSevenZipCommand,
  SEVEN_ZIP_ALIASES,
  SEVEN_ZIP_COMMAND,
} from "./shell-commands/seven-zip";
import {
  createOfficeCommand,
  createSofficeCommand,
} from "./shell-commands/office";
import {
  OFFICE_COMMAND,
  SOFFICE_COMMAND,
} from "../model-text/commands/office-command";
import { downloadedOffice } from "./office/install";
import { createSpeakCommand } from "./shell-commands/speak";
import { SPEAK_COMMAND } from "../model-text/commands/speak-command";
import { createDarklineCommand } from "./shell-commands/darkline";
import { DARKLINE_COMMAND } from "../model-text/commands/darkline-command";
import { DARKLINE_PATH } from "./darkline";
import {
  createFfprobeCommand,
  FFPROBE_COMMAND,
} from "./shell-commands/ffprobe";
import { createGitCommand, GIT_COMMAND } from "./shell-commands/git";
import { createMemoryCommand, MEMORY_COMMAND } from "./shell-commands/memory";
import {
  createPrintersCommand,
  PRINTERS_COMMAND,
} from "./shell-commands/printers";
import { createNodeCommand, NODE_COMMAND } from "./shell-commands/node";
import {
  bundledTextRouteNames,
  createNativeTextCommand,
  nativeTextRoutes,
  routeProgram,
  routeSource,
} from "./shell-commands/native-text";
import {
  hearSeatbeltRefusals,
  SeatbeltRefusals,
  seatbeltAvailable,
  settleCommand,
  withNativeReach,
  withSeatbeltRefusals,
} from "./native-sandbox";
import {
  pathsNamedIn,
  preferenceRefusalNote,
  seatbeltRefusalNotes,
} from "./permissions/sandbox-refusal-notes";
import { SHELL_PATH, shellPath } from "./workspace-fs-layout";
import { chatRules, nativeReachFor } from "./permissions/chat-rules";
import { closedAppServices } from "./permissions/apps";
import {
  awaitOurBlocks,
  protectionBlocks,
  reportBlocks,
} from "./permissions/windows-protection";
import { workspacePlaces } from "./workspace-places";
import { getWorkspaceSkillsDir } from "./workspace-skills-dir";
import {
  createPip3Command,
  createPipCommand,
  PIP3_COMMAND,
  PIP_COMMAND,
} from "./shell-commands/pip";
import {
  createNpmCommand,
  createNpxCommand,
  createPnpmCommand,
  createPnpxCommand,
  createPnxCommand,
  NPM_COMMAND,
  NPX_COMMAND,
  PNPM_COMMAND,
  PNPX_COMMAND,
  PNX_COMMAND,
} from "./shell-commands/pnpm";
import {
  createPython3Command,
  createPythonCommand,
  PYTHON3_COMMAND,
  PYTHON_COMMAND,
} from "./shell-commands/python";
import { createRgCommand, RG_COMMAND } from "./shell-commands/rg";
import { createWindowCommand } from "./shell-commands/window";
import { WINDOW_COMMAND } from "../model-text/commands/window-command";
import { TASK_COMMAND } from "../model-text/commands/task-command";
import { SCHEDULED_CHATS_LINE } from "../model-text/commands/schedule-command";
import { createTaskCommand } from "./shell-commands/task";
import {
  createUvCommand,
  createUvxCommand,
  UV_COMMAND,
  UVX_COMMAND,
} from "./shell-commands/uv";
import {
  createValidateSkillCommand,
  VALIDATE_SKILL_COMMAND,
} from "./shell-commands/validate-skill";
import { runFailed } from "./shell-commands/hidden-errors";
import {
  type CommandRun,
  currentCommandRuns,
  recordCommandRun,
  runDispatched,
} from "./shell-commands/command-runs";
import {
  createScriptShellCommand,
  SCRIPT_SHELLS,
} from "./shell-commands/script-shell";
import { createPathProgramResolver } from "./shell-commands/path-program";
import { createWhichCommand } from "./shell-commands/which";
import { agentBrowserPath } from "./agent-browser";
import { FFMPEG_PATH, FFPROBE_PATH } from "./ffmpeg";
import { SEVEN_ZIP_PATH } from "./seven-zip";
import { gitBinaryPath } from "./git";
import { RG_DISK_PATH } from "./ripgrep";
import { filesFolderPath } from "./chat/output-folder";
import { type ShellProjects, shellProjects } from "./chat/folder-reach";
import { foundManagedPython } from "./run-uv";
import { getUvBinPath, nearestVenv, venvPython } from "./uv";
import { workDir } from "./work-dir";
import { type WorkspaceFsLayout } from "./workspace-fs-layout";
import { type ChatId } from "../schemas/chat-id";
import { type WalkBudget } from "./walk-budget";
import { roleLayout } from "./session-layout";
import { SANDBOX_MAX_BYTES, shellFs } from "./shell-fs";
import { type ShellExecResult } from "./shell-output-spill";
import { grantMadeFolder } from "./chat/grants";
import { keepOriginal } from "./chat/turn-originals";
import { WINDOW_ID } from "../schemas/window-id";
import { type KeepOriginal } from "./original-keeping-fs";
import { appExecPath } from "./app-exec-path";
import { type WorkspaceServices } from "./workspace-services";
import { type AvailabilityServices } from "./capabilities/define";

/**
 * Lines, records, and JSON values one command may hold, against just-bash's
 * 1,000,000 (`grep`, `awk`'s record array, `jq`) and 100,000 (`awk`'s records
 * and loops, `sed`'s branch loops). A 1M-row CSV export or a 50 MB JSON file
 * is ordinary desktop data and passed neither. Spread over the 256 MiB read
 * bound this is 26 bytes a line, so it covers nearly any text file the agent
 * may read while still bounding a runaway: an endless `awk` loop reaches it in
 * about 5 seconds, `sed` in under one.
 */
const SANDBOX_MAX_RECORDS = 10_000_000;

/**
 * Commands and shell loop iterations one call may run, against just-bash's
 * 100,000, which `cut` and `seq` also count lines against: `seq 1 200000`
 * and `cut -f1` over a 100,001-line file failed. A `while read` loop over a
 * 1M-line file runs a few million commands. A runaway `while true` reaches this
 * in about 20 seconds, still while the user is watching.
 */
const SANDBOX_MAX_COMMANDS = 10_000_000;

/**
 * Operations and entries one traversal may spend, both 1,000,000 by default.
 * A home folder reaches that after about twenty seconds and returns nothing to
 * show for it, since a builtin pipeline stage buffers rather than streams. This is the
 * backstop rather than the fix, so it is set to give up while the user is still
 * watching without failing work a task legitimately does: a whole monorepo
 * checkout with its `node_modules`, the heaviest tree a task holds, is about
 * 107,000 files, and traversal charges upwards of one unit each.
 */
const SANDBOX_MAX_TRAVERSAL = 300_000;

function stubCommand(
  name: string,
  message = "this command is non-functional in the sandboxed environment",
) {
  return defineCommand(name, () =>
    Promise.resolve({
      exitCode: 1,
      stderr: `${name}: ${message}\n`,
      stdout: "",
    }),
  );
}

// Commands excluded due to upstream bugs and replaced with stubs that explain
// the situation to the agent. Each entry explains why.
//
// These, and the command descriptions below that steer the agent around an
// upstream gap, are registered in docs/architecture/just-bash-upstream.md with
// what has to be true before each can go. A workaround that outlives its bug
// keeps the model avoiding something that works, so retire both together.
// Declared as a set of strings so membership can be tested against the names
// just-bash reports, which it types as plain `string`; the constructor's own
// type parameter still holds these entries to real command names.
const BROKEN_COMMANDS: ReadonlySet<string> = new Set<CommandName>([
  "which", // searches only the shell's own PATH; replaced below
]);

/**
 * What the agent hears for `osascript`: the Mac's own apps are apps in
 * Apps, reached through the server the app ships for each.
 */
function osascriptRefusal(): string {
  return `AppleScript you write doesn't run here. ${MAC_APPS.map((app) => app.name).join(", ")} are apps (\`${APP_COMMAND.name} catalog ${MAC_APPS[0]?.server ?? ""}\` has one's set-up line), reached with \`${APP_COMMAND.name} call\` once connected, and so is any other app the directory lists (\`${APP_COMMAND.name} catalog <its name>\`). An app it doesn't list has no way in from here.`;
}

/**
 * The scheduling and job-registration programs refused by their bare name.
 * `launchctl` is macOS's; the `cron`/`at` family is on both platforms. Each
 * would hand code to a system daemon to run later outside the sandbox, which
 * the Seatbelt profile also denies as an operation (`job-creation`).
 */
export const SCHEDULING_COMMANDS = [
  "launchctl",
  "crontab",
  "at",
  "atq",
  "atrm",
  "batch",
  "schtasks",
] as const;

/** A scheduling command's platforms, where it is not on every one. */
export const SCHEDULING_PLATFORMS: Partial<Record<string, NodeJS.Platform[]>> =
  {
    launchctl: ["darwin"],
    schtasks: ["win32"],
  };

/** What the agent hears for a scheduling command it tries to run. */
function schedulingRefusal(name: string): string {
  return `${name} doesn't run here: a job it registers would run outside the sandbox. To run work later or again, schedule a chat: \`instrument chats schedule --help\`. In a task, say in your report what should run and when, and the chat can schedule it.`;
}

/**
 * Visits the name of every simple command in a script, including the ones inside
 * loops, conditionals, function bodies and command substitutions.
 *
 * Shared because two plugins want the same traversal for opposite reasons: one
 * reads the names, the other rewrites one of them. Walking twice is cheap; two
 * copies of this recursion drifting apart is not.
 */
function forEachCommandName(
  ast: ScriptNode,
  visit: (
    name: { type: "Literal"; value: string },
    command: SimpleCommandNode,
  ) => void,
) {
  walkScript(ast);

  function walkScript(node: ScriptNode) {
    for (const stmt of node.statements) {
      walkStatement(stmt);
    }
  }

  function walkStatement(stmt: StatementNode) {
    for (const pipeline of stmt.pipelines) {
      for (const cmd of pipeline.commands) {
        walkCommand(cmd);
      }
    }
  }

  function walkCommand(node: CommandNode) {
    switch (node.type) {
      // Neither has commands in it, only words and numbers.
      case "ArithmeticCommand":
      case "ConditionalCommand": {
        break;
      }
      case "Case": {
        for (const item of node.items) {
          for (const stmt of item.body) {
            walkStatement(stmt);
          }
        }
        break;
      }
      case "CStyleFor": {
        for (const stmt of node.body) {
          walkStatement(stmt);
        }
        break;
      }
      case "For":
      case "Group":
      case "Subshell":
      case "Until":
      case "While": {
        const stmts = [
          ...("condition" in node ? node.condition : []),
          ...node.body,
        ];
        for (const stmt of stmts) {
          walkStatement(stmt);
        }
        break;
      }
      case "FunctionDef": {
        walkCommand(node.body);
        break;
      }
      case "If": {
        for (const clause of node.clauses) {
          for (const stmt of [...clause.condition, ...clause.body]) {
            walkStatement(stmt);
          }
        }
        for (const stmt of node.elseBody ?? []) {
          walkStatement(stmt);
        }
        break;
      }
      case "SimpleCommand": {
        const part = node.name?.parts[0];
        if (part?.type === "Literal") {
          visit(part, node);
        }
        for (const arg of node.args) {
          for (const p of arg.parts) {
            if (p.type === "CommandSubstitution") {
              walkScript(p.body);
            }
          }
        }
        break;
      }
    }
  }
}

/**
 * Rewrites `wait` to the `fg` command, marked so it answers as `wait`.
 *
 * `wait` is an interpreter builtin, so a custom command cannot shadow it the way
 * `jobs` and `kill` are shadowed. Left alone it exits 0 with no output, which
 * reads as "the process finished and wrote nothing" -- the one wrong answer here
 * that looks right. Nothing can legitimately reach the builtin either, since a
 * trailing `&` makes a background process rather than a shell job, and any
 * other `&` is refused, so there are never shell jobs to wait for.
 *
 * Its own plugin rather than a line inside `command-order`, because this decides
 * what runs. A rewrite that rides along inside a plugin registered to collect
 * metadata stops happening the moment that plugin is made conditional or
 * skipped, and what comes back is the builtin whose answer looks right.
 */
const waitAliasPlugin: TransformPlugin<Record<string, never>> = {
  name: "wait-alias",
  transform(context: { ast: ScriptNode; metadata: Record<string, unknown> }) {
    forEachCommandName(context.ast, (name, command) => {
      if (name.value === "wait") {
        name.value = FG_COMMAND.name;
        command.args.unshift({
          parts: [{ type: "Literal", value: WAIT_MARKER }],
          type: "Word",
        });
      }
    });
    return { ast: context.ast };
  },
};

/** Starts a walk budget over at every command the shell runs. */
function resetEachCommand(
  budget: WalkBudget,
): TransformPlugin<Record<string, never>> {
  return {
    name: "reset-walk-budget",
    transform(context: { ast: ScriptNode; metadata: Record<string, unknown> }) {
      budget.reset();
      return { ast: context.ast };
    },
  };
}

/** Records which commands a script runs, in order, for the tool's metadata. */
const commandOrderPlugin: TransformPlugin<{ commands: string[] }> = {
  name: "command-order",
  transform(context: { ast: ScriptNode; metadata: Record<string, unknown> }) {
    const seen = new Set<string>();
    const commands: string[] = [];

    forEachCommandName(context.ast, (name) => {
      if (!seen.has(name.value)) {
        seen.add(name.value);
        commands.push(name.value);
      }
    });

    return { ast: context.ast, metadata: { commands } };
  },
};

// Commands non-obvious enough to warrant a description alongside their name.
const DESCRIBED_COMMANDS: Record<string, string> = {
  curl: "Download files or fetch HTTP responses (use `-L -o <path> <url>` to download a file)",
  jq: "Parse and manipulate JSON",
  rg: RG_COMMAND.description,
  sqlite3:
    "Query and edit SQLite database files; `-box`/`-json`/`-csv -header` control output",
  xan: "Fast CSV processing, filtering, aggregation, and visualization",
  yq: "Parse and manipulate YAML (like jq but for YAML; e.g. `yq '.key' file.yaml`)",
};

/**
 * What a custom command is built from: the task, the layout of the shell
 * it runs in, which says what each folder it reaches is, what answers a
 * script's `instrument` calls, and what says whether an app's command line
 * may run.
 */
interface CustomCommandContext {
  answerScript: ChannelAnswer;
  askAppCommandGate: AskAppCommandGate;
  layout: WorkspaceFsLayout;
  chatId: ChatId;
}

interface CustomCommandDef {
  description: string;
  /** What the description adds where a script reaches `instrument`. */
  scripting?: string;
  factory: (context: CustomCommandContext) => ReturnType<typeof defineCommand>;
  // When false, the command is available (including via `which`) but omitted
  // from the agent-facing description to discourage its use.
  listInDescription: boolean;
  name: string;
  /** Where the binary exists; elsewhere the name stays unclaimed. */
  platforms?: NodeJS.Platform[];
  /** Whether this build carries what the command runs; without it the name stays unclaimed. */
  available?: () => boolean;
}

/**
 * Commands built with the session id rather than the task id. Background
 * processes are owned by the session that started them, so the commands that
 * list, wait on and stop them have to be keyed the way the registry is.
 */
const SESSION_COMMAND_DEFS: {
  description: string;
  factory: (context: SessionCommandContext) => ReturnType<typeof defineCommand>;
  name: string;
}[] = [
  {
    description: JOBS_COMMAND.description,
    factory: createJobsCommand,
    name: JOBS_COMMAND.name,
  },
  {
    description: FG_COMMAND.description,
    factory: createFgCommand,
    name: FG_COMMAND.name,
  },
  {
    description: KILL_COMMAND.description,
    factory: createKillCommand,
    name: KILL_COMMAND.name,
  },
];

const ALL_CUSTOM_COMMAND_DEFS: CustomCommandDef[] = [
  {
    description: FFMPEG_COMMAND.description,
    factory: ({ layout, chatId }) => createFfmpegCommand(chatId, layout),
    listInDescription: true,
    name: FFMPEG_COMMAND.name,
  },
  {
    description: FFPROBE_COMMAND.description,
    factory: ({ layout, chatId }) => createFfprobeCommand(chatId, layout),
    listInDescription: true,
    name: FFPROBE_COMMAND.name,
  },
  {
    description: SEVEN_ZIP_COMMAND.description,
    factory: ({ chatId }) =>
      createSevenZipCommand(chatId, SEVEN_ZIP_COMMAND.name),
    listInDescription: true,
    name: SEVEN_ZIP_COMMAND.name,
  },
  // The names 7-Zip's own programs go by; omitted from the description, as
  // `python3` is.
  ...SEVEN_ZIP_ALIASES.map(
    (name): CustomCommandDef => ({
      description: SEVEN_ZIP_COMMAND.description,
      factory: ({ chatId }) => createSevenZipCommand(chatId, name),
      listInDescription: false,
      name,
    }),
  ),
  {
    description: GIT_COMMAND.description,
    factory: createGitCommand,
    listInDescription: true,
    name: GIT_COMMAND.name,
  },
  {
    description: NODE_COMMAND.description,
    factory: ({ answerScript, chatId }) =>
      createNodeCommand(chatId, answerScript),
    listInDescription: true,
    name: NODE_COMMAND.name,
    scripting: NODE_COMMAND.scripting,
  },
  {
    description: DARKLINE_COMMAND.description,
    factory: ({ chatId }) => createDarklineCommand(chatId),
    listInDescription: true,
    name: DARKLINE_COMMAND.name,
  },
  {
    description: DOCUMENTS_COMMAND.description,
    factory: ({ layout }) => createDocumentsCommand(layout),
    listInDescription: true,
    name: DOCUMENTS_COMMAND.name,
  },
  {
    description: OFFICE_COMMAND.description,
    factory: ({ chatId }) => createOfficeCommand(chatId),
    listInDescription: true,
    name: OFFICE_COMMAND.name,
  },
  {
    description: SOFFICE_COMMAND.description,
    factory: ({ chatId }) => createSofficeCommand(chatId),
    // Named in `office`'s description.
    listInDescription: false,
    name: SOFFICE_COMMAND.name,
  },
  {
    description: SPEAK_COMMAND.description,
    factory: ({ chatId }) => createSpeakCommand(chatId),
    listInDescription: true,
    name: SPEAK_COMMAND.name,
  },
  {
    description: "Refuses AppleScript the agent writes.",
    // AppleScript the agent writes would have to run outside the sandbox to
    // reach an app, which no check of its text can make safe. By its path,
    // osascript runs inside the sandbox, where no app takes its Apple Events.
    factory: () => stubCommand("osascript", osascriptRefusal()),
    listInDescription: false,
    name: "osascript",
    platforms: ["darwin"],
  },
  // A launchd job (and the `cron`/`at` spoolers) would run later outside
  // every sandbox; `(deny job-creation)` in the Seatbelt profile is the
  // boundary, and these stubs give the agent a clear reason by the bare
  // name rather than a launchd I/O error. Run by path they meet the same
  // profile deny.
  ...SCHEDULING_COMMANDS.map(
    (name): CustomCommandDef => ({
      description: `Refuses ${name}: scheduled chats run work later.`,
      factory: () => stubCommand(name, schedulingRefusal(name)),
      listInDescription: false,
      name,
      ...(SCHEDULING_PLATFORMS[name]
        ? { platforms: SCHEDULING_PLATFORMS[name] }
        : {}),
    }),
  ),
  {
    description: PNPM_COMMAND.description,
    factory: ({ layout, chatId }) => createPnpmCommand(chatId, layout),
    listInDescription: true,
    name: PNPM_COMMAND.name,
  },
  {
    description: NPM_COMMAND.description,
    factory: ({ layout, chatId }) => createNpmCommand(chatId, layout),
    listInDescription: false,
    name: NPM_COMMAND.name,
  },
  {
    description: NPX_COMMAND.description,
    factory: ({ layout, chatId }) => createNpxCommand(chatId, layout),
    listInDescription: false,
    name: NPX_COMMAND.name,
  },
  {
    description: PNPX_COMMAND.description,
    factory: ({ layout, chatId }) => createPnpxCommand(chatId, layout),
    listInDescription: false,
    name: PNPX_COMMAND.name,
  },
  {
    description: PNX_COMMAND.description,
    factory: ({ layout, chatId }) => createPnxCommand(chatId, layout),
    listInDescription: true,
    name: PNX_COMMAND.name,
  },
  {
    description: UV_COMMAND.description,
    factory: ({ layout, chatId }) => createUvCommand(chatId, layout),
    listInDescription: true,
    name: UV_COMMAND.name,
  },
  {
    description: UVX_COMMAND.description,
    factory: ({ chatId }) => createUvxCommand(chatId),
    // `uv tool run`; omitted from the description, as `npx` is.
    listInDescription: false,
    name: UVX_COMMAND.name,
  },
  {
    description: PYTHON_COMMAND.description,
    factory: ({ answerScript, layout, chatId }) =>
      createPythonCommand(chatId, layout, answerScript),
    listInDescription: true,
    name: PYTHON_COMMAND.name,
    scripting: PYTHON_COMMAND.scripting,
  },
  {
    description: PYTHON3_COMMAND.description,
    factory: ({ answerScript, layout, chatId }) =>
      createPython3Command(chatId, layout, answerScript),
    // Alias of python; omitted from the description to avoid redundancy.
    listInDescription: false,
    name: PYTHON3_COMMAND.name,
  },
  {
    description: PIP_COMMAND.description,
    factory: ({ layout, chatId }) => createPipCommand(chatId, layout),
    listInDescription: true,
    name: PIP_COMMAND.name,
  },
  {
    description: PIP3_COMMAND.description,
    factory: ({ layout, chatId }) => createPip3Command(chatId, layout),
    // Alias of pip; omitted from the description to avoid redundancy.
    listInDescription: false,
    name: PIP3_COMMAND.name,
  },
  {
    description: VALIDATE_SKILL_COMMAND.description,
    factory: ({ layout }) => createValidateSkillCommand(layout),
    listInDescription: true,
    name: VALIDATE_SKILL_COMMAND.name,
  },
];

/**
 * The program each of our commands runs, which `type`, `command -v`, `hash`
 * and `which` name it by. A command not listed runs inside the shell, or
 * runs a program only as part of what it does (`pip` is `uv pip`, `npx` is
 * `pnpm dlx`), and is described as a shell builtin.
 */
const COMMAND_PROGRAMS: Record<string, (chatId: ChatId) => string | undefined> =
  {
    [AGENT_BROWSER_COMMAND.name]: agentBrowserPath,
    [DARKLINE_COMMAND.name]: () => DARKLINE_PATH,
    [FFMPEG_COMMAND.name]: () => FFMPEG_PATH,
    [FFPROBE_COMMAND.name]: () => FFPROBE_PATH,
    [GIT_COMMAND.name]: () => gitBinaryPath(),
    [NODE_COMMAND.name]: () => appExecPath(),
    [PNPM_COMMAND.name]: () => workspacePlaces().pnpmBinPath,
    [PYTHON_COMMAND.name]: pythonProgram,
    [PYTHON3_COMMAND.name]: pythonProgram,
    [RG_COMMAND.name]: () => RG_DISK_PATH,
    [SOFFICE_COMMAND.name]: () => downloadedOffice()?.soffice,
    ...Object.fromEntries(
      [SEVEN_ZIP_COMMAND.name, ...SEVEN_ZIP_ALIASES].map((name) => [
        name,
        () => SEVEN_ZIP_PATH,
      ]),
    ),
    [UV_COMMAND.name]: () => getUvBinPath(),
  };

/**
 * The interpreter `python` runs in the work folder: its virtualenv's, or the
 * managed Python's own.
 */
function pythonProgram(chatId: ChatId): string | undefined {
  const venv = nearestVenv(chatId, workDir(chatId));
  return venv ? venvPython(venv) : foundManagedPython();
}

/**
 * Our commands that run a program the app ships: those `COMMAND_PROGRAMS`
 * names, and the ones that run one of them for what they do.
 */
const BUNDLED_PROGRAM_COMMANDS: ReadonlySet<string> = new Set([
  ...Object.keys(COMMAND_PROGRAMS),
  NPM_COMMAND.name,
  NPX_COMMAND.name,
  PIP_COMMAND.name,
  PIP3_COMMAND.name,
  PNPX_COMMAND.name,
  PNX_COMMAND.name,
  UVX_COMMAND.name,
]);

/**
 * `command`, recording each run on the bash call's record (`command-runs.ts`)
 * as `source` unless what it does says more: the program it starts, or the
 * builtin it hands the call to.
 */
function recordingRuns(command: Command, source: CommandRun["source"]) {
  return {
    ...command,
    execute: (...[args, ctx]: Parameters<Command["execute"]>) =>
      runDispatched(command.name, source, () => command.execute(args, ctx)),
  } satisfies Command;
}

/** The program one of our commands runs, in the shell's spelling. */
function commandProgram(chatId: ChatId, name: string): string | undefined {
  let program: string | undefined;
  // A text command uutils or the system answers is described by that program.
  const route = nativeTextRoutes().find((each) => each.name === name);
  try {
    program = route ? routeProgram(route) : COMMAND_PROGRAMS[name]?.(chatId);
  } catch {
    // A program this platform cannot carry (dugite's git elsewhere) runs
    // nothing, so there is nothing to name.
    return undefined;
  }
  return program !== undefined && path.isAbsolute(program)
    ? shellPath(program)
    : undefined;
}

/** The custom commands this platform has, read per call so a test can pin one. */
function customCommandDefs(): CustomCommandDef[] {
  return ALL_CUSTOM_COMMAND_DEFS.filter(
    (cmd) =>
      (cmd.platforms?.includes(process.platform) ?? true) &&
      (cmd.available?.() ?? true),
  );
}

export interface BashEnvOptions {
  folders?: Record<string, MountedFolder.Type>;
  /**
   * Whose shell this is. The chat's own conversation's gets the chat's own
   * commands (`task`, `chat`, `memory`, `tab`) and the apps' folders; a
   * task's, the default, gets neither.
   */
  role?: "chat" | "task";
  /**
   * The `bash` call this shell runs, so a fork it starts leaves that call out
   * of what it inherits.
   */
  callPartId?: StoreId.Part;
  remainingYieldMs?: () => number;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  chatId: ChatId;
  /**
   * The folder of the skill the session loaded last, on the host, which the
   * shell names `INSTRUMENT_SKILL_DIR` (`lastLoadedSkillDir`).
   */
  loadedSkillDir?: string;
  /**
   * The canonical id of the model the call answers to, whose verdict the
   * session recorded says whether a rollover boundary binds.
   */
  model?: string;
}

/**
 * What callers of `createBashEnv` get, wherever the interpreter runs. A
 * shell in a process of its own writes output too large to send whole to
 * `spillTo` (`spillLargeOutput`); one on the calling thread ignores it.
 */
export interface BashRunner {
  exec(
    command: string,
    options?: ExecOptions & { spillTo?: string },
  ): Promise<ShellExecResult>;
}

/**
 * The chat's own commands, listed in every shell's description: it is the
 * same in a fork, which keeps the tool definitions the provider cache is
 * keyed on the same as the chat's. Each description says which of its forms
 * are the chat's alone, and a task's shell refuses those.
 */
const CHAT_COMMAND_LINES = [
  `  ${TASK_COMMAND.name} - ${TASK_COMMAND.description}`,
  `  ${MEMORY_COMMAND.name} - ${MEMORY_COMMAND.description}`,
  `  ${WINDOW_COMMAND.name} - ${WINDOW_COMMAND.description}`,
  `  ${CHATS_COMMAND.name} - ${CHATS_COMMAND.description}`,
  `  ${PROJECTS_COMMAND.name} - ${PROJECTS_COMMAND.description}`,
  `  ${BOOKMARKS_COMMAND.name} - ${BOOKMARKS_COMMAND.description}`,
  `  ${SETTINGS_COMMAND.name} - ${SETTINGS_COMMAND.description}`,
];

/**
 * The commands the bash tool's description lists: the shell's builtins and
 * the GNU text commands the build's uutils add on every platform. The same
 * on every computer a build runs on, since a tool definition is part of the
 * prefix a provider caches; what one computer adds is in
 * {@link computerCommandsText}.
 */
function describedCommandNames(): string[] {
  return [
    ...new Set([...getCommandNames(), ...bundledTextRouteNames()]),
  ].filter((name) => !BROKEN_COMMANDS.has(name));
}

/**
 * What this computer's shell has beyond the bash tool's description: the
 * commands only its platform, or a program of its own, answers (`ps`, `top`,
 * `tasklist`), `instrument printers` where this computer prints,
 * `instrument location` where the app can look the place up, and
 * `instrument maps` on a Mac. Told
 * in the session's system information and in a note when it changes, so
 * the tool definition stays the same on every computer.
 * Empty when there are none.
 */
export function computerCommandsText(services: AvailabilityServices): string {
  const listed = new Set(describedCommandNames());
  const added = [
    ...new Set(
      nativeTextRoutes()
        .map((route) => route.name)
        .filter((name) => !listed.has(name)),
    ),
  ].sort();
  return [
    added.length > 0
      ? `Your shell on this computer also has ${added.map((name) => `\`${name}\``).join(", ")}.`
      : "",
    unavailableReason(printersList, "chat", services) === undefined
      ? PRINTERS_COMMAND.computerLine
      : "",
    unavailableReason(locationGet, "chat", services) === undefined
      ? LOCATION_COMMAND.computerLine
      : "",
    unavailableReason(mapsSearch, "chat", services) === undefined
      ? MAPS_COMMAND.computerLine
      : "",
    unavailableReason(picturesSort, "chat", services) === undefined
      ? PICTURES_COMMAND.computerLine
      : "",
    SCHEDULED_CHATS_LINE,
    unavailableReason(computersList, "chat", services) === undefined
      ? COMPUTERS_COMMAND.computerLine
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function createBashDescription() {
  const allowedCommandNames = describedCommandNames();

  const described = Object.entries(DESCRIBED_COMMANDS)
    .filter(([name]) => allowedCommandNames.includes(name))
    .map(([name, description]) => `  ${name} - ${description}`);

  const customLines = [
    `  ${AGENT_BROWSER_COMMAND.name} - ${agentBrowserCommandDescription()}`,
    // Every computer's: a command one platform or build lacks is never listed.
    ...ALL_CUSTOM_COMMAND_DEFS.filter(
      (cmd) =>
        cmd.listInDescription &&
        cmd.platforms === undefined &&
        cmd.available === undefined,
    ).map(
      (cmd) =>
        `  ${cmd.name} - ${cmd.description}${cmd.scripting && scriptSurfaceOpen() ? ` ${cmd.scripting}` : ""}`,
    ),
    ...SESSION_COMMAND_DEFS.map((cmd) => `  ${cmd.name} - ${cmd.description}`),
    ...CHAT_COMMAND_LINES,
  ];

  const specializedCommands = [...described, ...customLines].join("\n");

  return dedent`
    Execute bash commands in your work folder.

    Files are at their real paths on the user's computer: a change in their folders lands on their real files at once, so \`rm\` there is permanent. "Operation not permitted" says why and what to do.

    Each call starts fresh in your work folder (\`$${FOLDER_VARIABLES.work}\`): env vars, functions and cwd do not carry over, so run elsewhere with \`cd subdir && ...\` in one call. Throwaway files go in \`$TMPDIR\` (\`mktemp\`).

    There is no terminal: a command waiting at a prompt waits forever, so pass \`-y\`, \`--yes\` or \`--no-input\`.

    \`${PYTHON_COMMAND.name}\` (alias \`${PYTHON3_COMMAND.name}\`) and \`${NODE_COMMAND.name}\` are real programs; packages come from \`${PIP_COMMAND.name}\`/\`uv\` and \`${PNPM_COMMAND.name}\`, or \`${NPM_COMMAND.name}\` in a project that has a \`package-lock.json\`. When a command is missing, a short script usually does the job; don't keep probing for equivalents.

    A command that outlives \`yieldMs\`, or a call ending in \`&\` (\`pnpm dev &\`; \`&\` anywhere else is refused), keeps running in the background and returns its id for \`${JOBS_COMMAND.name}\`, \`${FG_COMMAND.name}\` (or \`wait\`) and \`${KILL_COMMAND.name}\`. One that ends on its own after your turn wakes you, and costs nothing while it runs. So when the user wants to hear once something outside you happens (a deploy lands, a page or file changes, a build finishes), end the call with a command that exits when it happens, as in \`until curl -s <url> | grep -q <text>; do sleep 30; done &\`, end your turn saying what you're waiting for, and act when woken. A wait held inside a call keeps the chat busy, and a single check leaves the user to ask again.

    \`curl\` also reaches \`localhost\`, \`192.168.x.x\` and \`name.local\` hosts. Give a server you start an explicit port.

    Use the \`${TOOL_NAMES.readFile}\`, \`${TOOL_NAMES.editFile}\` and \`${TOOL_NAMES.writeFile}\` tools rather than \`cat\`/\`head\`/\`tail\`, \`sed\`/\`awk\` or redirects.
    Search with \`rg\`, the real ripgrep (there is no search tool; prefer it to \`grep\`): \`rg -n 'pattern'\`, \`-C 3\`, \`-l\`; files by name with \`rg --files -g '*.ts'\` (\`--iglob\` ignores case).
    Inspect media with \`${FFPROBE_COMMAND.name} -v error -show_format -show_streams -of json <path>\`, not \`file\`.
    A heredoc's pipe or redirect goes on the \`<<EOF\` line: \`cmd <<'EOF' | jq\`.
    \`<command> --help\` (\`instrument <command> help\`) gives a command's full usage.

    Available commands: the coreutils in their GNU spellings, GNU \`awk\` and \`sed\`, \`bash\`, \`column\`, \`diff\`, \`file\`, \`find\`, \`grep\`, \`gzip\`, \`html-to-markdown\`, \`rev\`, \`strings\`, \`tar\`, \`time\`, \`tree\` and \`xargs\`.

    Any other program on the computer's PATH runs too, under the same rules; \`which <name>\` finds it. The specialized commands are the app's own builds, run by bare name and on PATH inside \`${NODE_COMMAND.name}\` and \`${PYTHON_COMMAND.name}\` scripts too.

    Specialized commands:
    ${specializedCommands}
  `.trim();
}

/**
 * The folders the agent works with, by the names the shell gives them:
 * every chat's records (none for the window), its work
 * folder, the user's Files folder, the folder of the project the chat is
 * filed under, the folder of the skill it loaded last,
 * where it has loaded one, and the workspace's own skills, in the shell's
 * spelling.
 */
function folderVariables(
  layout: WorkspaceFsLayout,
  loadedSkillDir: string | undefined,
  projectFolder: string | undefined,
): Record<string, string> {
  return {
    ...(layout.chats && { [FOLDER_VARIABLES.chats]: layout.chats.shellRoot }),
    [FOLDER_VARIABLES.files]: shellPath(filesFolderPath()),
    ...(projectFolder !== undefined && {
      [FOLDER_VARIABLES.project]: shellPath(projectFolder),
    }),
    ...(loadedSkillDir !== undefined && {
      [FOLDER_VARIABLES.skill]: shellPath(loadedSkillDir),
    }),
    [FOLDER_VARIABLES.work]: layout.chat.shellRoot,
    [FOLDER_VARIABLES.workspaceSkills]: shellPath(getWorkspaceSkillsDir()),
  };
}

/**
 * Commands that act on state only the host's thread holds: the background
 * process registry, the task store and its events, the browser, and app
 * credentials. When the interpreter runs in the shell's process, these are
 * stand-ins that send the call back to the host's thread; every other
 * command runs where the interpreter does.
 */
const MAIN_THREAD_COMMANDS: ReadonlySet<string> = new Set([
  AGENT_BROWSER_COMMAND.name,
  FG_COMMAND.name,
  INSTRUMENT_COMMAND.name,
  JOBS_COMMAND.name,
  KILL_COMMAND.name,
]);

/**
 * The agent's shell: in the bash worker when the host set one up (see
 * `bashWorkerEnabled`), otherwise on this thread.
 */
export async function createBashEnv(
  options: BashEnvOptions,
): Promise<BashRunner> {
  // Every program the agent runs is found on this PATH, so the first command
  // after launch waits for the login shell's.
  await shellPathReady();
  return bashWorkerEnabled()
    ? createRemoteBash(options, () => createLocalBashEnv(options))
    : await createLocalBashEnv(options);
}

/** A shell on the host's thread, whose commands run there on the services. */
interface HostShell {
  /** Answers what a script's `instrument` asks, where not the services' own. */
  answerScript?: ChannelAnswer;
  askAppCommandGate?: undefined;
  /** Read already, for a shell built from another's options. */
  projects?: ShellProjects;
  services: WorkspaceServices;
  standIn?: undefined;
}

/** A shell in the bash worker, which has none of the services. */
interface WorkerShell {
  /** Answers what a script's `instrument` asks on the main thread, where credentials are. */
  answerScript: ChannelAnswer;
  /** Asks the host, whose apps say whether a command line of one may run. */
  askAppCommandGate: AskAppCommandGate;
  /** The projects as main read them: the worker has no projects store. */
  projects: ShellProjects;
  services?: undefined;
  /** Stands in for each of `MAIN_THREAD_COMMANDS`. */
  standIn: (name: string) => Command;
}

export async function createLocalBashEnv({
  folders,
  callPartId,
  loadedSkillDir,
  role = "task",
  // Defaulted so the callers that never wait -- skill validation, tests, the
  // sandbox script -- do not have to describe a yield window they do not have.
  remainingYieldMs = () => Number.POSITIVE_INFINITY,
  sessionId,
  standIn,
  chatId,
  model,
  answerScript,
  askAppCommandGate: askHost,
  projects: given,
  services,
}: Omit<BashEnvOptions, "services"> & (HostShell | WorkerShell)) {
  const projects = given ?? (await shellProjects(chatId));
  // Read as they stand when the shell is made, which is once per bash call.
  const rules = await chatRules({
    chatId,
    folders,
    partId: callPartId,
    sessionId,
  });
  // What the shell mounts, held to the chat's rules. rg, du, agent-browser
  // and the output a promoted command streams all take it from here.
  const layout = roleLayout({ chatId, folders, role, rules });
  // What one exec changed of a file the chat had not written before is told
  // to the agent after its output, as the refusals it heard are.
  const changedNotes = new Set<string>();
  // Refusals heard during one exec are told to the agent after its output.
  const { fs, homeWalkBudget, listings, refusals } = await shellFs(layout, {
    ...(chatId !== WINDOW_ID && {
      grantMade: (folder: string) => grantMadeFolder({ chatId, path: folder }),
    }),
    // A session's writes keep what they replace for its turn's Undo; on the
    // shell's own thread, `keepOriginal` hands them to the main one.
    keep: async (before: Parameters<KeepOriginal>[0]) => {
      const answer = await keepOriginal({ ...before, chatId, sessionId });
      if (answer.note !== undefined) {
        changedNotes.add(answer.note);
      }
      return answer;
    },
    projectFolders: projects.folders,
  });

  // Read here because a running script blocks the variables `os.tmpdir()`
  // reads on Windows.
  const substitutionDirPrefix = path.join(
    os.tmpdir(),
    "instrument-substitution-",
  );

  const allowedCommands = [
    ...getCommandNames(),
    ...getNetworkCommandNames(),
  ].filter((name) => !BROKEN_COMMANDS.has(name)) as CommandName[];

  // The bash call as every capability call it makes sees it: the folders a
  // file handed to an app is held to, the part a card it raises names, and
  // the role, which each capability's `where.roles` is checked against. That
  // is what sets the chat's shell apart from a task's: a task's `memory` and
  // `window` only read, and its `task` has nothing. Putting a thing on the
  // user's screen is the chat's `window`: a task's reply is read by the chat,
  // and a pane of the task's own has nobody looking.
  // A script's `agent-browser` runs in a second shell of the same options,
  // built at the first one, as the bash worker's commands of the main thread
  // do: this one is in the middle of the script's own command.
  let browserShell: Promise<BashRunner> | undefined;
  const scopeOf = (hostServices: WorkspaceServices): CapabilityScope => ({
    chatId,
    layout,
    ...(model === undefined ? {} : { model }),
    ...(callPartId === undefined ? {} : { partId: callPartId }),
    remainingYieldMs,
    role,
    runBrowser: browserThrough(
      () =>
        (browserShell ??= createLocalBashEnv({
          callPartId,
          chatId,
          folders,
          loadedSkillDir,
          model,
          projects,
          remainingYieldMs,
          role,
          services: hostServices,
          sessionId,
        })),
    ),
    services: hostServices,
    sessionId,
  });
  const askAppCommandGate: AskAppCommandGate =
    services === undefined
      ? askHost
      : (name) => appCommandGate(services.apps, name);
  const nativeCommands = customCommandDefs().map((cmd) =>
    cmd.factory({
      answerScript:
        services === undefined
          ? answerScript
          : (answerScript ?? answerChannel(scopeOf(services))),
      askAppCommandGate,
      chatId,
      layout,
    }),
  );
  const instrumentCommandOf = (hostServices: WorkspaceServices) => {
    const scope = scopeOf(hostServices);
    return createInstrumentCommand({
      subcommands: [
        { ...ACTIVITY_COMMAND, command: createActivityCommand(scope) },
        {
          ...APP_COMMAND,
          command: createAppCommand(scope),
        },
        { ...BOOKMARKS_COMMAND, command: createBookmarksCommand(scope) },
        { ...LOCATION_COMMAND, command: createLocationCommand(scope) },
        { ...MAPS_COMMAND, command: createMapsCommand(scope) },
        { ...PICTURES_COMMAND, command: createPicturesCommand(scope) },
        { ...SETTINGS_COMMAND, command: createSettingsCommand(scope) },
        { ...MESSAGE_COMMAND, command: createMessageCommand(scope) },
        { ...QUESTION_COMMAND, command: createQuestionCommand(scope) },
        { ...CHATS_COMMAND, command: createChatsCommand(scope) },
        { ...PROJECTS_COMMAND, command: createProjectsCommand(scope) },
        {
          ...MEMORY_COMMAND,
          command: createMemoryCommand(scope),
        },
        {
          ...WINDOW_COMMAND,
          command: createWindowCommand(scope),
        },
        { ...PRINTERS_COMMAND, command: createPrintersCommand(scope) },
        { ...COMPUTERS_COMMAND, command: createComputersCommand(scope) },
        { ...TASK_COMMAND, command: createTaskCommand(scope) },
      ]
        // A command with nothing this role may run (a task's `computers`) is left
        // out of the listing, and says why when it is called anyway.
        .map((each) => ({
          ...each,
          listed: commandRefusal(each.word, role, hostServices) === undefined,
        }))
        .toSorted((a, b) => a.word.localeCompare(b.word)),
    });
  };
  // One of `MAIN_THREAD_COMMANDS`: itself where the services are, a stand-in
  // in the bash worker.
  const mainThreadCommand = (
    name: string,
    create: (services: WorkspaceServices) => Command,
  ) => (services === undefined ? standIn(name) : create(services));
  const routes = nativeTextRoutes();
  const runSource = (name: string): CommandRun["source"] => {
    const route = routes.find((each) => each.name === name);
    if (route) {
      return routeSource(route);
    }
    if (SCRIPT_SHELLS.some((shell) => shell === name)) {
      return "path";
    }
    return BUNDLED_PROGRAM_COMMANDS.has(name) ? "bundled" : "instrument";
  };
  const resolvePathProgram = createPathProgramResolver({
    askAppCommandGate,
    asker: layout.rules.asker,
    chatId,
  });
  const bash = new Bash({
    commands: allowedCommands,
    customCommands: [
      // The tabs the chat or task holds, opening its own behind whatever the
      // user has up.
      mainThreadCommand(AGENT_BROWSER_COMMAND.name, (hostServices) =>
        createAgentBrowserCommand({
          callPartId,
          chatId,
          layout,
          role,
          services: hostServices,
          sessionId,
        }),
      ),
      // Registered after the bundled commands, which is what lets it shadow
      // just-bash's own `rg`. The built-in is a TypeScript reimplementation;
      // the real binary is orders of magnitude faster on a large tree and does
      // not carry its `(?i)` and root-level-glob bugs.
      createRgCommand({ layout, chatId }),
      createDuCommand({ layout }),
      // `bash script.sh`: the computer's own shell for the person's scripts,
      // just-bash for the agent's.
      ...SCRIPT_SHELLS.map((name) =>
        createScriptShellCommand(name, { layout, resolvePathProgram }),
      ),
      // After the bundled commands, so the uutils programs shadow the
      // builtins they answer for.
      ...routes.map((route) =>
        createNativeTextCommand(route, { chatId, layout }),
      ),
      mainThreadCommand(INSTRUMENT_COMMAND.name, instrumentCommandOf),
      ...nativeCommands,
      // After the bundled commands so these shadow just-bash's own `kill` and
      // `wait`, which act on host pids this sandbox deliberately cannot name.
      ...SESSION_COMMAND_DEFS.map((cmd) =>
        mainThreadCommand(cmd.name, () =>
          cmd.factory({ remainingYieldMs, sessionId }),
        ),
      ),
      createWhichCommand(chatId),
    ].map((command) =>
      // A stand-in's run is recorded on the main thread, where it runs.
      standIn && MAIN_THREAD_COMMANDS.has(command.name)
        ? command
        : recordingRuns(command, runSource(command.name)),
    ),
    cwd: layout.chat.shellRoot,
    executionLimits: {
      maxArrayElements: SANDBOX_MAX_RECORDS,
      maxAwkIterations: SANDBOX_MAX_RECORDS,
      maxCommandCount: SANDBOX_MAX_COMMANDS,
      // How long a command that `timeout` or a stop ends has to finish. One
      // that runs past it takes the whole script with it, what it printed
      // included, so it covers a program that has to be killed.
      maxExtensionCleanupTimeMs: TREE_STOP_MS + ms("1 second"),
      maxLoopIterations: SANDBOX_MAX_COMMANDS,
      maxOutputSize: SANDBOX_MAX_BYTES,
      maxQueryElements: SANDBOX_MAX_RECORDS,
      maxSedIterations: SANDBOX_MAX_RECORDS,
      maxStringLength: SANDBOX_MAX_BYTES,
      maxTraversalEntries: SANDBOX_MAX_TRAVERSAL,
      maxTraversalWork: SANDBOX_MAX_TRAVERSAL,
    },
    // What the builtin `curl` reaches where the computer has none of its own: every address the
    // native programs can, the local network and loopback included. The workspace server on
    // loopback needs a per-launch key the sandbox never sees, so reaching it gets a 401 and
    // nothing more.
    network: {
      dangerouslyAllowFullInternetAccess: true,
      // Defaults to on when NODE_ENV is production.
      denyPrivateRanges: false,
      maxResponseSize: SANDBOX_MAX_BYTES,
    },
    // The shell's own PATH names no folder it mounts. The host's PATH is
    // searched only once the shell's commands pass on a name
    // (`resolveExternalCommand`), and the native commands get it from
    // resolveCommandContext and the shims themselves.
    env: {
      // The home the rules hold, so `~` in the shell is the folder its
      // native commands call home, rather than just-bash's default of `/`.
      HOME: shellPath(rules.home),
      [CHAT_VARIABLE]: chatId,
      ...folderVariables(layout, loadedSkillDir, projects.filedFolder),
      NO_COLOR: "1",
      PATH: SHELL_PATH,
      // The system's temp folder, which every program it runs gets too.
      TEMP: shellPath(os.tmpdir()),
      TMP: shellPath(os.tmpdir()),
      TMPDIR: shellPath(os.tmpdir()),
      TZ: Intl.DateTimeFormat().resolvedOptions().timeZone,
      USER: os.userInfo().username,
    },
    fs,
    // `jq . <(…)` hands a program on this computer a path to open, so what is
    // behind it is a file on the disk, in a folder only this account reads.
    makeProcessSubstitutionDir: async () =>
      shellPath(await mkdtemp(substitutionDirPrefix)),
    // The shell's filesystem is the real disk, so each of our commands is
    // described by the program it runs, or as part of the shell.
    // The shell asks this as each of our commands and its builtins starts,
    // so a folder the command lists first is the one it was asked for.
    registeredCommandPath: (name) => {
      listings.count = 0;
      return commandProgram(chatId, name);
    },
    // A name no builtin or command of ours answers runs the program by that
    // name on the computer's PATH, as a native command.
    resolveExternalCommand: async (name, context) => {
      const found = await resolvePathProgram(name, context);
      return (
        found && { ...found, command: recordingRuns(found.command, "path") }
      );
    },
    // One of our commands records its own runs; just-bash's own are told
    // here, as nothing else sees them start. What bash itself implements
    // (`echo`, `printf`) is part of the shell rather than a command it ran.
    onCommandStart: (name, { bundled, shellBuiltin }) => {
      if (bundled && !shellBuiltin) {
        recordCommandRun({ name, source: "builtin" });
      }
    },
    // A redirect into a folder that does not exist fails, as in bash, rather
    // than making the folder on the disk, and so do `touch`, `tee`, `cp` and
    // `mv`.
    commandsCreateDirectories: false,
    redirectCreatesDirectories: false,
  });

  // Order matters: the alias runs first so the recorded command list names
  // what actually ran rather than what was typed.
  bash.registerTransformPlugin(waitAliasPlugin);
  bash.registerTransformPlugin(commandOrderPlugin);
  bash.registerTransformPlugin(resetEachCommand(homeWalkBudget));

  // Every native command this shell spawns is held to the same rules, and
  // reaches the services an app's work runs in only once the app is allowed.
  const reach = {
    ...nativeReachFor(layout.rules, layout),
    closedServices:
      process.platform === "darwin"
        ? await closedAppServices(chatId, async (server) => {
            const gate = await askAppCommandGate(server);
            return gate !== undefined && "connectedAs" in gate;
          })
        : undefined,
  };
  const exec = bash.exec.bind(bash);
  bash.exec = async (...execArgs) => {
    refusals.clear();
    changedNotes.clear();
    // What the person's skills, apps, projects and memories are before the
    // call, so what a program it runs changes there is seen: a program writes
    // to the disk directly, where the shell's own commands are recorded as
    // they write (`setup-changes.ts`).
    const setupSince = Date.now();
    const setupBefore = await snapshotSetup(projects.folders);
    const startedAt = new Date();
    // What Seatbelt refuses a native program is reported to the system log,
    // not to the program in words it passes on, so the call hears the log.
    const programRefusals =
      seatbeltAvailable() && (await hearSeatbeltRefusals(settleCommand))
        ? new SeatbeltRefusals()
        : undefined;
    let result: Awaited<ReturnType<typeof exec>>;
    try {
      const run = () => withNativeReach(reach, () => exec(...execArgs));
      result = await (programRefusals
        ? withSeatbeltRefusals(programRefusals, run)
        : run());
      if (
        result.exitCode !== 0 ||
        failedHeldPrograms().length > 0 ||
        ranDefaults()
      ) {
        await programRefusals?.settle(settleCommand);
      }
    } catch (error) {
      // An error that escapes the shell ends the whole call; what the rules
      // said still goes with it.
      if (refusals.size > 0 && error instanceof Error) {
        error.message = `${error.message}\n${[...refusals].join("\n")}`;
      }
      throw error;
    } finally {
      programRefusals?.close();
      await recordProgramSetupChanges(
        setupBefore,
        setupSince,
        projects.folders,
      );
    }
    // A program's refusals are told only when it failed, or the call did: one
    // that succeeded got past them on its own, as a program does looking for
    // optional settings. A script goes on after a failure, so a call can end
    // well with a failed program in it (`git commit; git log`). What Seatbelt's
    // log reported, and what the call's output names, since the log can drop a
    // report and bubblewrap reports nothing (a closed folder is missing to the
    // program); a note the output already has is not said again. A program that
    // ended well while its output names a path the log reported refused did not
    // get past it: it passed on the error of something it ran (a script around
    // `git commit`).
    const failedPrograms = failedHeldPrograms();
    const heldBySandbox =
      failedPrograms.length > 0 ||
      (result.exitCode !== 0 &&
        (programRefusals?.ranTagged === true ||
          (currentCommandRuns()?.rows() ?? []).some(isHeld)));
    if (heldBySandbox) {
      const errors = `${result.joinedStderr ?? ""}${result.stderr}`;
      const refused =
        programRefusals?.refused(
          result.exitCode === 0 ? failedPrograms : undefined,
        ) ?? [];
      for (const note of seatbeltRefusalNotes(
        [...refused, ...pathsNamedIn(errors)],
        layout.rules,
        shellPath,
      )) {
        if (!errors.includes(note)) {
          refusals.add(note);
        }
      }
    }
    if (result.exitCode === 0) {
      const printed = `${result.stdout}${result.joinedStderr ?? ""}${result.stderr}`;
      const passedOn = (programRefusals?.refused() ?? []).filter((refusal) =>
        printed.includes(refusal.path),
      );
      for (const note of seatbeltRefusalNotes(
        passedOn,
        layout.rules,
        shellPath,
      )) {
        if (!printed.includes(note)) {
          refusals.add(note);
        }
      }
    }
    // `defaults import` ends well though its change was refused, so what
    // `defaults` was refused is told however it ended.
    const preferenceNote = await preferenceRefusalNote(
      programRefusals?.refused([
        ...(ranDefaults() ? [DEFAULTS_PROGRAM] : []),
        ...failedPrograms,
      ]) ?? [],
      chatId,
      layout.rules.asker,
    );
    if (preferenceNote !== undefined) {
      refusals.add(preferenceNote);
    }
    // A write Windows' ransomware protection blocked fails as a missing
    // file, whatever wrote it: a call that failed while it blocks is asked
    // of Defender's own log for a block of one of its programs.
    if (result.exitCode !== 0 && (await protectionBlocks())) {
      const ran = (currentCommandRuns()?.rows() ?? []).flatMap((run) =>
        run.program === undefined ? [] : [run.program],
      );
      const blocks = await awaitOurBlocks({
        ran,
        runtimeDir: workspacePlaces().runtimeDir,
        since: startedAt,
      });
      if (blocks.length > 0) {
        refusals.add(
          await reportBlocks(
            blocks,
            layout.rules.asker && {
              ...layout.rules.asker,
              signal: execArgs[1]?.signal,
            },
            shellPath,
          ),
        );
      }
    }
    if (refusals.size === 0 && changedNotes.size === 0) {
      return result;
    }
    const notes = [...refusals, ...changedNotes].join("\n");
    const stderr =
      result.stderr === "" || result.stderr.endsWith("\n")
        ? result.stderr
        : `${result.stderr}\n`;
    return { ...result, stderr: `${stderr}${notes}\n` };
  };

  return bash;
}

/** The Mac's own program for reading and changing preferences. */
const DEFAULTS_PROGRAM = "/usr/bin/defaults";

/** Whether the calling bash call ran `defaults`. */
function ranDefaults(): boolean {
  return (currentCommandRuns()?.rows() ?? []).some(
    ({ program }) => program === DEFAULTS_PROGRAM,
  );
}

/** Whether a sandbox that refuses files held a run's program. */
function isHeld(run: CommandRun): boolean {
  return run.sandbox === "seatbelt" || run.sandbox === "bwrap";
}

/** The programs a sandbox held that failed in the calling bash call. */
function failedHeldPrograms(): string[] {
  return (currentCommandRuns()?.rows() ?? []).flatMap((run) =>
    isHeld(run) && runFailed(run) && run.program !== undefined
      ? [run.program]
      : [],
  );
}

/**
 * What a call's programs changed in the person's setup, compared against
 * before the call, recorded for the turn that ran it. Only when a program ran:
 * the shell's own commands are recorded as they write, and a call that ran
 * none credits the turn with nothing it did not record. A change that landed
 * while the program ran is the program's as far as anyone can tell, unless
 * another chat's turn wrote it itself since `since` (`recordSetupTouch`); one
 * another chat's program made in the same moment is told to both chats.
 */
async function recordProgramSetupChanges(
  before: SetupSnapshot,
  since: number,
  projectFolders: ReadonlyMap<string, string>,
) {
  const runs = currentCommandRuns()?.rows();
  const ranProgram =
    runs === undefined ||
    runs.some((run) => run.program !== undefined && run.source !== "builtin");
  if (!ranProgram) {
    return;
  }
  for (const touch of setupTouchesBetween(
    before,
    await snapshotSetup(projectFolders),
  )) {
    recordSetupTouch({ ...touch, seenSince: since });
  }
}
