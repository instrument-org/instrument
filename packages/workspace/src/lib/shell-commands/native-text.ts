import { grepPaths, leavesAPath, skippablePaths } from "./skippable-paths";
import { type Command, type CommandContext, getCommandNames } from "just-bash";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  rmSync,
  statSync,
} from "node:fs";
import os from "node:os";
import nodePath from "node:path";

import { type ChatId } from "../../schemas/chat-id";
import { DATA_TOOLS_DIR } from "../data-tools";
import { shellSpelledOutput } from "../filter-shell-output";
import { shellPathWithin } from "../host-path";
import { inheritedEnv } from "../native-env";
import { macosRefusedNote } from "../permissions/macos";
import { reachOf } from "../permissions/rules";
import { ruleRefusal } from "../permissions/rules-fs";
import { runtimeLayout } from "../runtime-dir";
import { workspacePlaces } from "../workspace-places";
import {
  hostPathOf,
  otherFolders,
  outsideFolderRefusal,
  type ReachedPath,
  reachedPath,
  resolveHostPath,
  shellPath,
  shellPathOfHostSpelling,
  walkOp,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import {
  recordBuiltinAnswered,
  recordRefusals,
  recordUsedPath,
} from "./command-runs";
import { binaryStdout, mapStreams, shimOutput, wasKilled } from "./exec-shim";
import {
  curlProgramArgs,
  curlProxyEnv,
  curlReads,
  curlWrites,
} from "./curl-args";
import { awkProgramArgs, awkReads, awkUnwritten, awkWrites } from "./awk-args";
import { createInPlaceCopies } from "./in-place-copies";
import { jqReads } from "./jq-args";
// oxlint-disable-next-line studio/native-command-helper -- for calls that edit files in place or print a path, which read no pipe of any size
import { defineNativeCommand, programRunner } from "./pipe-stage";
import {
  gnuSedArgs,
  sedEdits,
  sedProgramArgs,
  sedReads,
  sedUnwritten,
  sedWrites,
} from "./sed-args";
import {
  sqlite3ProgramArgs,
  sqlite3Reads,
  sqlite3Unwritten,
} from "./sqlite3-args";
import { tarProgramArgs, tarWrites, tarWritesStdout } from "./tar-args";
import {
  classifyProcessList,
  type ProcessLister,
  systemOwned,
} from "./unsandboxed-process-list";
import { classifyLog, type LogCall } from "./unsandboxed-log";
import { sedArgsOutside } from "./unsandboxed-sed";
import { classifyUnsandboxed, type TierBFixup } from "./unsandboxed-uutils";
import { unsandboxedEnv } from "./unsandboxed-uutils-env";
import { bundledBinaryReviewed } from "./unsandboxed-uutils-integrity";
import { openOperandForStdin } from "./unsandboxed-uutils-operand";
import { hostPathArgs, resolveCommandContext, subprocessStdin } from "./utils";

/** The bundled uutils binaries, by their base name. */
type UutilsBinary = "coreutils" | "diffutils" | "find" | "grep" | "xargs";

/** The programs of their own project the build bundles, by their base name. */
const DATA_TOOLS = ["gawk", "jq", "sed", "sqlite3"] as const;
type DataTool = (typeof DATA_TOOLS)[number];

/** What a route's hooks may ask about the paths in its arguments. */
interface RoutePaths {
  /** Where an operand really is, when the chat may read it there. */
  reached: (arg: string) => ReachedPath | undefined;
  /** What the rules say to writing there, or undefined where they allow it. */
  writeRefusal: (arg: string) => string | undefined;
}

/**
 * A command the build's own program or the computer's answers: the GNU text
 * tools from uutils, `awk`, `jq`, `sed`, `sqlite3`, and the system's own, every time it runs on the platforms it lists. Which commands are
 * here is a fixed table rather than a decision made per call, so a command
 * answers the same way in a loop as on its own.
 */
interface NativeTextRoute {
  binary: DataTool | UutilsBinary | "system";
  /**
   * Where the computer keeps the program on each platform, first match
   * winning, for `system` and for a target the build bundles none for. A
   * computer without it leaves the name to the builtin.
   */
  system?: Partial<Record<NodeJS.Platform, () => string[]>>;
  name: string;
  /** Where the program answers it; elsewhere the builtin keeps it. */
  platforms?: NodeJS.Platform[];
  /** Operands it writes rather than reads (`sort -o out`, `dd of=out`). */
  writes?: (args: string[]) => string[];
  /**
   * Prints nothing but paths, so on Windows every backslash it prints is a
   * separator the shell spells as a slash.
   */
  printsPaths?: boolean;
  /**
   * Its operands are names it only takes apart and never opens (`basename`,
   * `dirname`), so none is held to the rules as a path.
   */
  opensNothing?: boolean;
  /**
   * The operands it reads, held to the rules. Without this every argument
   * that is not an option is, which refuses a jq filter like `..`.
   */
  reads?: (args: string[]) => string[];
  /**
   * Arguments the program accepts but does not honor, which send the call
   * to the builtin; `args` is how the generated table names them.
   */
  builtinFor?: { args: string; matches: (args: string[]) => boolean };
  /** Arguments that make it write data to stdout (an archive) rather than text. */
  writesData?: (args: string[]) => boolean;
  /** The arguments spelled as the program reads them, before the rest of the route looks at them. */
  respell?: (args: string[]) => string[];
  /**
   * Where the files the call edits in place are among its arguments, when it
   * edits any, and what the backup of each is named. The program is given
   * copies of them (in-place-copies.ts).
   */
  edits?: (args: string[]) => { files: number[]; suffix: string } | undefined;
  /** The arguments as the program gets them, when they differ. */
  programArgs?: (
    args: string[],
    paths: RoutePaths,
  ) => Promise<string[]> | string[];
  /** Variables the program runs with besides the shell's own. */
  env?: Record<string, string>;
  /** Variables that depend on the call. */
  envFor?: (
    args: string[],
    env: Record<string, string>,
  ) => Promise<Record<string, string>>;
  /** The path a failed call could not write, going by what it printed. */
  unwritten?: (args: string[], stderr: string) => string | undefined;
  /**
   * Reads what the sandbox would hide or keep it from starting (the person's
   * processes, the system log): runs outside the sandbox, from a program the
   * system owns, with only the calls this allows, and is refused otherwise.
   */
  outsideSandbox?: (args: readonly string[]) => LogCall;
}

const listsProcesses =
  (name: ProcessLister) =>
  (args: readonly string[]): LogCall =>
    classifyProcessList(name, args);

const UNIX: NodeJS.Platform[] = ["darwin", "linux"];

/** Where a Linux distribution keeps a system program. */
const linuxBin = (name: string) => [`/usr/bin/${name}`, `/bin/${name}`];

/** The value of `-o FILE`, `-oFILE` or `--output=FILE`. */
function sortOutput(args: string[]): string[] {
  const out: string[] = [];
  args.forEach((arg, index) => {
    if (arg === "-o" || arg === "--output") {
      const next = args[index + 1];
      if (next !== undefined) {
        out.push(next);
      }
    } else if (arg.startsWith("--output=")) {
      out.push(arg.slice("--output=".length));
    } else if (/^-o./.test(arg)) {
      out.push(arg.slice(2));
    }
  });
  return out;
}

/** split's short options that take a value, joined or the next argument. */
const SPLIT_SHORT_VALUE = /[abClnt]/;

/** split's long options that take the next argument when not joined by `=`. */
const SPLIT_LONG_VALUE = new Set([
  "--additional-suffix",
  "--bytes",
  "--filter",
  "--io-blksize",
  "--line-bytes",
  "--lines",
  "--number",
  "--separator",
  "--suffix-length",
]);

/**
 * The prefix split names its pieces by (`split [OPTION]... [FILE [PREFIX]]`,
 * `x` by default): each piece is the prefix with a suffix that holds no
 * separator, so it is written where the prefix is.
 */
export function splitPrefix(args: string[]): string {
  const operands: string[] = [];
  let onlyOperands = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (onlyOperands || arg === "-" || !arg.startsWith("-")) {
      operands.push(arg);
    } else if (arg === "--") {
      onlyOperands = true;
    } else if (arg.startsWith("--")) {
      if (!arg.includes("=") && SPLIT_LONG_VALUE.has(arg)) {
        index++;
      }
    } else if (!/^-\d+$/.test(arg)) {
      // A cluster ends at the first letter taking a value: the rest of the
      // cluster is that value, or else the next argument is.
      const at = arg.slice(1).search(SPLIT_SHORT_VALUE);
      if (at !== -1 && at === arg.length - 2) {
        index++;
      }
    }
  }
  return operands[1] ?? "x";
}

