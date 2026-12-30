import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";

/**
 * Loaded ahead of the workspace's host (`node --import`) in a test that ends
 * it between two writes to a file: every call that changes a file or folder
 * under the folder the crash names is counted, and at the one it names the
 * process ends itself with SIGKILL, which runs nothing and waits for
 * nothing. The process is told where by the `crash-at` event the host's
 * entry (`host-child-process.ts`) emits, whenever its test sends one.
 */
export interface CrashPoint {
  /** How many such calls go through before it. */
  after: number;
  /** Before the call, once it is made, or with half of what it writes in the file. */
  how: "after" | "before" | "halfway";
  /** Where the call it ended at is written, for the test to say. */
  note: string;
  /** Only calls under this folder count. */
  under: string;
}

let point: CrashPoint | undefined;
let made = 0;
/** The file each open handle is of. */
const pathOf = new WeakMap<object, string>();
const pathOfNumber = new Map<number, string>();

process.on("crash-at", (told: CrashPoint) => {
  point = told;
  made = 0;
});

const real = { writeFileSync: fs.writeFileSync };

function end(what: string): never {
  if (point) {
    real.writeFileSync(point.note, what);
  }
  process.kill(process.pid, "SIGKILL");
  // The signal lands within moments; nothing else of this thread runs until then.
  for (;;) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
}

/** Counts a call on `file`; answers how to end at it where it is the one. */
function crashHere(file: unknown): CrashPoint["how"] | undefined {
  if (
    point === undefined ||
    typeof file !== "string" ||
    path.relative(point.under, file).startsWith("..")
  ) {
    return undefined;
  }
  made += 1;
  return made > point.after ? point.how : undefined;
}

const half = (data: unknown): string | Uint8Array | undefined =>
  typeof data === "string"
    ? data.slice(0, Math.floor(data.length / 2))
    : data instanceof Uint8Array
      ? data.subarray(0, Math.floor(data.length / 2))
      : undefined;

type Call = (...args: unknown[]) => unknown;

const isWriting = (flags: unknown) =>
  typeof flags === "number"
    ? (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0
    : typeof flags === "string" && /[wa+]/.test(flags);

/** Puts a counted call in place of `target[name]`; `fileOf` says which file a call is on, none where it changes nothing. */
function count(
  target: object,
  name: string,
  style: "callback" | "promise" | "sync",
  fileOf: (self: object, args: unknown[]) => unknown,
  { data }: { data?: number } = {},
): void {
  // `as`: each is a function of node:fs, called with what it was called with.
  const call = Reflect.get(target, name) as Call | undefined;
  if (typeof call !== "function") {
    return;
  }
  const counted = function (this: object, ...args: unknown[]): unknown {
    const file = fileOf(this, args);
    const how = file === undefined ? undefined : crashHere(file);
    if (how === undefined) {
      return call.apply(this, args);
    }
    const what = `${how} ${name} ${String(file)}`;
    if (how === "before") {
      return end(what);
    }
    const part =
      how === "halfway" && data !== undefined ? half(args[data]) : undefined;
    const given =
      part === undefined || data === undefined ? args : args.with(data, part);
    if (style === "callback") {
      return call.apply(
        this,
        given.with(-1, () => end(what)),
      );
    }
    const answer = call.apply(this, given);
    return style === "sync"
      ? end(what)
      : (answer as Promise<unknown>).then(
          () => end(what),
          () => end(what),
        );
  };
  Object.defineProperty(counted, "name", { value: name });
  Reflect.set(target, name, counted);
}

const WRITES = { appendFile: 1, writeFile: 1 };
const CHANGES = [
  "copyFile",
  "cp",
  "link",
  "mkdir",
  "mkdtemp",
  "rename",
  "rm",
  "rmdir",
  "symlink",
  "truncate",
  "unlink",
];
const first = (_: object, [file]: unknown[]) =>
  file instanceof URL ? file.pathname : file;
/** The second path of a call that makes one from another. */
const made2 = new Set(["copyFile", "cp", "link", "rename", "symlink"]);

for (const [target, style] of [
  [fs.promises, "promise"],
  [fs, "callback"],
  [fs, "sync"],
] as const) {
  const suffix = style === "sync" ? "Sync" : "";
  for (const [name, data] of Object.entries(WRITES)) {
    count(
      target,
      name + suffix,
      style,
      (_, [file]) =>
        typeof file === "number" ? pathOfNumber.get(file) : first(_, [file]),
      { data },
    );
  }
  for (const name of CHANGES) {
    count(target, name + suffix, style, (_, args) =>
      made2.has(name) ? args[1] : args[0],
    );
  }
}

for (const name of ["write", "writev", "ftruncate"]) {
  count(fs, name, "callback", (_, [fd]) => pathOfNumber.get(Number(fd)));
  count(fs, `${name}Sync`, "sync", (_, [fd]) => pathOfNumber.get(Number(fd)));
}

// Opening one to write makes it, and says which file a handle is of.
const openSync = fs.openSync;
fs.openSync = (...args: Parameters<typeof openSync>) => {
  const fd = openSync(...args);
  if (isWriting(args[1])) {
    pathOfNumber.set(fd, String(args[0]));
    if (crashHere(String(args[0])) !== undefined) {
      end(`after openSync ${String(args[0])}`);
    }
  }
  return fd;
};
const open = fs.open as Call;
// `as`: the overloads of `open`, each passed on as it was called.
fs.open = ((...args: unknown[]) => {
  const answered = args.at(-1) as (error: unknown, fd: number) => void;
  open(...args.slice(0, -1), (error: unknown, fd: number) => {
    if (!error && isWriting(args[1])) {
      pathOfNumber.set(fd, String(args[0]));
      if (crashHere(String(args[0])) !== undefined) {
        end(`after open ${String(args[0])}`);
      }
    }
    answered(error, fd);
  });
}) as typeof fs.open;

const openHandle = fs.promises.open;
let handles = false;
fs.promises.open = async (...args: Parameters<typeof openHandle>) => {
  const handle = await openHandle(...args);
  if (!handles) {
    handles = true;
    // `as`: a handle's methods are its class's.
    const methods = Object.getPrototypeOf(handle) as object;
    const file = (self: object) => pathOf.get(self);
    for (const name of ["appendFile", "write", "writeFile"]) {
      count(methods, name, "promise", file, { data: 0 });
    }
    for (const name of ["datasync", "sync", "truncate", "writev"]) {
      count(methods, name, "promise", file);
    }
  }
  if (isWriting(args[1])) {
    pathOf.set(handle, String(args[0]));
    if (crashHere(String(args[0])) !== undefined) {
      end(`after open ${String(args[0])}`);
    }
  }
  return handle;
};

syncBuiltinESMExports();
