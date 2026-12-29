import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { type DatabaseSync } from "node:sqlite";

import { foldText } from "@instrument-org/shared/name-match";
import { cluster } from "radashi";

import { numberedName, safeName } from "../folder-name";
import { APPLE_EPOCH, appleSeconds, isoWithOffset } from "./apple-dates";
import { VOICE_MEMOS_FOLDER } from "../permissions/ask-target";
import { expandHome, openProtectedDatabase } from "./protected-database";
import { FolderRefused, ToolRefusal } from "./tool";
import {
  atomAt,
  type Transcript,
  transcriptIn,
} from "./voice-memos-transcript";

/**
 * Reading Voice Memos' own library, read-only: the Core Data database it
 * lists recordings in, and the audio files beside it, which have each
 * recording's transcript inside them. Voice Memos has no scripting, so its
 * files are the one way in, and macOS protects their folder.
 *
 * Apple documents none of it, and every column is optional in Apple's model,
 * so a column this Mac's database lacks reads as empty.
 */

/** Where Voice Memos keeps its recordings on this Mac. */
export const VOICE_MEMOS_RECORDINGS = `~/${VOICE_MEMOS_FOLDER}/Recordings`;

const DATABASE_NAME = "CloudRecordings.db";

/** macOS keeping Instrument out of `recordings`, whose folder above is the one it guards. */
function refused(recordings: string): FolderRefused {
  return new FolderRefused(
    path.dirname(recordings),
    "macOS keeps Instrument out of the Voice Memos folder.",
  );
}

/** The most of a file's `moov` atom read, far past what hours of transcript take. */
const MAX_MOOV_BYTES = 64 * 1024 * 1024;

/** How many recordings' files are read at once. */
const READ_AT_ONCE = 16;

/** A recording as the database lists it. */
interface Listed {
  date: null | string;
  duration: null | number;
  /** The name of its audio file in the recordings folder. */
  file: null | string;
  folder: null | string;
  id: number;
  /** When it was made, in seconds since 2001. */
  madeAt: null | number;
  title: null | string;
}

/** What a recording's audio file says of its transcript. */
type Heard =
  | { state: "damaged" }
  | { state: "in-icloud" }
  | { state: "read"; transcript: null | Transcript };

export interface Recording {
  date: null | string;
  /** In seconds. */
  duration: null | number;
  folder: null | string;
  id: number;
  /** Whether the audio is on this Mac, rather than only in iCloud. */
  onThisMac: boolean;
  title: null | string;
  /** Whether Voice Memos wrote a transcript; null where the file couldn't say. */
  transcript: boolean | null;
}

export interface Search {
  folder?: string;
  from?: string;
  has_transcript?: boolean;
  to?: string;
  words?: string;
}

/** SQL for a column's text, or NULL where the database lacks it or has no text there. */
function textColumn(columns: Set<string>, table: string, name: string) {
  return columns.has(name)
    ? `CASE WHEN typeof(${table}.${name}) = 'text' AND ${table}.${name} <> '' THEN ${table}.${name} END`
    : "NULL";
}

function columnsOf(database: DatabaseSync, table: string): Set<string> {
  return new Set(
    database
      .prepare("SELECT name FROM pragma_table_info(?)")
      .all(table)
      .map((row) => String(row.name)),
  );
}