/** xargs' long options that take the next argument as their value. */
const XARGS_LONG_VALUE = new Set([
  "--arg-file",
  "--delimiter",
  "--max-args",
  "--max-chars",
  "--process-slot-var",
]);

/**
 * Asks for parallel runs (`-P N`, `-ON`, `-0P4`, `--max-procs=N`), in the
 * options before the command xargs starts. uutils xargs 0.11.0 accepts `-P`
 * and runs one at a time; the builtin runs that many at once.
 */
export function xargsRunsParallel(args: string[]): boolean {
  return scanXargs(args).parallel;
}

/**
 * Starts `kill`, which the builtin xargs runs as the shell's own: the one
 * that can reach the agent's processes, where the program on the PATH runs
 * in a sandbox of its own and reaches none of them.
 */
function xargsRunsKill(args: string[]): boolean {
  return scanXargs(args).command === "kill";
}

/** xargs' options, up to the command it starts. */
function scanXargs(args: string[]): {
  command?: string;
  commandAt?: number;
  parallel: boolean;
} {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === undefined) {
      return { parallel: false };
    }
    if (arg === "--") {
      return index + 1 < args.length
        ? { command: args[index + 1], commandAt: index + 1, parallel: false }
        : { parallel: false };
    }
    if (!/^-./.test(arg)) {
      return { command: arg, commandAt: index, parallel: false };
    }
    if (arg.startsWith("--")) {
      if (arg === "--max-procs" || arg.startsWith("--max-procs=")) {
        return { parallel: true };
      }
      if (XARGS_LONG_VALUE.has(arg)) {
        index++;
      }
      continue;
    }
    for (let at = 1; at < arg.length; at++) {
      const flag = arg.charAt(at);
      if (flag === "P") {
        return { parallel: true };
      }
      if ("adEILns".includes(flag)) {
        // The rest of the cluster is its value, or else the next argument.
        if (at === arg.length - 1) {
          index++;
        }
        break;
      }
      if ("eil".includes(flag)) {
        // An optional value, only ever the rest of the cluster.
        break;
      }
    }
  }
  return { parallel: false };
}

/**
 * What awk and sed count and match characters by, theirs and that of the ones
 * find and xargs start. An app started from the Dock has no locale of its own.
 */
const UTF8 = { LC_CTYPE: "en_US.UTF-8" };

/**
 * GNU awk, by the name models write most and its own. The builtin reads some
 * programs wrong without saying so. Without a UTF-8 locale `length` and `substr`
 * count bytes.
 */
const AWK: NativeTextRoute = {
  binary: "gawk",
  env: UTF8,
  name: "awk",
  programArgs: (args) => awkProgramArgs(args),
  reads: awkReads,
  unwritten: awkUnwritten,
  writes: awkWrites,
  writesData: () => true,
};

/**
 * GNU sed, the one models write for. The builtin has no `-i ''`, ends a range
 * at the line that starts it where that line matches its end too, and drops
 * some backslashes. Its own name on a Mac, `gsed`, is here too.
 */
const SED: NativeTextRoute = {
  binary: "sed",
  edits: sedEdits,
  env: UTF8,
  name: "sed",
  programArgs: (args) => sedProgramArgs(args),
  reads: sedReads,
  respell: gnuSedArgs,
  unwritten: sedUnwritten,
  writes: sedWrites,
  writesData: () => true,
};

/**
 * Not here, so the builtin answers: `tr` (ties the builtin and runs in
 * loops), `mktemp` (ties the builtin, and on Windows uutils 0.13.0 drops the
 * `/` before the X's of `dir/XXXXXX`, creating `dirXXXXXX` in the working
 * folder), `diff` on Windows (the uutils one fails cases the builtin passes).
 */
