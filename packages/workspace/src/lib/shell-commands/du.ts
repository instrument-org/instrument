import { defineCommand } from "just-bash";
import { existsSync, lstatSync } from "node:fs";
import fs from "node:fs/promises";
import nodePath from "node:path";
import { Worker } from "node:worker_threads";

import { hostPathWithin, realHostPath, shellPathWithin } from "../host-path";
import { ruleRefusal } from "../permissions/rules-fs";
import { reachOf } from "../permissions/rules";
import { macosGuardedHomeFolders } from "../permissions/macos";
import {
  appDataBounds,
  hostPathOf,
  operandRefusal,
  otherFolders,
  outsideFolderRefusal,
  resolveHostPath,
  resolveReadOnlyHostPath,
  shellPath,
  shellPathOfHostSpelling,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";

const DU_COMMAND = {
  description:
    "Estimate disk usage of files and directories (-s, -h, -a, -c, -d N, -k, -m, -b, --apparent-size). Safe over a large folder.",
  name: "du",
} as const;

/** One operand: a path inside a mount, or a directory above mounts. */
type DuOperand =
  | (DuRoot & { kind: "path" })
  | { children: DuRoot[]; display: string; kind: "mounts" }
  | { display: string; kind: "missing" }
  | { display: string; kind: "refused"; refusal: string };

interface DuOptions {
  all: boolean;
  apparent: boolean;
  grandTotal: boolean;
  human: boolean;
  maxDepth: number;
  unit: number;
}

/** What a walk needs to know about one root: how to print it, and where it is on disk. */
interface DuRoot {
  display: string;
  hostPath: string;
}

/**
 * What the walk leaves out: the app's own data, unnamed, and every place the
 * rules don't open for reading (a place that asks first, one the person
 * closed), named. The walk runs as the app, so reading inside Desktop,
 * Documents, the Music or Photos library or other apps' files is the app
 * reading them, and on macOS that raises the system's own prompt, or its
 * notice that the app was kept out of other apps' data, over a size the
 * agent asked about. Anything the rules open inside one of them is walked.
 */
export function walkBounds(layout: Pick<WorkspaceFsLayout, "rules">): {
  closed: string[];
  guarded: string[];
  named: string[];
  open: string[];
} {
  const own = appDataBounds(layout);
  const named = [
    ...new Set(
      layout.rules.rules
        .filter(
          (rule) =>
            rule.appData !== true &&
            rule.dotEntries !== true &&
            rule.file !== true &&
            reachOf(layout.rules, rule.path, "read").level !== "allow",
        )
        .map((rule) => realHostPath(rule.path)),
    ),
  ];
  const opened = layout.rules.rules
    .filter(
      (rule) =>
        rule.appData !== true &&
        rule.dotEntries !== true &&
        reachOf(layout.rules, rule.path, "read").level === "allow",
    )
    .map((rule) => realHostPath(rule.path))
    .filter((path) =>
      named.some(
        (folder) =>
          hostPathWithin(folder, path) !== null &&
          hostPathWithin(path, folder) === null,
      ),
    );
  return {
    closed: [
      ...own.closed,
      ...[...own.deleted].flatMap(([folder, chats]) =>
        chats.map((chat) => nodePath.join(folder, chat)),
      ),
      ...named,
    ],
    // Stepped over on the way down, whatever the rules say: a rule allowing
    // one says the person let the agent in, not that macOS let the app in,
    // and a walk that crosses into one unasked puts macOS's prompt up. One
    // named as an operand is walked, since the agent asked about it.
    guarded: [
      ...new Set(
        macosGuardedHomeFolders().flatMap((folder) => [
          folder,
          realHostPath(folder),
        ]),
      ),
    ],
    named,
    open: [...new Set([...own.open, ...opened])],
  };
}

/**
 * `du`, walked in a worker thread against the real directories behind the
 * sandbox's mounts.
 *
 * just-bash's own `du` walks the virtual filesystem on the interpreter's
 * thread, where every entry is a blocking `realpathSync` and `lstatSync` in
 * front of the read: over an attached home folder it spends the whole
 * traversal budget in about half a minute and prints nothing. A folder's size
 * is a question the agent is asked in plain words and has no other command
 * for, so a slow `du` is a question it cannot answer.
 *
 * Here the walk runs in a worker with synchronous filesystem calls, so the
 * interpreter's thread only receives the finished text, and no traversal
 * budget applies: a long walk costs time rather than every other chat's
 * commands, and outlives `yieldMs` the way any long command does. Output
 * follows GNU `du`: disk usage in 1024-byte units unless `--apparent-size`
 * or `-b` asks for the bytes files and links hold, children before parents,
 * `-h` rounding up. Windows reports no block counts, so there each file's size
 * is rounded up to a 4 KiB cluster.
 *
 * Paths are printed as the agent typed them, never in the host's spelling. The walk
 * does not follow symlinks and counts a hard-linked file once. It runs as the
 * app, outside every sandbox, so it leaves out what the rules don't open
 * ({@link walkBounds}): the app's own data neither counted nor named, a
 * place that asks first or is closed named on stderr, and what opens inside
 * either walked. Anything it does not
 * implement -- another flag, an operand outside every mount -- goes to
 * just-bash's `du` unchanged.
 */
export function createDuCommand({
  layout,
}: {
  /** The shell's own layout, so du measures exactly the mounts the shell has. */
  layout: WorkspaceFsLayout;
}) {
  return defineCommand(DU_COMMAND.name, async (args, ctx) => {
    const fallback = async () => {
      if (ctx.origCommand === undefined) {
        return {
          exitCode: 1,
          stderr: `${DU_COMMAND.name}: unsupported arguments\n`,
          stdout: "",
        };
      }
      return await ctx.origCommand(args);
    };

    const parsed = parseDuArgs(args);
    if (parsed === null) {
      return await fallback();
    }

    const operands: DuOperand[] = [];
    const hostCwd = hostPathOf(ctx.fs.resolvePath(ctx.cwd, "."));
    for (const operand of parsed.operands.length > 0
      ? parsed.operands
      : ["."]) {
      // An operand spelled the way this computer spells a path names the
      // same file as its shell spelling and meets the same rules, rather
      // than reading as a name in the working folder that nothing holds.
      const resolved = resolveOperand(
        layout,
        operand,
        shellPathOfHostSpelling(operand, { hostCwd }) ??
          ctx.fs.resolvePath(ctx.cwd, operand),
      );
      if (resolved === null) {
        return await fallback();
      }
      if (resolved.kind === "mounts") {
        // The sandbox leaves out a mount whose folder is gone from disk, so
        // it is not one of the directory's children here either.
        const present = await Promise.all(
          resolved.children.map((child) =>
            fs.stat(child.hostPath).then(
              () => true,
              () => false,
            ),
          ),
        );
        resolved.children = resolved.children.filter(
          (_child, index) => present[index],
        );
      }
      operands.push(resolved);
    }

    return await runInWorker(
      {
        bounds: walkBounds(layout),
        maxOutput: ctx.limits.maxOutputSize,
        operands,
        options: parsed.options,
      },
      ctx.signal,
    );
  });
}

/**
 * The GNU spellings agents write, or null for anything else, which leaves the
 * command to just-bash's `du`.
 */
export function parseDuArgs(
  args: readonly string[],
): null | { operands: string[]; options: DuOptions } {
  const options: DuOptions = {
    all: false,
    apparent: false,
    grandTotal: false,
    human: false,
    maxDepth: Number.POSITIVE_INFINITY,
    unit: 1024,
  };
  let summarize = false;
  const operands: string[] = [];

  const setDepth = (value: string | undefined) => {
    if (value === undefined || !/^\d+$/.test(value)) {
      return false;
    }
    options.maxDepth = Number(value);
    return true;
  };

  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      operands.push(...args.slice(index + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      operands.push(arg);
      continue;
    }
    if (arg.startsWith("--")) {
      const [name, inline] = arg.split("=", 2);
      switch (name) {
        case "--all": {
          options.all = true;
          break;
        }
        case "--apparent-size": {
          options.apparent = true;
          break;
        }
        case "--bytes": {
          options.apparent = true;
          options.unit = 1;
          break;
        }
        case "--human-readable": {
          options.human = true;
          break;
        }
        case "--max-depth": {
          const value = inline ?? args[++index];
          if (!setDepth(value)) {
            return null;
          }
          break;
        }
        case "--one-file-system": {
          break;
        }
        case "--summarize": {
          summarize = true;
          break;
        }
        case "--total": {
          options.grandTotal = true;
          break;
        }
        default: {
          return null;
        }
      }
      continue;
    }

    const cluster = arg.slice(1);
    for (let position = 0; position < cluster.length; position++) {
      const flag = cluster[position];
      switch (flag) {
        case "a": {
          options.all = true;
          break;
        }
        case "b": {
          options.apparent = true;
          options.unit = 1;
          break;
        }
        case "c": {
          options.grandTotal = true;
          break;
        }
        case "d": {
          // The value is the rest of the cluster (`-d1`) or the next argument.
          const rest = cluster.slice(position + 1);
          if (!setDepth(rest === "" ? args[++index] : rest)) {
            return null;
          }
          position = cluster.length;
          break;
        }
        case "h": {
          options.human = true;
          break;
        }
        case "k": {
          options.unit = 1024;
          break;
        }
        case "m": {
          options.unit = 1024 * 1024;
          break;
        }
        case "s": {
          summarize = true;
          break;
        }
        case "x": {
          break;
        }
        default: {
          return null;
        }
      }
    }
  }

  if (summarize) {
    options.maxDepth = 0;
  }
  return { operands, options };
}

/**
 * Map one operand onto the disk, or null when it is something only the
 * shell's own filesystem can answer.
 */
function resolveOperand(
  layout: WorkspaceFsLayout,
  display: string,
  path: string,
): DuOperand | null {
  const owner = resolveHostPath(layout, path);
  if (owner !== null) {
    const hostPath = resolveReadOnlyHostPath(layout, path);
    if (hostPath === null) {
      // A path the rules keep from the agent is refused, as `ls` and `rg`
      // refuse it; a symlink out of its mount reads as absent.
      const refusal = operandRefusal(layout, path);
      return refusal === undefined
        ? { display, kind: "missing" }
        : { display, kind: "refused", refusal };
    }
    return { display, hostPath: whereItIs(hostPath), kind: "path" };
  }

  // A folder outside every mount that the rules ask about or close is
  // refused the same way, the app's own data around a mount included.
  const outside = hostPathOf(path);
  const refusal =
    outsideFolderRefusal(layout, path, "read") ??
    (existsSync(outside) &&
    reachOf(layout.rules, outside, "read").level === "never"
      ? ruleRefusal({
          hostPath: outside,
          op: "read",
          rules: layout.rules,
          spell: shellPath,
        })
      : undefined);
  if (refusal !== undefined) {
    return { display, kind: "refused", refusal };
  }

  // A directory above mounts, such as `/Users`, holds mounts but no files of
  // its own as far as the layout knows.
  // Its mounts are listed as its children when they sit directly inside it;
  // anything deeper is left to just-bash, which knows the whole tree.
  const inside = [layout.chat, ...otherFolders(layout), ...layout.temp].filter(
    (mount) => shellPathWithin(path, mount.shellRoot) !== null,
  );
  // A folder outside every mount that holds none is measured on the disk,
  // as the shell reads it there, where the rules allow reading it.
  if (
    inside.length === 0 &&
    process.platform !== "win32" &&
    reachOf(layout.rules, hostPathOf(path), "read").level === "allow"
  ) {
    return { display, hostPath: whereItIs(hostPathOf(path)), kind: "path" };
  }
  const direct = inside.filter((mount) => {
    const relative = shellPathWithin(path, mount.shellRoot);
    return relative !== null && /^\/[^/]+$/.test(relative);
  });
  if (direct.length === 0 || direct.length !== inside.length) {
    return null;
  }
  const base = display.replace(/\/+$/, "");
  return {
    children: direct
      .map((mount) => {
        const name = mount.shellRoot.slice(
          mount.shellRoot.lastIndexOf("/") + 1,
        );
        return {
          display: `${base}/${name}`,
          hostPath: whereItIs(mount.hostRoot),
        };
      })
      .toSorted((a, b) => (a.display < b.display ? -1 : 1)),
    display,
    kind: "mounts",
  };
}

/**
 * A path as the walk spells it, where the folder holding it really is, so
 * what it walks below compares with the app's own data as the rules do. The
 * path itself is not followed: `du` measures a link as a link. One that is no
 * link is resolved whole, since its own name can be a Windows short name.
 */
function whereItIs(hostPath: string): string {
  if (process.platform === "win32" && !isLink(hostPath)) {
    return realHostPath(hostPath);
  }
  return nodePath.join(
    realHostPath(nodePath.dirname(hostPath)),
    nodePath.basename(hostPath),
  );
}

function isLink(hostPath: string): boolean {
  try {
    return lstatSync(hostPath).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The walk itself, as source for an `eval` worker so it needs no file of its
 * own in the packaged app. Synchronous calls are the point: they block only
 * this thread.
 */
const DU_WORKER_SOURCE = String.raw`
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const path = require("node:path");

// Under Electron, fs reads an .asar archive as a folder of the files packed in
// it, so every Electron app's app.asar would be counted twice, once as the
// file it is and again as the folder Electron shows, and an archive entry can
// claim any size at all (one in Figma's says 4 GiB). This thread only reads
// the user's disk, so it reads it as it is. The setting is this thread's own.
process.noAsar = true;

const { bounds, maxOutput, operands, options, windows } = workerData;
const lines = [];
const errors = [];
const seenLinks = new Set();
let outputBytes = 0;
let exitCode = 0;

class OutputLimit extends Error {}

function reason(error) {
  switch (error && error.code) {
    case "EACCES":
    case "EPERM":
      return "Permission denied";
    case "ENOENT":
      return "No such file or directory";
    case "ENOTDIR":
      return "Not a directory";
    case "ELOOP":
      return "Too many levels of symbolic links";
    default:
      return (error && error.code) || "unreadable";
  }
}

function usage(stat) {
  if (!stat.isDirectory() && stat.nlink > 1) {
    const key = stat.dev + ":" + stat.ino;
    if (seenLinks.has(key)) return 0;
    seenLinks.add(key);
  }
  // GNU's apparent size is what files and links hold; a directory's own size
  // is a property of the filesystem, not of anything in it.
  if (options.apparent) return stat.isDirectory() ? 0 : stat.size;
  if (windows || typeof stat.blocks !== "number") {
    // No block counts to read: round to an NTFS cluster, except a link, whose
    // target is stored in the file table rather than in a cluster.
    if (stat.isSymbolicLink()) return 0;
    return Math.ceil(stat.size / 4096) * 4096;
  }
  return stat.blocks * 512;
}

function human(bytes) {
  if (bytes < 1024) return String(bytes);
  const units = ["K", "M", "G", "T", "P", "E"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  if (value < 10) {
    const rounded = Math.ceil(value * 10) / 10;
    if (rounded < 10) return rounded.toFixed(1) + units[unit];
    value = rounded;
  }
  const whole = Math.ceil(value);
  if (whole >= 1024 && unit < units.length - 1) return "1.0" + units[unit + 1];
  return whole + units[unit];
}

function format(bytes) {
  return options.human ? human(bytes) : String(Math.ceil(bytes / options.unit));
}

function emit(bytes, display) {
  const line = format(bytes) + "\t" + display + "\n";
  outputBytes += Buffer.byteLength(line);
  if (outputBytes > maxOutput) throw new OutputLimit();
  lines.push(line);
}

function child(display, name) {
  return display === "/" ? "/" + name : display.replace(/\/+$/, "") + "/" + name;
}

// As foldPath in host-path.ts does.
const fold = (hostPath) =>
  windows
    ? hostPath.toLowerCase()
    : process.platform === "darwin"
      ? hostPath.normalize("NFC").toLowerCase()
      : hostPath;
const closed = new Set(bounds.closed.map(fold));
const open = bounds.open.map(fold);
const named = new Set(bounds.named.map(fold));
const guarded = new Set(bounds.guarded.map(fold));
const skipped = [];
const asked = [];

function holds(root, hostPath) {
  return (
    hostPath === root ||
    hostPath.startsWith(root.endsWith(path.sep) ? root : root + path.sep)
  );
}

// The app's own data: a path whose deepest holder among the closed folders
// and what opens in them is closed, and which holds nothing that opens.
function leftOut(hostPath) {
  const folded = fold(hostPath);
  let holder = folded;
  while (!closed.has(holder) && holder !== path.dirname(holder)) {
    holder = path.dirname(holder);
  }
  let isClosed = closed.has(holder);
  let deepest = isClosed ? holder.length : -1;
  for (const opened of open) {
    if (holds(opened, folded) && opened.length >= deepest) {
      deepest = opened.length;
      isClosed = false;
    }
  }
  return isClosed && !open.some((opened) => holds(folded, opened));
}

function walk(hostPath, display, depth) {
  let stat;
  try {
    stat = fs.lstatSync(hostPath);
  } catch (error) {
    errors.push("du: cannot access '" + display + "': " + reason(error) + "\n");
    exitCode = 1;
    return 0;
  }
  let total = usage(stat);
  if (stat.isDirectory()) {
    let names = [];
    try {
      names = fs.readdirSync(hostPath);
    } catch (error) {
      errors.push("du: cannot read directory '" + display + "': " + reason(error) + "\n");
      exitCode = 1;
    }
    names.sort();
    for (const name of names) {
      const entry = path.join(hostPath, name);
      if (leftOut(entry)) {
        if (named.has(fold(entry))) skipped.push(child(display, name));
        continue;
      }
      if (guarded.has(fold(entry))) {
        asked.push(child(display, name));
        continue;
      }
      total += walk(entry, child(display, name), depth + 1);
    }
    if (depth <= options.maxDepth) emit(total, display);
  } else if (depth === 0 || (options.all && depth <= options.maxDepth)) {
    emit(total, display);
  }
  return total;
}

let grand = 0;
try {
  for (const operand of operands) {
    if (operand.kind === "missing") {
      errors.push("du: cannot access '" + operand.display + "': No such file or directory\n");
      exitCode = 1;
    } else if (operand.kind === "refused") {
      errors.push("du: cannot access '" + operand.display + "': Permission denied\n" + operand.refusal + "\n");
      exitCode = 1;
    } else if (operand.kind === "path") {
      grand += walk(operand.hostPath, operand.display, 0);
    } else {
      let total = 0;
      for (const root of operand.children) {
        total += walk(root.hostPath, root.display, 1);
      }
      if (options.maxDepth >= 0) emit(total, operand.display);
      grand += total;
    }
  }
  if (options.grandTotal) emit(grand, "total");
  if (skipped.length > 0) {
    errors.push(
      "du: left out " + skipped.map((shown) => "'" + shown + "'").join(", ") +
        ", which need the person's yes, so their size isn't counted; du each one by name to ask\n",
    );
  }
  if (asked.length > 0) {
    errors.push(
      "du: left out " + asked.map((shown) => "'" + shown + "'").join(", ") +
        ", which macOS asks the person about before the app reads inside; du one by name to measure it\n",
    );
  }
  parentPort.postMessage({ exitCode, stderr: errors.join(""), stdout: lines.join("") });
} catch (error) {
  if (!(error instanceof OutputLimit)) throw error;
  parentPort.postMessage({
    exitCode: 126,
    stderr: "du: output size limit exceeded (" + maxOutput + " bytes)\n",
    stdout: "",
  });
}
`;

async function runInWorker(
  input: {
    bounds: ReturnType<typeof walkBounds>;
    maxOutput: number;
    operands: DuOperand[];
    options: DuOptions;
  },
  signal: AbortSignal | undefined,
): Promise<{ exitCode: number; stderr: string; stdout: string }> {
  const worker = new Worker(DU_WORKER_SOURCE, {
    eval: true,
    workerData: {
      ...input,
      windows: process.platform === "win32",
    },
  });

  return await new Promise((resolve) => {
    function finish(result: {
      exitCode: number;
      stderr: string;
      stdout: string;
    }) {
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    }
    function onAbort() {
      void worker.terminate();
      finish({ exitCode: 130, stderr: "", stdout: "" });
    }
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.once(
      "message",
      (result: { exitCode: number; stderr: string; stdout: string }) => {
        finish(result);
      },
    );
    worker.once("error", () => {
      finish({
        exitCode: 1,
        stderr: `${DU_COMMAND.name}: the walk stopped unexpectedly\n`,
        stdout: "",
      });
    });
  });
}
