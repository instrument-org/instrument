import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";

import {
  type DraftOnDisk,
  readDraftsSync,
  writeDraftFile,
} from "./drafts/draft-folder";
import {
  projectFoldersFileIn,
  rewriteProjectFolderPathsSync,
} from "./chat/project-folders-file";
import { foldPath, hostPathWithin, realHostPath } from "./host-path";
import {
  type JsonRecord,
  readJsonRecordSync,
  setAsideDamagedRecordSync,
  updateJsonRecordSync,
} from "./json-record-file";
import { rewriteMovedOutputsSync } from "./moved-outputs";

/**
 * One move of a folder made on this computer: what was under `from` and is
 * not there now is under `to`, at the same place below it. A folder whose
 * entries went to several places is one move per place.
 */
export interface PathMove {
  from: string;
  to: string;
}

/**
 * A move said ahead. `permissionsFollowed` once Settings › Permissions has
 * followed it while another file had yet to: followed again, the move would
 * carry a rule given since to whatever has the old name.
 */
export interface NotedMove extends PathMove {
  permissionsFollowed?: true;
}

/**
 * A rewrite for a store the app keeps that this package does not open: where
 * the person left off in a window, or the files they opened lately. Handed
 * the workspace's machine folder, the moves and where a path is after them,
 * it answers what it did in the same words as the rest, and reports rather
 * than throws.
 */
export type StoredPathRewrite = (moved: {
  machineDir: string;
  moves: readonly PathMove[];
  where: (hostPath: string) => string;
}) => string[];

/**
 * Every store registered with `registerStoredPaths`, by name, so one
 * registered again replaces itself rather than running twice.
 */
const registered = new Map<string, StoredPathRewrite>();

/**
 * Adds a store whose paths every `rewriteStoredPaths` writes where they went,
 * whichever move calls it. The app registers its stores once,
 * before anything that moves a folder runs, so no caller has to remember
 * them. Outside the app (this package's own tests, a script) none is
 * registered, and only the stores this package opens are rewritten. Answers
 * a function that takes the store out again.
 */
export function registerStoredPaths(
  name: string,
  rewrite: StoredPathRewrite,
): () => void {
  registered.set(name, rewrite);
  return () => {
    if (registered.get(name) === rewrite) {
      registered.delete(name);
    }
  };
}

/**
 * How many moves one path is followed through: a folder moved twice (a
 * chat's work out of the workspace, then the workspace itself) is found in
 * two steps, and a recorded loop stops here.
 */
const MAX_MOVES_FOLLOWED = 4;

/**
 * Where a folder the app stored the path of has gone, written into the
 * files holding those paths, once, by what moved it. Called
 * after the move rather than before, so only a move that happened is
 * written, and a path whose entry was left behind keeps the place it has.
 *
 * What the app stores the path of, all of it on this computer:
 *
 * - Settings › Permissions: the folder rules the person added, the folders
 *   and files opened to one chat, the folders they said not now to, and the
 *   folders granted under each project by builds before 3.0.
 * - Each project's folders on this computer, in `project-folders.json`.
 * - Where each file a 1.x task handed over went, in `moved-outputs.json`.
 * - A file or folder attached to a draft, in its `DRAFT.md`.
 * - Every store registered with `registerStoredPaths`, which the app keeps
 *   and this does not open.
 *
 * The moves said ahead (`noteMovesAhead`) are written with `moves`, and
 * taken off that list once written, so a move a launch was cut off after,
 * before its paths were written, is written by the next launch's first
 * rewrite.
 *
 * Safe to run again, and safe to run with moves an earlier launch already
 * wrote: a path is rewritten only when what it names is gone and the place
 * a move leads to is there, so a path already rewritten is left alone. A
 * file that cannot be read is left as it is for the next launch; nothing
 * here throws.
 */
export function rewriteStoredPaths({
  machineDir,
  moves,
  rootDir,
}: {
  machineDir: string;
  moves: readonly PathMove[];
  rootDir: string;
}): string[] {
  const done: string[] = [];
  const ahead = readMovesAhead(machineDir, done);
  const isGiven = isOneOf(moves);
  const all = [...moves, ...ahead.filter((move) => !isGiven(move))];
  if (all.length === 0) {
    return done;
  }
  rewriteAll({ ahead, done, machineDir, moves: all, rootDir });
  if (ahead.length > 0) {
    takeOffMovesAhead(machineDir, ahead, done);
  }
  return done;
}