const NATIVE_TEXT_ROUTES: readonly NativeTextRoute[] = [
  AWK,
  { ...AWK, name: "gawk" },
  SED,
  { ...SED, name: "gsed" },
  { binary: "coreutils", name: "sort", writes: sortOutput },
  { binary: "coreutils", name: "uniq" },
  { binary: "coreutils", name: "comm" },
  { binary: "coreutils", name: "join" },
  { binary: "coreutils", name: "cut" },
  { binary: "coreutils", name: "wc" },
  { binary: "coreutils", name: "head" },
  { binary: "coreutils", name: "tail" },
  { binary: "coreutils", name: "date" },
  { binary: "coreutils", name: "seq" },
  { binary: "coreutils", name: "od" },
  { binary: "coreutils", name: "sha256sum" },
  { binary: "coreutils", name: "md5sum" },
  { binary: "coreutils", name: "numfmt" },
  { binary: "coreutils", name: "realpath", printsPaths: true },
  { binary: "coreutils", name: "shuf" },
  {
    binary: "coreutils",
    name: "dd",
    writes: (args) =>
      args.filter((arg) => arg.startsWith("of=")).map((arg) => arg.slice(3)),
  },
  // uutils builds `stat` for Unix only.
  { binary: "coreutils", name: "stat", platforms: UNIX },
  { binary: "coreutils", name: "sha1sum" },
  { binary: "coreutils", name: "base64" },
  { binary: "coreutils", name: "paste" },
  { binary: "coreutils", name: "nl" },
  { binary: "coreutils", name: "fold" },
  { binary: "coreutils", name: "tac" },
  { binary: "coreutils", name: "expand" },
  { binary: "coreutils", name: "unexpand" },
  {
    binary: "coreutils",
    name: "split",
    writes: (args) => [splitPrefix(args)],
  },
  { binary: "coreutils", name: "readlink", printsPaths: true },
  {
    binary: "coreutils",
    name: "basename",
    opensNothing: true,
    printsPaths: true,
  },
  {
    binary: "coreutils",
    name: "dirname",
    opensNothing: true,
    printsPaths: true,
  },
  // just-bash has no command by these names, so without uutils they fall to
  // the computer's PATH: the BSD ones on macOS, and on Windows usually none.
  // Only commands that print are here; the ones that change the system
  // (`shred`, `chown`, `mknod`, `kill`, ...) are left to the PATH.
  { binary: "coreutils", name: "arch" },
  { binary: "coreutils", name: "b2sum" },
  { binary: "coreutils", name: "base32" },
  { binary: "coreutils", name: "basenc" },
  { binary: "coreutils", name: "cksum" },
  { binary: "coreutils", name: "df" },
  { binary: "coreutils", name: "factor" },
  { binary: "coreutils", name: "fmt" },
  // uutils builds `id` for Unix only.
  { binary: "coreutils", name: "id", platforms: UNIX },
  { binary: "coreutils", name: "nproc" },
  { binary: "coreutils", name: "pr" },
  { binary: "coreutils", name: "sha224sum" },
  { binary: "coreutils", name: "sha384sum" },
  { binary: "coreutils", name: "sha512sum" },
  { binary: "coreutils", name: "tsort" },
  { binary: "coreutils", name: "uname" },
  { binary: "diffutils", name: "cmp" },
  // The computer's own diff (BSD on macOS, GNU on Linux) answers 9 of the
  // corpus's 11 diff cases on macOS, where the builtin answers 5 and uutils
  // diffutils 3. Windows has none, so the builtin keeps it there.
  {
    binary: "system",
    name: "diff",
    platforms: UNIX,
    system: { darwin: () => ["/usr/bin/diff"], linux: () => linuxBin("diff") },
  },
  // The computer's own file reads the magic numbers, where the builtin goes
  // by a few signatures and the extension: it calls random bytes UTF-8 text
  // and UTF-8 text ASCII, and names no image size or page count.
  {
    binary: "system",
    name: "file",
    platforms: UNIX,
    system: { darwin: () => ["/usr/bin/file"], linux: () => linuxBin("file") },
  },
  // `ps` and `top` are setuid root on macOS, which Seatbelt refuses to start;
  // inside bubblewrap's pid namespace on Linux they would see only the
  // command's own processes. Both run outside the sandbox with options that
  // only read (unsandboxed-process-list.ts).
  {
    binary: "system",
    name: "ps",
    outsideSandbox: listsProcesses("ps"),
    platforms: UNIX,
    system: { darwin: () => ["/bin/ps"], linux: () => linuxBin("ps") },
  },
  {
    binary: "system",
    name: "top",
    outsideSandbox: listsProcesses("top"),
    platforms: UNIX,
    system: { darwin: () => ["/usr/bin/top"], linux: () => linuxBin("top") },
  },
  // macOS `log` declines to run inside a sandbox, so the system log is read
  // outside it, with the verbs and options that only read
  // (unsandboxed-log.ts). Linux's journalctl runs sandboxed as it is.
  {
    binary: "system",
    name: "log",
    outsideSandbox: classifyLog,
    platforms: ["darwin"],
    system: { darwin: () => ["/usr/bin/log"] },
  },
  // Under MXC a program sees only the processes in its own container, so
  // `tasklist` runs outside it too, with options that only read. `taskkill`
  // stays a program on the PATH, held like any other.
  {
    binary: "system",
    name: "tasklist",
    outsideSandbox: listsProcesses("tasklist"),
    platforms: ["win32"],
    system: {
      win32: () => [
        nodePath.win32.join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "tasklist.exe",
        ),
      ],
    },
  },
  // The builtin tar builds the whole archive in memory, refuses a file over
  // the shell's 256 MB read cap, and has no xz without a native module, and
  // every platform carries a tar that streams: bsdtar on macOS and in
  // Windows' System32 (since Windows 10), GNU tar on Linux. Windows' is
  // named by its full path, so another tar earlier on the PATH never runs.
  {
    binary: "system",
    // Keeps bsdtar on macOS from adding a `._` file of metadata beside each
    // file it archives.
    env: { COPYFILE_DISABLE: "1" },
    name: "tar",
    programArgs: tarProgramArgs,
    system: {
      darwin: () => ["/usr/bin/tar"],
      linux: () => linuxBin("tar"),
      win32: () => [
        nodePath.win32.join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "tar.exe",
        ),
      ],
    },
    writes: tarWrites,
    writesData: tarWritesStdout,
  },
  // The builtins below are rewrites that answer some calls wrong without
  // saying so. All three print data, which goes on byte for byte.
  {
    binary: "jq",
    name: "jq",
    // Windows' jq otherwise ends each line it prints with CR LF.
    programArgs: (args) =>
      process.platform === "win32" ? ["-b", ...args] : args,
    reads: jqReads,
    writesData: () => true,
  },
  {
    binary: "sqlite3",
    name: "sqlite3",
    programArgs: (args, paths) => sqlite3ProgramArgs(args, paths),
    reads: sqlite3Reads,
    // The build carries one for Windows alone.
    system: {
      darwin: () => ["/usr/bin/sqlite3"],
      linux: () => linuxBin("sqlite3"),
    },
    unwritten: sqlite3Unwritten,
    writesData: () => true,
  },
  {
    binary: "system",
    envFor: curlProxyEnv,
    name: "curl",
    programArgs: (args) => curlProgramArgs(args),
    reads: curlReads,
    system: {
      darwin: () => ["/usr/bin/curl"],
      linux: () => linuxBin("curl"),
      win32: () => [
        nodePath.win32.join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "curl.exe",
        ),
      ],
    },
    writes: curlWrites,
    writesData: () => true,
  },
  // On Windows both join the paths they walk with `/`, as the shell spells
  // them, because they run with UUTILS_PATH_SEPARATOR (pathSeparatorEnv).
  { binary: "grep", name: "grep" },
  // On Windows what `find -exec` starts is found as xargs' programs are.
  { binary: "find", env: UTF8, name: "find" },
  // What xargs starts is a program on the PATH. Windows has no `echo` or
  // `printf` of its own, so there xargs' PATH starts with links to the
  // coreutils it carries (coreutilsLinks) and xargs names the program by its
  // full path (xargsNamingItsProgram).
  {
    binary: "xargs",
    env: UTF8,
    name: "xargs",
    builtinFor: {
      args: "`-P`, `--max-procs`, starting `kill`",
      matches: (args) => xargsRunsParallel(args) || xargsRunsKill(args),
    },
  },
];

