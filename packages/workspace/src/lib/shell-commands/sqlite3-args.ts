import { openReachedFile, statReached } from "../reached-fs";
import { type ReachedPath } from "../workspace-fs-layout";

/** How many arguments each of sqlite3's options takes after itself. */
const VALUES: Record<string, number> = {
  cmd: 1,
  "cmdline-edit": 1,
  escape: 1,
  heap: 1,
  init: 1,
  key: 1,
  lookaside: 2,
  maxsize: 1,
  mmap: 1,
  newline: 1,
  nonce: 1,
  nullvalue: 1,
  pagecache: 2,
  screenwidth: 1,
  separator: 1,
  vfs: 1,
};

/**
 * What a sqlite3 command line opens: the database, its first operand (the
 * rest are SQL), and the file `-init` names, with where its options end and
 * the last of them that turns the header row on or off. Options are spelled
 * with one dash or two.
 */
function sqlite3Command(args: string[]): {
  databaseAt?: number;
  header?: string;
  init?: string;
  optionsEnd: number;
} {
  let header: string | undefined;
  let init: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (arg === "--") {
      return index + 1 < args.length
        ? { databaseAt: index + 1, header, init, optionsEnd: index }
        : { header, init, optionsEnd: index };
    }
    if (!/^-./.test(arg)) {
      return { databaseAt: index, header, init, optionsEnd: index };
    }
    const name = arg.replace(/^--?/, "");
    if (name === "init") {
      init = args[index + 1];
    }
    if (name === "header" || name === "noheader") {
      header = arg;
    }
    index += VALUES[name] ?? 0;
  }
  return { header, init, optionsEnd: args.length };
}

/** The database's path, or undefined for one in memory or named by a URI. */
function databasePath(args: string[]): string | undefined {
  const { databaseAt } = sqlite3Command(args);
  const database = databaseAt === undefined ? "" : (args[databaseAt] ?? "");
  return database === "" || /^(?::memory:$|file:)/.test(database)
    ? undefined
    : database;
}

/** The files a sqlite3 command line names, for the rules on reading. */
export function sqlite3Reads(args: string[]): string[] {
  const { databaseAt, init } = sqlite3Command(args);
  const uri = /^file:(?:\/\/[^/]*)?([^?#]+)/.exec(
    databaseAt === undefined ? "" : (args[databaseAt] ?? ""),
  )?.[1];
  return [databasePath(args), uri && decoded(uri), init].filter(
    (file): file is string => file !== undefined && file !== "",
  );
}

function decoded(uriPath: string): string {
  try {
    return decodeURIComponent(uriPath);
  } catch {
    return uriPath;
  }
}

/**
 * sqlite3's arguments as the program gets them. The empty `-init` file keeps
 * the person's own `~/.sqliterc` out of the agent's output, and `-batch` keeps
 * the box tables and notices for a person at a terminal out of it, which
 * Windows' null device counts as. A database the chat may only read opens
 * read-only. One in WAL mode opens by creating a `-shm` file beside it, which
 * the sandbox refuses and sqlite3 reports as "unable to open database file";
 * with no writes waiting in a `-wal`, the file alone is the whole database,
 * and `immutable` reads it as that. With some waiting, whoever is writing
 * keeps the `-shm` there to read. An output mode such as `-csv` puts the
 * header row back to that mode's own default, so `-header -csv` prints none;
 * the header option is said again after the last of them.
 */
export async function sqlite3ProgramArgs(
  args: string[],
  paths: {
    reached: (path: string) => ReachedPath | undefined;
    writeRefusal: (path: string) => string | undefined;
  },
  platform: NodeJS.Platform = process.platform,
): Promise<string[]> {
  const { databaseAt, header, init, optionsEnd } = sqlite3Command(args);
  const withHeader = (all: string[]) =>
    header === undefined ? all : all.toSpliced(optionsEnd, 0, header);
  const leading = [
    "-batch",
    ...(init === undefined
      ? ["-init", platform === "win32" ? "NUL" : "/dev/null"]
      : []),
  ];
  const database = databasePath(args);
  if (
    databaseAt === undefined ||
    database === undefined ||
    paths.writeRefusal(database) === undefined
  ) {
    return [...leading, ...withHeader(args)];
  }
  const file = paths.reached(database);
  const wal = file && paths.reached(`${file}-wal`);
  const wholeInFile =
    file !== undefined &&
    (await usesWal(file)) &&
    !(wal !== undefined && (await holdsBytes(wal)));
  return [
    ...leading,
    "-readonly",
    ...withHeader(
      wholeInFile ? args.with(databaseAt, immutableUri(file)) : args,
    ),
  ];
}

/** The database `sqlite3Reads` names, when a failure says it could not be written. */
export function sqlite3Unwritten(
  args: string[],
  stderr: string,
): string | undefined {
  // oxlint-disable-next-line studio/no-word-matching -- sqlite3's own fixed messages; it exits 1 for these as for any other error
  return /attempt to write a readonly database|unable to open database/.test(
    stderr,
  )
    ? databasePath(args)
    : undefined;
}

/** Whether the header says WAL mode (the read and write versions at 18 and 19 are 2). */
async function usesWal(file: ReachedPath): Promise<boolean> {
  try {
    await using handle = await openReachedFile(file);
    const versions = Buffer.alloc(2);
    await handle.read(versions, 0, 2, 18);
    return versions[0] === 2 && versions[1] === 2;
  } catch {
    return false;
  }
}

async function holdsBytes(file: ReachedPath): Promise<boolean> {
  try {
    return (await statReached(file)).size > 0;
  } catch {
    return false;
  }
}

function immutableUri(hostPath: string): string {
  const slashed = hostPath.replaceAll("\\", "/");
  const encoded = slashed
    .replaceAll("%", "%25")
    .replaceAll("?", "%3f")
    .replaceAll("#", "%23");
  return `file:${encoded.startsWith("/") ? "" : "/"}${encoded}?immutable=1`;
}