/**
 * Says moves a step is about to make, before it makes them, or the person
 * just made in Files, in the order they were last made, on this
 * computer's list (`storedPathMoves`) that the next `rewriteStoredPaths`
 * writes and takes them off. A list a power cut left damaged is set aside
 * and started again. Answers what went wrong, where the list could
 * not be written: the step then moves anyway, and its own rewrite after
 * still writes the paths unless the launch is cut off in between.
 */
export function noteMovesAhead(
  machineDir: string,
  moves: readonly PathMove[],
): string[] {
  if (moves.length === 0) {
    return [];
  }
  const file = movesAheadFile(machineDir);
  const isNotedAgain = isOneOf(moves);
  try {
    setAsideDamagedRecordSync(file);
    updateJsonRecordSync(file, (held) => {
      const noted = movesIn(held);
      return {
        moves: [
          ...noted.filter((each) => !isNotedAgain(each)),
          ...moves.map(({ from, to }) => ({ from, to })),
        ],
      };
    });
    return [];
  } catch (error) {
    return [`could not note the moves ahead in ${file} (${String(error)})`];
  }
}

function movesAheadFile(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.storedPathMoves);
}

/**
 * Takes moves off that list, once everything that keeps their paths has
 * followed them by another way. Answers what went wrong, where the list could
 * not be written: writing the moves again at the next launch is harmless.
 */
export function forgetMovesAhead(
  machineDir: string,
  moves: readonly PathMove[],
): string[] {
  const done: string[] = [];
  takeOffMovesAhead(machineDir, moves, done);
  return done;
}

/** The moves said ahead and not yet written; none where the list cannot be read. */
export function readMovesAhead(
  machineDir: string,
  done: string[],
): NotedMove[] {
  const file = movesAheadFile(machineDir);
  const read = readJsonRecordSync(file);
  if (read.kind === "unreadable") {
    done.push(`left ${file} as it is (${String(read.cause)})`);
    return [];
  }
  return read.kind === "read" ? movesIn(read.record) : [];
}

/** Marks moves said ahead as followed by Settings › Permissions (`NotedMove`). */
export function markPermissionsFollowed(
  machineDir: string,
  moves: readonly PathMove[],
): void {
  const isFollowed = isOneOf(moves);
  updateJsonRecordSync(movesAheadFile(machineDir), (held) => ({
    moves: movesIn(held).map((noted) =>
      isFollowed(noted) ? { ...noted, permissionsFollowed: true } : noted,
    ),
  }));
}

/** Takes `written` off the list of moves said ahead, and the list away once it is empty. */
function takeOffMovesAhead(
  machineDir: string,
  written: readonly PathMove[],
  done: string[],
) {
  const file = movesAheadFile(machineDir);
  const isWritten = isOneOf(written);
  try {
    const left = updateJsonRecordSync(file, (held) => {
      const still = movesIn(held).filter((move) => !isWritten(move));
      return { moves: still.length > 0 ? still : undefined };
    });
    if (Object.keys(left).length === 0) {
      fs.rmSync(file, { force: true });
    }
  } catch (error) {
    done.push(`left ${file} as it is (${String(error)})`);
  }
}

/** The moves a list of moves said ahead has, each entry not shaped as one skipped. */
function movesIn(held: Record<string, unknown>): NotedMove[] {
  if (!Array.isArray(held.moves)) {
    return [];
  }
  return held.moves.flatMap((move: unknown) =>
    isRecord(move) &&
    typeof move.from === "string" &&
    typeof move.to === "string"
      ? [
          {
            from: move.from,
            to: move.to,
            ...(move.permissionsFollowed === true
              ? { permissionsFollowed: true }
              : {}),
          },
        ]
      : [],
  );
}

/** Asks whether a move is one of `moves`. */
function isOneOf(moves: readonly PathMove[]): (move: PathMove) => boolean {
  const keyOf = ({ from, to }: PathMove) => `${from}\0${to}`;
  const keys = new Set(moves.map(keyOf));
  return (move) => keys.has(keyOf(move));
}