/** find's own options before its start points. */
const FIND_LEADING = /^-(?:[HLP]|D|O\d?)$/;

/** A find command line's leading options and start points. */
function splitFind(args: string[]): {
  options: string[];
  starts: string[];
} {
  let index = 0;
  const options: string[] = [];
  while (index < args.length && FIND_LEADING.test(args[index] ?? "")) {
    const option = args[index] ?? "";
    options.push(option);
    // -D takes a value of its own.
    if (option === "-D" && index + 1 < args.length) {
      options.push(args[index + 1] ?? "");
      index += 1;
    }
    index += 1;
  }
  const starts: string[] = [];
  while (index < args.length && !/^[-(!,]/.test(args[index] ?? "")) {
    starts.push(args[index] ?? "");
    index += 1;
  }
  return { options, starts };
}

/**
 * One argument quoted the way Windows' CommandLineToArgvW reads it back,
 * whatever it holds: backslashes before a quote and at the end doubled, the
 * quote escaped.
 */
export function quoteWindowsArgument(arg: string): string {
  return `"${arg.replaceAll(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

/**
 * Utilities left out of the links xargs' programs find first, because
 * System32 has a program by the same name that Windows itself relies on.
 * `sort` is shadowed on purpose: what a model hands xargs is GNU's.
 */
const SYSTEM32_NAMES = new Set([
  "expand",
  "hostname",
  "more",
  "timeout",
  "whoami",
]);

let linksDir: string | null | undefined;

/**
 * A folder of hard links to the coreutils multicall binary, one per utility
 * (`echo.exe`, `printf.exe`, `basename.exe`), so a program xargs starts by
 * name finds one: Windows has no `echo.exe` of its own. Made once per
 * launch beside the app's bin folder, and only xargs' PATH has it. Null
 * where the links cannot be made (another volume), which leaves xargs to
 * the PATH it had.
 */
function coreutilsLinks(): string | null {
  if (linksDir !== undefined) {
    return linksDir;
  }
  linksDir = null;
  const coreutils = bundledProgram("coreutils");
  if (coreutils === undefined) {
    return linksDir;
  }
  const dir = nodePath.join(
    runtimeLayout(workspacePlaces().runtimeDir).bin,
    "uutils-links",
  );
  try {
    mkdirSync(dir, { recursive: true });
    const names = execFileSync(coreutils, ["--list"], {
      encoding: "utf8",
      timeout: 5000,
    })
      .split(/\s+/)
      .filter((name) => /^[\w-]+$/.test(name) && !SYSTEM32_NAMES.has(name));
    const size = statSync(coreutils).size;
    for (const name of names) {
      const link = nodePath.join(dir, `${name}.exe`);
      if (existsSync(link) && statSync(link).size === size) {
        continue;
      }
      rmSync(link, { force: true });
      linkSync(coreutils, link);
    }
    linksDir = dir;
  } catch {
    linksDir = null;
  }
  return linksDir;
}

/**
 * The environment for a program that starts others, `xargs` and `find -exec`.
 * First on its PATH are the coreutils links and then the bundled `find` and
 * `grep`, ahead of System32's unrelated `find`. `rg` stays off it, since started
 * this way it would skip the flags the shell's `rg` refuses.
 */
function startingProgramsEnv(
  env: Record<string, string>,
): Record<string, string> {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  const dirs = [coreutilsLinks(), workspacePlaces().uutilsDir].filter(
    (dir) => dir !== null && dir !== undefined,
  );
  return pathSeparatorEnv({
    ...env,
    [key ?? "Path"]: [...dirs, pathOf(env)].join(";"),
  });
}

/** The value of a PATH variable, whatever its case. */
function pathOf(env: Record<string, string>): string {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH");
  return key === undefined ? "" : (env[key] ?? "");
}

type IsFile = (hostPath: string) => boolean;

/**
 * A program's full path on a Windows PATH, for a name given bare. Under MXC a
 * coreutils link looked up by bare name is often not found, and the same link
 * by full path always is. A name on no PATH folder stays as written, so the
 * program starting it reports it as usual. A name without an extension means
 * its `.exe`, the only one those programs try.
 */
function programOnWindowsPath(name: string, path: string, isFile: IsFile) {
  if (/[\\/]/.test(name)) {
    return name;
  }
  const file = nodePath.win32.extname(name) ? name : `${name}.exe`;
  return (
    path
      .split(";")
      .filter((dir) => nodePath.win32.isAbsolute(dir))
      .map((dir) => nodePath.win32.join(dir, file))
      .find((hostPath) => isFile(hostPath)) ?? name
  );
}

/** xargs' arguments naming what it starts, `echo` when none is, by full path. */
export function xargsNamingItsProgram(
  args: string[],
  path: string,
  isFile: IsFile = existsSync,
): string[] {
  const { command, commandAt } = scanXargs(args);
  const named = programOnWindowsPath(command ?? "echo", path, isFile);
  if (commandAt !== undefined) {
    return args.with(commandAt, named);
  }
  return named === "echo" ? args : [...args, named];
}

/** The actions of `find` that start a program named by the next argument. */
const FIND_STARTS = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

/** find's arguments naming what each `-exec` starts by full path. */
export function findNamingItsPrograms(
  args: string[],
  path: string,
  isFile: IsFile = existsSync,
): string[] {
  const named = [...args];
  for (let index = 0; index < named.length; index++) {
    const program = named[index + 1];
    if (!FIND_STARTS.has(named[index] ?? "") || program === undefined) {
      continue;
    }
    named[index + 1] = programOnWindowsPath(program, path, isFile);
    // What the program is given runs up to its `;` or `+`.
    while (index < named.length && !/^[;+]$/.test(named[index] ?? "")) {
      index++;
    }
  }
  return named;
}

/**
 * What `awk`, `sed` and `stat` are when xargs or find starts them: the build's
 * own, as when the shell does, with the arguments they take there. The
 * computer's may be another kind (BSD on macOS, where `sed -i` takes a suffix
 * and `stat` has no `-c`) or none (Windows).
 */
const STARTED_BUNDLED: Record<
  string,
  {
    binary: DataTool | UutilsBinary;
    /** Where the build's own is started; elsewhere the name is left as it is. */
    platforms?: NodeJS.Platform[];
    programArgs: (args: string[]) => string[];
  }
> = {
  awk: { binary: "gawk", programArgs: (args) => awkProgramArgs(args) },
  gawk: { binary: "gawk", programArgs: (args) => awkProgramArgs(args) },
  gsed: {
    binary: "sed",
    programArgs: (args) => sedProgramArgs(gnuSedArgs(args)),
  },
  sed: {
    binary: "sed",
    programArgs: (args) => sedProgramArgs(gnuSedArgs(args)),
  },
  // uutils builds `stat` for Unix only.
  stat: {
    binary: "coreutils",
    platforms: UNIX,
    programArgs: (args) => ["stat", ...args],
  },
};

/** A command xargs or find starts, naming the build's own program by full path. */
function startedBundled(
  [name = "", ...rest]: string[],
  programOf: (binary: DataTool | UutilsBinary) => string | undefined,
): string[] {
  const started = Object.hasOwn(STARTED_BUNDLED, name)
    ? STARTED_BUNDLED[name]
    : undefined;
  const program =
    started &&
    (started.platforms ?? [process.platform]).includes(process.platform)
      ? programOf(started.binary)
      : undefined;
  return started && program !== undefined
    ? [program, ...started.programArgs(rest)]
    : [name, ...rest];
}

/** xargs' arguments, or find's, with the build's own programs in the commands they start. */
export function startingBundledPrograms(
  route: "find" | "xargs",
  args: string[],
  programOf: (
    binary: DataTool | UutilsBinary,
  ) => string | undefined = bundledProgram,
): string[] {
  if (route === "xargs") {
    const { commandAt } = scanXargs(args);
    return commandAt === undefined
      ? args
      : [
          ...args.slice(0, commandAt),
          ...startedBundled(args.slice(commandAt), programOf),
        ];
  }
  const all: string[] = [];
  for (let index = 0; index < args.length; index++) {
    all.push(args[index] ?? "");
    if (FIND_STARTS.has(args[index] ?? "")) {
      const end = args.findIndex((arg, at) => at > index && /^[;+]$/.test(arg));
      const command = args.slice(index + 1, end === -1 ? undefined : end);
      if (command.length > 0) {
        all.push(...startedBundled(command, programOf));
      }
      index += command.length;
    }
  }
  return all;
}

/**
 * The environment for `find` and `grep`. On Windows a walk joins what it
 * finds with `\`, so they would print `reports\b.md`, and a `-path` or
 * `-prune` pattern written with `/` would match nothing. The build Studio
 * ships (instrument-org/uutils-build) joins with `/` when
 * UUTILS_PATH_SEPARATOR is `slash`.
 */
function pathSeparatorEnv(env: Record<string, string>): Record<string, string> {
  return { ...env, UUTILS_PATH_SEPARATOR: "slash" };
}

/** How uutils' find reports a folder it was refused, and with which error. */
const FIND_REFUSED =
  /^Error: (?<path>.*): (?<why>Operation not permitted|Permission denied) \(os error \d+\)$/;

/**
 * find's stderr with each folder the rules close left out and counted in
 * one line instead: over the home folder that is a line per closed entry,
 * dozens of them, where the shell's own find passes them quietly. A folder
 * the rules allow that was refused anyway with "Operation not permitted" is
 * macOS's own refusal on a Mac, which the person did not choose, so it is
 * named rather than counted among theirs; "Permission denied" there is the
 * account's, which find's own line already says, and so is either one off
 * macOS.
 */
export function quietRefusedFolders(
  stderr: string,
  closed: (hostPath: string) => boolean,
  spell: (hostPath: string) => string,
  platform: NodeJS.Platform = process.platform,
): string {
  let left = 0;
  const macos: string[] = [];
  const kept = stderr.split("\n").filter((line) => {
    const refused = FIND_REFUSED.exec(line)?.groups;
    if (refused?.path === undefined) {
      return true;
    }
    if (closed(refused.path)) {
      left++;
      return false;
    }
    if (platform === "darwin" && refused.why === "Operation not permitted") {
      macos.push(refused.path);
      return false;
    }
    return true;
  });
  if (left === 0 && macos.length === 0) {
    return stderr;
  }
  const rest = kept.join("\n");
  const notes = [
    ...macos.map(
      (hostPath) =>
        `find: ${macosRefusedNote(hostPath, JSON.stringify(spell(hostPath)))}`,
    ),
    ...(left === 0
      ? []
      : [
          `find: left out ${left} ${left === 1 ? "folder" : "folders"} the person keeps closed`,
        ]),
  ];
  return `${rest}${rest === "" || rest.endsWith("\n") ? "" : "\n"}${notes.join("\n")}\n`;
}

/**
 * Whether a line of find's stderr, as {@link quietRefusedFolders} leaves it,
 * is about a folder it could not open, most often one under the folder it was
 * asked for.
 */
export function isUnopenedFolder(line: string): boolean {
  return (
    FIND_REFUSED.test(line) ||
    // oxlint-disable-next-line studio/no-word-matching -- the lines quietRefusedFolders writes; find exits 1 for these as for any other error
    /^find: (?:left out \d+|macOS itself refused|macOS keeps) /.test(line)
  );
}

/** Where each route's program comes from, as the generated table says it. */
const BINARY_PROJECTS: Record<NativeTextRoute["binary"], string> = {
  coreutils: "uutils coreutils",
  diffutils: "uutils diffutils",
  find: "uutils findutils",
  gawk: "GNU awk",
  grep: "uutils grep",
  jq: "jq",
  sed: "GNU sed",
  sqlite3: "SQLite",
  system: "system",
  xargs: "uutils findutils",
};

/**
 * The fixed table as Markdown, one row per command and a column per
 * platform: what docs/architecture/native-and-builtin-commands.md shows,
 * held equal to this file by native-text-doc.test.ts.
 */
export function nativeTextRoutesTable(): string {
  const builtins = new Set(getCommandNames());
  // Where the route does not answer, the builtin does, or else the PATH.
  const cell = (route: NativeTextRoute, platform: NodeJS.Platform) =>
    (route.platforms?.includes(platform) ?? true)
      ? route.binary === "system" || route.system?.[platform] !== undefined
        ? "system"
        : isDataTool(route.binary)
          ? "bundled"
          : "uutils"
      : builtins.has(route.name)
        ? "builtin"
        : "PATH";
  const rows = NATIVE_TEXT_ROUTES.toSorted((a, b) =>
    a.name.localeCompare(b.name),
  ).map(
    (route) =>
      `| \`${route.name}\` | ${cell(route, "darwin")} | ${cell(route, "linux")} | ${cell(route, "win32")} | ${BINARY_PROJECTS[route.binary]} | ${route.builtinFor?.args ?? ""} |`,
  );
  return [
    "| Command | macOS | Linux | Windows | From | Builtin with |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

function isDataTool(binary: NativeTextRoute["binary"]): binary is DataTool {
  return DATA_TOOLS.some((tool) => tool === binary);
}

/** The bundled program for a route, when this build carries it. */
function bundledProgram(binary: DataTool | UutilsBinary): string | undefined {
  const dir = isDataTool(binary) ? DATA_TOOLS_DIR : workspacePlaces().uutilsDir;
  if (dir === undefined) {
    return undefined;
  }
  const file = nodePath.join(
    dir,
    process.platform === "win32" ? `${binary}.exe` : binary,
  );
  return existsSync(file) ? file : undefined;
}

/**
 * The program a route runs here: the bundled one, or the computer's own,
 * when this build and this computer carry it.
 */
export function routeProgram(route: NativeTextRoute): string | undefined {
  const bundled =
    route.binary === "system" ? undefined : bundledProgram(route.binary);
  return (
    bundled ??
    route.system?.[process.platform]?.().find((file) => existsSync(file))
  );
}

/** Whether the build's own program or the computer's answers a route here. */
export function routeSource(route: NativeTextRoute): "bundled" | "system" {
  return route.binary !== "system" && bundledProgram(route.binary) !== undefined
    ? "bundled"
    : "system";
}

/**
 * The commands the build's own programs answer on every platform: the same
 * list wherever it runs, for a tool description that may not differ between
 * computers. A route only one platform has, or one the computer's own
 * program answers, is that computer's to tell.
 */
export function bundledTextRouteNames(): string[] {
  return NATIVE_TEXT_ROUTES.filter(
    (route) => route.binary !== "system" && route.platforms === undefined,
  ).map((route) => route.name);
}

/** The routes this platform and build answer natively. */
export function nativeTextRoutes(): NativeTextRoute[] {
  return NATIVE_TEXT_ROUTES.filter(
    (route) =>
      (route.platforms?.includes(process.platform) ?? true) &&
      routeProgram(route) !== undefined,
  );
}

/**
 * Why the command may not run with these operands, naming the exact path a
 * card asks for: each argument that names an existing path is held to the
 * rules for a read (or a write, for `writes`), the way the shell's own
 * commands hold the paths they open. A route that parses its options says
 * which arguments are paths (`reads`); for the rest every non-option is
 * asked, and a pattern or a key names nothing on disk and passes. A folder
 * the program walks past is the native sandbox's to refuse, quietly.
 */
function operandRefusals(
  route: NativeTextRoute,
  args: string[],
  layout: WorkspaceFsLayout,
  resolvePath: (arg: string) => string,
): { at: number; message: string }[] {
  if (route.opensNothing === true) {
    return [];
  }
  const refusals: { at: number; message: string }[] = [];
  const written = new Set(route.writes?.(args) ?? []);
  const hostCwd = hostPathOf(resolvePath("."));
  const reads = route.reads?.(args);
  let operandsOnly = reads !== undefined;
  for (const [at, arg] of [...(reads ?? args), ...written].entries()) {
    const isOperand = written.has(arg) || operandsOnly || !arg.startsWith("-");
    operandsOnly ||= arg === "--";
    if (!isOperand || arg === "" || arg === "-") {
      continue;
    }
    const op = written.has(arg)
      ? "write"
      : route.name === "find"
        ? "list"
        : "read";
    // An operand spelled the way this computer spells a path names the same
    // file as its shell spelling, and meets the same rules.
    const resolved =
      shellPathOfHostSpelling(arg, { hostCwd }) ?? resolvePath(arg);
    const refusal = pathRefusal(layout, resolved, op);
    if (refusal) {
      refusals.push({
        at,
        message: `${route.name}: ${arg}: Permission denied\n${refusal}`,
      });
    } else {
      recordUsedPath(hostPathOf(resolved));
    }
  }
  return refusals;
}

/**
 * The arguments with the paths among them spelled as this computer does. A
 * search's pattern and the values jq binds can look like a path (`/tmp/`) and
 * stay as written.
 *
 * A program that is told its files can hand their names to a script (awk's
 * `FILENAME`, jq's `input_filename`), which splits them on `/`, so on Windows
 * they are given as `C:/Users/sam`.
 */
function hostSpelledArgs(route: NativeTextRoute, args: string[]): string[] {
  if (route.reads !== undefined) {
    const files = new Set([
      ...route.reads(args),
      ...(route.writes?.(args) ?? []),
    ]);
    return args.flatMap((arg) =>
      files.has(arg)
        ? hostPathArgs([arg]).map((spelled) =>
            spelled === arg ? arg : spelled.replaceAll("\\", "/"),
          )
        : arg,
    );
  }
  if (route.name === "grep") {
    const paths = grepPaths(args);
    return args.flatMap((arg, at) =>
      paths.has(at) || /^--(?!regexp=)/.test(arg) ? hostPathArgs([arg]) : arg,
    );
  }
  return hostPathArgs(args);
}

/**
 * Where a refused path can be left out and the rest still searched, in what
 * `operandRefusals` was given: every start point of a `find`, and the paths at
 * the end of a `grep`. Nothing for any other command, where one refused file
 * changes what the result means.
 */
function skippableOperands(route: NativeTextRoute, operands: string[]) {
  return route.name === "find"
    ? new Set(operands.keys())
    : route.name === "grep"
      ? skippablePaths(operands)
      : new Set<number>();
}

/** The rules' answer for a path, wherever it is. */
function pathRefusal(
  layout: WorkspaceFsLayout,
  resolved: string,
  op: "list" | "read" | "write",
): string | undefined {
  return [layout.chat, ...otherFolders(layout)].some(
    (folder) => shellPathWithin(folder.shellRoot, resolved) !== null,
  )
    ? mountedRefusal(layout, resolved, op)
    : outsideFolderRefusal(layout, resolved, op === "list" ? "read" : op);
}

/** The rules' answer for a path inside a folder the chat reaches. */
function mountedRefusal(
  layout: WorkspaceFsLayout,
  path: string,
  op: "list" | "read" | "write",
): string | undefined {
  const resolved = resolveHostPath(layout, path);
  if (resolved === null) {
    return undefined;
  }
  if (op !== "write" && !existsSync(resolved.hostPath)) {
    return undefined;
  }
  return ruleRefusal({
    hostPath: resolved.hostPath,
    op: op === "list" ? walkOp(resolved.hostPath) : op,
    rules: layout.rules,
    spell: shellPath,
  });
}

/** How a call runs outside the native sandbox, when it may. */
interface UnsandboxedRun {
  args: string[];
  /** The file the call named, open, for the program's stdin (tier B). */
  fd?: number;
  fixup?: TierBFixup;
  operand?: string;
}

/**
 * Whether this call of a bundled uutils program or sed runs outside the native
 * sandbox, and with what: a call the reviewed rules allow
 * (`unsandboxed-uutils.ts`), of a binary that is the one they were
 * reviewed against, where the app asks for it. A tier B call also needs its
 * file to pass the shell's checks, and stdin free for it: a stage reading
 * the previous one's pipe keeps it, and wc, whose output gains the file's
 * name here, does not hand its stdout straight to the next program.
 */
function unsandboxedRun(
  route: NativeTextRoute,
  args: string[],
  program: string,
  ctx: Pick<CommandContext, "env" | "offerPipeHandoff" | "stdinHandoff">,
  layout: WorkspaceFsLayout,
  resolvePath: (arg: string) => string,
): UnsandboxedRun | undefined {
  if (route.outsideSandbox !== undefined) {
    return { args };
  }
  if (
    (route.binary !== "coreutils" &&
      route.binary !== "grep" &&
      route.binary !== "sed") ||
    workspacePlaces().uutilsOutsideSandbox !== true
  ) {
    return undefined;
  }
  const tier = classifyUnsandboxed(route.name, args);
  if (tier.tier === "sandbox" || !bundledBinaryReviewed(program)) {
    return undefined;
  }
  // With it set, sed takes its options only before the first operand, and
  // the environment the program gets leaves it out.
  if (route.binary === "sed" && ctx.env.has("POSIXLY_CORRECT")) {
    return undefined;
  }
  const argsOutside = (each: string[]) =>
    route.binary === "sed" ? sedArgsOutside(each) : each;
  if (tier.tier === "A") {
    return { args: argsOutside(args) };
  }
  if (
    ctx.stdinHandoff !== undefined ||
    (tier.fixup === "wcAppendName" && ctx.offerPipeHandoff === true)
  ) {
    return undefined;
  }
  const fd = openOperandForStdin({
    layout,
    operand: tier.operand,
    resolvePath,
  });
  return fd === undefined
    ? undefined
    : {
        args: argsOutside(tier.argv),
        fd,
        fixup: tier.fixup,
        operand: tier.operand,
      };
}

/**
 * wc's output for one count of a file it read on stdin, as it prints it for
 * the file by name: the count, a space, the name.
 */
function withWcName(stdout: string, name: string): string {
  return /^\d+\n$/.test(stdout) ? `${stdout.slice(0, -1)} ${name}\n` : stdout;
}

/**
 * The shell command for one route: the bundled uutils program in a native
 * sandbox, with the same working directory, environment, stdin and
 * cancellation every native command gets.
 */
export function createNativeTextCommand(
  route: NativeTextRoute,
  { chatId, layout }: { chatId: ChatId; layout: WorkspaceFsLayout },
): Command {
  const command = {
    name: route.name,
    // The arguments handed to the builtin read the bytes instead.
    takesPipe: (args: string[]) =>
      routeProgram(route) !== undefined &&
      route.builtinFor?.matches(args) !== true,
  };
  // Read here because a running script blocks the variables it reads on Windows.
  const tempDir = os.tmpdir();
  return defineNativeCommand(command, async (given, ctx, run) => {
    let args = route.respell?.(given) ?? given;
    const program = routeProgram(route);
    if (program === undefined || route.builtinFor?.matches(args) === true) {
      recordBuiltinAnswered(
        program !== undefined
          ? "builtin-args"
          : route.binary === "system"
            ? "no-system-program"
            : "no-bundled-program",
      );
      return ctx.origCommand
        ? await ctx.origCommand(args)
        : {
            exitCode: 127,
            stderr: `bash: ${route.name}: command not found\n`,
            stdout: "",
          };
    }
    const resolvePath = (arg: string) => ctx.fs.resolvePath(ctx.cwd, arg);
    // An operand spelled the way this computer spells a path names the same
    // file as its shell spelling.
    const shellPathOf = (arg: string) =>
      shellPathOfHostSpelling(arg, { hostCwd: hostPathOf(resolvePath(".")) }) ??
      resolvePath(arg);
    // find's arguments after its start points are an expression, patterns
    // rather than paths.
    const starts = route.name === "find" ? splitFind(args).starts : undefined;
    const listing = route.outsideSandbox?.(args);
    if (listing?.allowed === false) {
      return { exitCode: 2, stderr: `${listing.reason}\n`, stdout: "" };
    }
    if (listing !== undefined && !systemOwned(program)) {
      return {
        exitCode: 126,
        stderr: `${route.name}: ${program} is not the system's own program, so it does not run here.\n`,
        stdout: "",
      };
    }
    const operands = starts ?? args;
    const refusals =
      listing === undefined
        ? operandRefusals(route, operands, layout, resolvePath)
        : [];
    recordRefusals(refusals.map(({ message }) => message));
    let leftOut = "";
    if (refusals.length > 0) {
      const lines = refusals.map(({ message }) => `${message}\n`).join("");
      const refused = refusals.map(({ at }) => at);
      const skippable = skippableOperands(route, operands);
      if (
        refused.some((at) => !skippable.has(at)) ||
        !leavesAPath(operands, refused, skippable, (operand) =>
          existsSync(hostPathOf(resolvePath(operand))),
        )
      ) {
        return { exitCode: 2, stderr: lines, stdout: "" };
      }
      const offset = starts ? splitFind(args).options.length : 0;
      args = args.filter((_, at) => !refused.includes(at - offset));
      leftOut = lines;
    }
    const outside = unsandboxedRun(
      route,
      args,
      program,
      ctx,
      layout,
      resolvePath,
    );
    // Nothing inside a chat's folder is masked on this layout, so a find
    // needs no pruning: what the app keeps closed is the workspace's own
    // folder, which no mount reaches.
    const paths: RoutePaths = {
      reached: (arg) => {
        const at = reachedPath(layout, shellPathOf(arg), "read");
        return "hostPath" in at ? at.hostPath : undefined;
      },
      writeRefusal: (arg) => {
        const at = reachedPath(layout, shellPathOf(arg), "write");
        return "refusal" in at ? at.refusal : undefined;
      },
    };
    const edits = route.edits?.(args);
    if (edits?.suffix.includes("/")) {
      return {
        exitCode: 2,
        stderr: `${route.name}: -i cannot put its backups in another folder ('${edits.suffix}') here. Copy the files there first, then edit them.\n`,
        stdout: "",
      };
    }
    const copies = edits && createInPlaceCopies(ctx, tempDir);
    try {
      for (const at of edits?.files ?? []) {
        const named = args[at] ?? "";
        const real = paths.reached(named);
        if (real !== undefined) {
          await copies?.add(named, shellPathOf(named), shellPath(real));
        }
      }
    } catch (error) {
      await copies?.remove();
      return {
        exitCode: 4,
        stderr: `${route.name}: ${error instanceof Error ? error.message : String(error)}\n`,
        stdout: "",
      };
    }
    const givenArgs = copies
      ? args.map((arg, at) =>
          edits.files.includes(at)
            ? (copies.copyOf(shellPathOf(arg)) ?? arg)
            : arg,
        )
      : args;
    const programArgs = outside
      ? outside.args
      : ((await route.programArgs?.(givenArgs, paths)) ?? givenArgs);
    const context = resolveCommandContext(chatId, ctx);
    const { hostCwd } = context;
    const env = outside
      ? unsandboxedEnv({ ...inheritedEnv(), ...context.env, ...route.env })
      : {
          ...context.env,
          ...route.env,
          ...(await route.envFor?.(args, context.env)),
        };
    const stdin = subprocessStdin(ctx.stdin);
    // The name wc prints for the file, as the program would have been given
    // it.
    const wcName =
      outside?.fixup === "wcAppendName" && outside.operand !== undefined
        ? hostPathArgs([outside.operand])[0]
        : undefined;
    const multicall =
      route.binary === "coreutils" || route.binary === "diffutils";
    // A system program takes Node's own quoting; the bundled ones need theirs.
    const windows = process.platform === "win32" && route.binary !== "system";
    const startingEnv =
      windows && !outside && (route.name === "xargs" || route.name === "find")
        ? startingProgramsEnv(env)
        : undefined;
    const spelledArgs = hostSpelledArgs(route, programArgs);
    const hostArgs =
      route.name === "xargs" || route.name === "find"
        ? startingBundledPrograms(route.name, spelledArgs)
        : spelledArgs;
    const namingPrograms =
      route.name === "xargs" ? xargsNamingItsProgram : findNamingItsPrograms;
    const argv = [
      ...(multicall ? [route.name] : []),
      ...(startingEnv
        ? namingPrograms(hostArgs, pathOf(startingEnv))
        : hostArgs),
    ];
    // The shell takes its filesystem back once a command returns, so one that
    // still has files to write waits for the program. A path a program prints
    // on Windows is spelled for the shell before anything reads it.
    const respelled = route.printsPaths && process.platform === "win32";
    const runHere =
      copies || respelled
        ? programRunner({
            signal: ctx.signal,
            stderrJoinsStdout: ctx.stderrJoinsStdout,
            stdin: ctx.stdin,
            stdinHandoff: ctx.stdinHandoff,
          })
        : run;
    try {
      return await runHere(
        program,
        // The bundled programs on Windows expand `*`, `?` and `[...]` in any
        // argument that reached them unquoted, and Node quotes only those holding a space:
        // `cut -d '*'` would get file names. Every argument goes quoted.
        windows ? argv.map((arg) => quoteWindowsArgument(arg)) : argv,
        {
          cwd: hostCwd,
          env:
            outside || !windows
              ? env
              : (startingEnv ??
                (route.binary === "grep" ? pathSeparatorEnv(env) : env)),
          ...(windows ? { windowsVerbatimArguments: true } : {}),
          ...(outside
            ? { ownEnvOnly: true as const, unsandboxed: true as const }
            : {}),
          // `sort` with no file reads stdin, so an empty pipe has to reach it
          // as one, and no pipe as nothing to read. A tier B call reads its
          // file there instead.
          ...(outside?.fd !== undefined
            ? { stdin: { stdin: "ignore" as const }, stdinFd: outside.fd }
            : ctx.stdinConnected && !stdin
              ? { stdin: { input: Buffer.alloc(0) } }
              : {}),
        },
        async (ran) => {
          const result = copies?.renamed(ran) ?? ran;
          let unsaved = "";
          if (ctx.signal?.aborted !== true) {
            try {
              await copies?.writeBack({
                wasKilled: wasKilled(ran) || ran.isMaxBuffer,
              });
            } catch (error) {
              unsaved = `${route.name}: ${error instanceof Error ? error.message : String(error)}\n`;
            }
          }
          // Text tools print data rather than progress, so there is no
          // carriage return redraw to collapse.
          const named =
            wcName === undefined || result.exitCode !== 0
              ? result
              : { ...result, stdout: withWcName(result.stdout, wcName) };
          const streams = mapStreams(shimOutput(named, route.name), (text) =>
            shellSpelledOutput(text),
          );
          const unwritten =
            result.exitCode === 0
              ? undefined
              : route.unwritten?.(args, streams.stderr);
          const refusal =
            unwritten === undefined ? undefined : paths.writeRefusal(unwritten);
          if (refusal !== undefined) {
            recordRefusals([refusal]);
          }
          return {
            exitCode:
              leftOut !== "" ? 2 : unsaved !== "" ? 4 : (result.exitCode ?? 1),
            shownAs: streams.shownAs,
            stderr: `${
              route.name === "find"
                ? quietRefusedFolders(
                    streams.stderr,
                    (hostPath) =>
                      reachOf(layout.rules, hostPath, "list").level !== "allow",
                    shellPath,
                  )
                : streams.stderr
            }${leftOut}${unsaved}${refusal === undefined ? "" : `${refusal}\n`}`,
            stdout: respelled
              ? streams.stdout.replaceAll("\\", "/")
              : streams.stdout,
            ...binaryStdout(result, { data: route.writesData?.(args) }),
          };
        },
      );
    } finally {
      await copies?.remove();
      // The program holds its own copy once it started.
      if (outside?.fd !== undefined) {
        closeSync(outside.fd);
      }
    }
  });
}