/** Every recording but those in Recently Deleted, newest first. */
function listRecordings(folder: string): Listed[] {
  const database = openProtectedDatabase(path.join(folder, DATABASE_NAME), {
    app: "Voice Memos",
    missing:
      "Voice Memos has no recordings on this Mac: it has never been opened here. Opening it once brings in the recordings the person syncs with iCloud.",
    name: "Voice Memos' library",
    refused: () => refused(folder),
    table: "ZCLOUDRECORDING",
  });
  try {
    const recording = columnsOf(database, "ZCLOUDRECORDING");
    const folders = columnsOf(database, "ZFOLDER");
    const inFolders = recording.has("ZFOLDER") && folders.has("Z_PK");
    const number = (name: string) =>
      recording.has(name) ? `r.${name}` : "NULL";
    return database
      .prepare(
        `SELECT r.Z_PK AS id,
          coalesce(${textColumn(recording, "r", "ZENCRYPTEDTITLE")}, ${textColumn(recording, "r", "ZCUSTOMLABEL")}) AS title,
          ${number("ZDATE")} AS madeAt,
          ${number("ZDURATION")} AS duration,
          ${textColumn(recording, "r", "ZPATH")} AS file,
          ${inFolders ? textColumn(folders, "f", "ZENCRYPTEDNAME") : "NULL"} AS folder
        FROM ZCLOUDRECORDING r
        ${inFolders ? "LEFT JOIN ZFOLDER f ON f.Z_PK = r.ZFOLDER" : ""}
        ${recording.has("ZEVICTIONDATE") ? "WHERE r.ZEVICTIONDATE IS NULL" : ""}
        ORDER BY madeAt DESC, id DESC`,
      )
      .all()
      .map((row) => {
        const madeAt = typeof row.madeAt === "number" ? row.madeAt : null;
        return {
          date:
            madeAt === null
              ? null
              : isoWithOffset(new Date((madeAt + APPLE_EPOCH) * 1000)),
          duration:
            typeof row.duration === "number"
              ? Math.round(row.duration * 10) / 10
              : null,
          // A name alone, so nothing in the database leads out of the folder.
          file: typeof row.file === "string" ? path.basename(row.file) : null,
          folder: typeof row.folder === "string" ? row.folder : null,
          id: Number(row.id),
          madeAt,
          title: typeof row.title === "string" ? row.title : null,
        };
      });
  } finally {
    database.close();
  }
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/** The recording's audio file, or undefined where the audio is only in iCloud, which leaves no file or an empty one. */
async function audioFile(
  folder: string,
  { file }: Listed,
): Promise<string | undefined> {
  if (file === null) {
    return undefined;
  }
  const audio = path.join(folder, file);
  try {
    const stats = await fs.stat(audio);
    return stats.isFile() && stats.size > 0 ? audio : undefined;
  } catch (error) {
    if (codeOf(error) === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** A recording's `moov` atom, read without the audio around it, or undefined where the file has none whole. */
async function readMoov(audio: string): Promise<Buffer | undefined> {
  const file = await fs.open(audio, "r");
  try {
    const { size } = await file.stat();
    let at = 0;
    while (at < size) {
      const header = Buffer.alloc(16);
      const { bytesRead } = await file.read(header, 0, 16, at);
      const atom = atomAt(header.subarray(0, bytesRead), at, size);
      if (atom === undefined) {
        return undefined;
      }
      if (atom.type === "moov") {
        const length = atom.end - atom.start;
        if (length > MAX_MOOV_BYTES) {
          return undefined;
        }
        const moov = Buffer.alloc(length);
        const read = await file.read(moov, 0, length, atom.start);
        return read.bytesRead === length ? moov : undefined;
      }
      at = atom.end;
    }
    return undefined;
  } finally {
    await file.close();
  }
}

/** Runs `read` over a recording's file, with macOS refusing it said as its folder refused. */
async function reading<T>(folder: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const code = codeOf(error);
    throw code === "EPERM" || code === "EACCES" ? refused(folder) : error;
  }
}

async function hear(folder: string, listed: Listed): Promise<Heard> {
  const moov = await reading(folder, async () => {
    const audio = await audioFile(folder, listed);
    return audio === undefined ? "in-icloud" : await readMoov(audio);
  });
  if (moov === "in-icloud") {
    return { state: "in-icloud" };
  }
  if (moov === undefined) {
    return { state: "damaged" };
  }
  try {
    return { state: "read", transcript: transcriptIn(moov) };
  } catch {
    return { state: "damaged" };
  }
}

function recordingOf(
  { date, duration, folder, id, title }: Listed,
  heard: Heard,
): Recording {
  return {
    date,
    duration,
    folder,
    id,
    onThisMac: heard.state !== "in-icloud",
    title,
    transcript: heard.state === "read" ? heard.transcript !== null : null,
  };
}

/** The day after a bare date, so a last day given is included whole, or the time itself. */
function endOf(to: string): number {
  const day = /^(\d{4})-(\d\d)-(\d\d)$/.exec(to);
  if (day === null) {
    return appleSeconds(to, "to");
  }
  const next = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1);
  return next.getTime() / 1000 - APPLE_EPOCH;
}

/**
 * The recordings that match, newest first, at most `take` of them, and how
 * many of those looked through for `words` had no transcript to look in.
 */
export async function findRecordings(
  recordings: string,
  search: Search,
  take: number,
): Promise<{
  found: (Recording & { passage: null | string })[];
  unheard: number;
}> {
  const folder = expandHome(recordings);
  const all = listRecordings(folder);
  const named =
    search.folder === undefined ? undefined : foldText(search.folder);
  const inFolder =
    named === undefined
      ? all
      : all.filter((each) => foldText(each.folder ?? "") === named);
  if (search.folder !== undefined && inFolder.length === 0) {
    const names = [...new Set(all.flatMap((each) => each.folder ?? []))];
    throw new ToolRefusal(
      `no recordings are in a folder named "${search.folder}". ${names.length === 0 ? "None are in a folder." : `The folders with recordings are ${names.map((name) => `"${name}"`).join(", ")}.`}`,
    );
  }
  const from =
    search.from === undefined ? -Infinity : appleSeconds(search.from, "from");
  const to = search.to === undefined ? Infinity : endOf(search.to);
  const candidates = inFolder.filter(
    ({ madeAt }) =>
      (search.from === undefined && search.to === undefined) ||
      (madeAt !== null && madeAt >= from && madeAt < to),
  );
  const words = foldText(search.words ?? "")
    .split(/\s+/)
    .filter((word) => word !== "");
  const found: (Recording & { passage: null | string })[] = [];
  let unheard = 0;
  // A few files at a time, and none past the ones asked for.
  for (const batch of cluster(candidates, READ_AT_ONCE)) {
    if (found.length >= take) {
      break;
    }
    const heard = await Promise.all(
      batch.map((listed) => hear(folder, listed)),
    );
    for (const [at, listed] of batch.entries()) {
      const file = heard[at] ?? { state: "damaged" };
      const recording = recordingOf(listed, file);
      if (
        search.has_transcript !== undefined &&
        (recording.transcript ?? false) !== search.has_transcript
      ) {
        continue;
      }
      const passages =
        file.state === "read" ? (file.transcript?.passages ?? []) : [];
      const title = foldText(listed.title ?? "");
      const said = foldText(passages.map((each) => each.text).join(" "));
      if (!words.every((word) => title.includes(word) || said.includes(word))) {
        if (recording.transcript !== true) {
          unheard += 1;
        }
        continue;
      }
      found.push({ ...recording, passage: passageWith(words, passages) });
    }
  }
  return { found, unheard };
}

/** The passage with the most of `words`, as `[m:ss] …`, or null where none has any. */
function passageWith(
  words: string[],
  passages: Transcript["passages"],
): null | string {
  let best: Transcript["passages"][number] | undefined;
  let most = 0;
  for (const passage of passages) {
    const text = foldText(passage.text);
    const count = words.filter((word) => text.includes(word)).length;
    if (count > most) {
      best = passage;
      most = count;
    }
  }
  return best === undefined ? null : timedLine(best);
}

/** A passage as `[m:ss] …`, or `[h:mm:ss] …` past an hour, with no time where it has none. */
export function timedLine({
  start,
  text,
}: Transcript["passages"][number]): string {
  if (start === null) {
    return text;
  }
  const seconds = Math.floor(start);
  const two = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `[${hours > 0 ? `${hours}:${two(minutes)}` : minutes}:${two(seconds % 60)}] ${text}`;
}

function recordingWithId(recordings: Listed[], id: number): Listed {
  const listed = recordings.find((each) => each.id === id);
  if (listed === undefined) {
    throw new ToolRefusal(
      `no recording has the id ${id}. find_recordings lists them; one in Recently Deleted can't be read.`,
    );
  }
  return listed;
}

/** What a recording is called in a sentence. */
const calledOf = ({ id, title }: Listed) =>
  title === null ? `Recording ${id}` : `"${title}"`;

const onlyInICloud = (listed: Listed) =>
  `${calledOf(listed)} is only in iCloud, so its audio and transcript aren't on this Mac. Playing it in Voice Memos downloads it; ask the person to, then try again.`;

/** One recording and its transcript, or a refusal saying why there is none to read. */
export async function readTranscript(
  recordings: string,
  id: number,
): Promise<{ recording: Recording; transcript: Transcript }> {
  const folder = expandHome(recordings);
  const listed = recordingWithId(listRecordings(folder), id);
  const heard = await hear(folder, listed);
  if (heard.state === "in-icloud") {
    throw new ToolRefusal(onlyInICloud(listed));
  }
  const transcribe = `Copy it out with export_recordings and transcribe the copy with the local-ml skill.`;
  if (heard.state === "damaged") {
    throw new ToolRefusal(
      `${calledOf(listed)} has a file Instrument couldn't read a transcript from. ${transcribe}`,
    );
  }
  if (heard.transcript === null) {
    throw new ToolRefusal(
      `Voice Memos has no transcript of ${calledOf(listed)}. ${transcribe}`,
    );
  }
  return {
    recording: recordingOf(listed, heard),
    transcript: heard.transcript,
  };
}

/**
 * Copies the recordings' audio into `to`, a folder already there, each named
 * for its title with a number added where that name is taken. A recording
 * that is only in iCloud stops the call before anything is copied.
 */
export async function exportRecordings(
  recordings: string,
  ids: number[],
  to: string,
): Promise<{ id: number; path: string }[]> {
  const folder = expandHome(recordings);
  const all = listRecordings(folder);
  const sources: { audio: string; listed: Listed }[] = [];
  for (const id of new Set(ids)) {
    const listed = recordingWithId(all, id);
    const audio = await reading(folder, () => audioFile(folder, listed));
    if (audio === undefined) {
      throw new ToolRefusal(onlyInICloud(listed));
    }
    sources.push({ audio, listed });
  }
  const isFolder = await fs.stat(to).then(
    (stats) => stats.isDirectory(),
    () => false,
  );
  if (!isFolder) {
    throw new ToolRefusal(`${to} is not a folder. Make it first.`);
  }
  const copied: { id: number; path: string }[] = [];
  for (const { audio, listed } of sources) {
    copied.push({ id: listed.id, path: await copyNamed(audio, listed, to) });
  }
  return copied;
}

async function copyNamed(
  audio: string,
  listed: Listed,
  to: string,
): Promise<string> {
  const base = safeName(listed.title ?? "Recording");
  const extension = path.extname(audio);
  for (let suffix = 1; ; suffix += 1) {
    const name = suffix === 1 ? base : numberedName(base, suffix);
    const copy = path.join(to, `${name}${extension}`);
    try {
      await fs.copyFile(
        audio,
        copy,
        constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
      );
      return copy;
    } catch (error) {
      if (codeOf(error) !== "EEXIST") {
        throw error;
      }
    }
  }
}