/** Every store's paths where `moves` took them, `ahead` the ones of those said ahead. */
function rewriteAll({
  ahead,
  done,
  machineDir,
  moves,
  rootDir,
}: {
  ahead: readonly NotedMove[];
  done: string[];
  machineDir: string;
  moves: readonly PathMove[];
  rootDir: string;
}) {
  const where = (hostPath: string) => movedTo(hostPath, moves);
  const isFollowed = isOneOf(ahead.filter((move) => move.permissionsFollowed));
  rewritePermissions({
    done,
    machineDir,
    where: permissionPathAfter(
      ahead.filter((move) => !move.permissionsFollowed),
      moves.filter((move) => !isFollowed(move)),
    ),
  });
  rewriteProjectFolders({ done, machineDir, where });
  rewriteMovedOutputs({ done, machineDir, where });
  for (const entry of readDraftsSync(rootDir)) {
    rewriteDraftContext({ done, entry, where });
  }
  done.push(...rewriteStores(registered, { machineDir, moves }));
}

/** Each of `stores` written where `moves` took its paths, saying what it did. */
function rewriteStores(
  stores: ReadonlyMap<string, StoredPathRewrite>,
  { machineDir, moves }: { machineDir: string; moves: readonly PathMove[] },
): string[] {
  const done: string[] = [];
  if (moves.length === 0) {
    return done;
  }
  const where = (hostPath: string) => movedTo(hostPath, moves);
  for (const [name, rewrite] of stores) {
    try {
      done.push(...rewrite({ machineDir, moves, where }));
    } catch (error) {
      done.push(`left the app's ${name} store as it is (${String(error)})`);
    }
  }
  return done;
}

/** Settings › Permissions, every path it holds where that path is now. */
function rewritePermissions({
  done,
  machineDir,
  where,
}: {
  done: string[];
  machineDir: string;
  where: (hostPath: string) => string;
}) {
  const file = path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.permissions);
  if (readJsonRecordSync(file).kind !== "read") {
    return;
  }
  let rewritten = 0;
  try {
    updateJsonRecordSync(file, (held) => {
      const moved = permissionsAfterMove(held, where);
      ({ rewritten } = moved);
      return rewritten > 0 ? moved.next : undefined;
    });
  } catch (error) {
    done.push(`left ${file} as it is (${String(error)})`);
    return;
  }
  if (rewritten > 0) {
    done.push(
      `wrote ${rewritten.toString()} path(s) where they went in ${file}`,
    );
  }
}

/**
 * What of the permissions file names a path, with each path where `where`
 * says it is now: how many moved, and the chats with one that did.
 */
export function permissionsAfterMove(
  record: JsonRecord,
  where: (hostPath: string) => string,
): { chats: string[]; next: JsonRecord; rewritten: number } {
  let rewritten = 0;
  const movedPath = (held: unknown, key: string): unknown => {
    if (!isRecord(held) || typeof held[key] !== "string") {
      return held;
    }
    const to = where(held[key]);
    if (to === held[key]) {
      return held;
    }
    rewritten += 1;
    return { ...held, [key]: to };
  };
  /** One chat's grants and the folders it said no to, where those are now. */
  const movedChat = (chat: unknown): unknown => {
    if (!isRecord(chat)) {
      return chat;
    }
    return {
      ...chat,
      ...(Array.isArray(chat.denials)
        ? {
            denials: chat.denials.map((denial: unknown) =>
              isRecord(denial) && denial.kind === "folder"
                ? movedPath(denial, "target")
                : denial,
            ),
          }
        : {}),
      ...(Array.isArray(chat.grants)
        ? {
            grants: chat.grants.map((grant: unknown) =>
              movedPath(grant, "path"),
            ),
          }
        : {}),
    };
  };
  /** One project's granted folders, where those are now. */
  const movedProject = (project: unknown): unknown =>
    isRecord(project) && Array.isArray(project.folders)
      ? {
          ...project,
          folders: project.folders.map((folder: unknown) =>
            movedPath(folder, "path"),
          ),
        }
      : project;
  /**
   * The folder rules, where those are now. One that lands on a path another
   * rule names (left from a folder that was there before) leaves the stricter
   * of the two, since the first of two at one path would decide.
   */
  const movedRules = (rules: unknown[]): unknown[] => {
    const next: unknown[] = [];
    for (const rule of rules) {
      const moved = movedPath(rule, "path");
      const at = next.findIndex((other) => samePathRule(other, moved));
      if (at === -1) {
        next.push(moved);
      } else if (strictness(moved) > strictness(next[at])) {
        next[at] = moved;
      }
    }
    return next;
  };
  const chats: string[] = [];
  const next = {
    ...(Array.isArray(record.folders)
      ? { folders: movedRules(record.folders) }
      : {}),
    ...(isRecord(record.chats)
      ? {
          chats: Object.fromEntries(
            Object.entries(record.chats).map(([chatId, chat]) => {
              const before = rewritten;
              const moved = movedChat(chat);
              if (rewritten > before) {
                chats.push(chatId);
              }
              return [chatId, moved];
            }),
          ),
        }
      : {}),
    ...(isRecord(record.projects)
      ? {
          projects: Object.fromEntries(
            Object.entries(record.projects).map(([projectId, project]) => [
              projectId,
              movedProject(project),
            ]),
          ),
        }
      : {}),
    // Where a build that called projects topics kept them, until the
    // file is next written under `projects`.
    ...(isRecord(record.topics)
      ? {
          topics: Object.fromEntries(
            Object.entries(record.topics).map(([projectId, project]) => [
              projectId,
              movedProject(project),
            ]),
          ),
        }
      : {}),
  };
  return { chats, next, rewritten };
}

/** Whether two folder rules name one path. */
function samePathRule(a: unknown, b: unknown): boolean {
  return (
    isRecord(a) &&
    isRecord(b) &&
    typeof a.path === "string" &&
    typeof b.path === "string" &&
    hostPathWithin(a.path, b.path) === "/"
  );
}

/** How much a folder rule closes, a level this build doesn't know read as Not allowed. */
function strictness(rule: unknown): number {
  const level = isRecord(rule) ? rule.level : undefined;
  return level === "allow" ? 0 : level === "ask" ? 1 : 2;
}

/** Each project's folders on this computer, where those are now. */
function rewriteProjectFolders({
  done,
  machineDir,
  where,
}: {
  done: string[];
  machineDir: string;
  where: (hostPath: string) => string;
}) {
  const file = projectFoldersFileIn(machineDir);
  let rewritten: number;
  try {
    rewritten = rewriteProjectFolderPathsSync(machineDir, where);
  } catch (error) {
    done.push(`left ${file} as it is (${String(error)})`);
    return;
  }
  if (rewritten > 0) {
    done.push(
      `wrote ${rewritten.toString()} path(s) where they went in ${file}`,
    );
  }
}

/** Where each file a 1.x task handed over went, where that is now. */
function rewriteMovedOutputs({
  done,
  machineDir,
  where,
}: {
  done: string[];
  machineDir: string;
  where: (hostPath: string) => string;
}) {
  try {
    const rewritten = rewriteMovedOutputsSync(machineDir, where);
    if (rewritten > 0) {
      done.push(
        `wrote ${rewritten.toString()} handed-over file(s) where they went`,
      );
    }
  } catch (error) {
    done.push(`left the handed-over files as they are (${String(error)})`);
  }
}

/**
 * The files and folders one draft names by their absolute path where those
 * are now, so a draft carrying a file from the app's own folder still sends
 * that file after the folder moves. The front matter the build does not write is kept, and
 * `updated` stays as the file had it, so the rewrite does not move a draft to
 * the front of its chat's box.
 */
function rewriteDraftContext({
  done,
  entry,
  where,
}: {
  done: string[];
  entry: DraftOnDisk;
  where: (hostPath: string) => string;
}) {
  const context = entry.draft.context;
  if (!context) {
    return;
  }
  // Only an absolute path can have moved: what was pasted in is named
  // relative to the draft's folder and travels with it, and a place in the
  // workspace is named from its top level. A folder's line keeps its `/`.
  const moved = context.map((line) => {
    const bare = line.replace(/[/\\]+$/, "");
    return bare !== "" && path.isAbsolute(bare)
      ? `${where(bare)}${line.slice(bare.length)}`
      : line;
  });
  const rewritten = moved.filter(
    (line, index) => line !== context[index],
  ).length;
  if (rewritten === 0) {
    return;
  }
  try {
    writeDraftFile(entry.file, { ...entry.draft, context: moved });
  } catch (error) {
    done.push(`left ${entry.file} as it is (${String(error)})`);
    return;
  }
  done.push(
    `wrote ${rewritten.toString()} path(s) where they went in ${entry.file}`,
  );
}

/**
 * Where paths are after `moves` that were all made, one after another: each
 * move that holds a path is followed, whatever is at its old place now. The
 * moves are found by the folders above the path, so asking costs the same
 * however many there are.
 */
export function pathAfterMoves(
  moves: readonly PathMove[],
): (hostPath: string) => string {
  // By where both really are too: a rule named through a link
  // (`/tmp/a` for `/private/tmp/a`) holds the same folder.
  const given = movesByFolder(moves.map(({ from }) => from));
  const real = movesByFolder(moves.map(({ from }) => realHostPath(from)));
  return (hostPath) => {
    let at = hostPath;
    let next = 0;
    for (;;) {
      const index = Math.min(given(at, next), real(realHostPath(at), next));
      const move = moves[index];
      if (!move) {
        return at;
      }
      const within =
        hostPathWithin(move.from, at) ??
        hostPathWithin(realHostPath(move.from), realHostPath(at));
      if (within !== null) {
        // The folder itself with no slash after it, as a rule or grant is
        // looked up by its exact path.
        at = path.join(move.to, within === "/" ? "." : `.${within}`);
      }
      next = index + 1;
    }
  };
}

/**
 * Answers the first of `froms`, from `next` on, that a path is or is inside,
 * by its place in the list, or Infinity for none.
 */
function movesByFolder(
  froms: readonly string[],
): (hostPath: string, next: number) => number {
  const places = new Map<string, number[]>();
  for (const [index, from] of froms.entries()) {
    const folder = foldPath(path.resolve(from));
    const held = places.get(folder);
    if (held) {
      held.push(index);
    } else {
      places.set(folder, [index]);
    }
  }
  return (hostPath, next) => {
    let first = Infinity;
    let folder = foldPath(path.resolve(hostPath));
    for (;;) {
      const index = places.get(folder)?.find((place) => place >= next);
      first = Math.min(first, index ?? Infinity);
      const parent = path.dirname(folder);
      if (parent === folder) {
        return first;
      }
      folder = parent;
    }
  };
}

/**
 * Where paths in the permissions are after the moves said `ahead`, so a rule
 * stays on the folder the person set it on whatever has its old name since.
 * A move said ahead may not have been made: one that leads nowhere is
 * followed as `movedTo` follows `moves`, by what is there.
 */
export function permissionPathAfter(
  ahead: readonly PathMove[],
  moves: readonly PathMove[] = ahead,
): (hostPath: string) => string {
  const where = pathAfterMoves(ahead);
  return (hostPath) => {
    const at = where(hostPath);
    return at !== hostPath && fs.existsSync(at) ? at : movedTo(hostPath, moves);
  };
}

/**
 * Where a path is after `moves`: the path itself when what it names is
 * there or no move holds it, and otherwise the first place a move holding
 * it leads to that is there, the deepest move tried first. When none leads
 * anywhere, the deepest one's answer stands, so a move whose target is not
 * made yet still carries the path.
 */
export function movedTo(hostPath: string, moves: readonly PathMove[]): string {
  return follow(hostPath, moves, MAX_MOVES_FOLLOWED).path;
}

function follow(
  hostPath: string,
  moves: readonly PathMove[],
  budget: number,
): { found: boolean; path: string } {
  if (fs.existsSync(hostPath)) {
    return { found: true, path: hostPath };
  }
  if (budget === 0) {
    return { found: false, path: hostPath };
  }
  let fallback: { found: boolean; path: string } | undefined;
  for (const move of movesHolding(hostPath, moves)) {
    const next = follow(path.join(move.to, move.relative), moves, budget - 1);
    if (next.found) {
      return next;
    }
    fallback ??= next;
  }
  return fallback ?? { found: false, path: hostPath };
}

/** Every move holding a path, the deepest first. */
function movesHolding(
  hostPath: string,
  moves: readonly PathMove[],
): (PathMove & { relative: string })[] {
  return moves
    .flatMap((move) => {
      const relative = hostPathWithin(move.from, hostPath);
      return relative === null
        ? []
        : [{ ...move, relative: relative === "/" ? "." : `.${relative}` }];
    })
    .toSorted((a, b) => b.from.length - a.from.length);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
