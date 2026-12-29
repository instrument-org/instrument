import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Seconds from 1970 to 2001-01-01, where Apple's dates start. */
const APPLE_EPOCH = 978_307_200;

/** An atom of an MPEG-4 or QuickTime file: its size, its type and what is in it. */
function atom(type: string, ...inside: (Buffer | string)[]): Buffer {
  const data = Buffer.concat(inside.map((each) => Buffer.from(each)));
  const header = Buffer.alloc(8);
  header.writeUInt32BE(data.length + 8, 0);
  header.write(type, 4, "latin1");
  return Buffer.concat([header, data]);
}

function uint32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

/** The `trak` of an `.m4a` with `json` where Voice Memos puts a transcript. */
export function m4aTrack(json: string): Buffer {
  return atom("trak", atom("udta", atom("tsrp", json)));
}

/** The `trak` of a `.qta` with `json` under Voice Memos' metadata key, the second of two. */
export function qtaTrack(json: string): Buffer {
  const value = (text: string) =>
    atom("data", uint32(1), uint32(0), Buffer.from(text));
  return atom(
    "trak",
    atom(
      "meta",
      atom("hdlr", Buffer.alloc(24)),
      atom(
        "keys",
        uint32(0),
        uint32(2),
        atom("mdta", "com.example.other"),
        atom("mdta", "com.apple.VoiceMemos.tsrp"),
      ),
      atom(
        "ilst",
        atom("\u0000\u0000\u0000\u0001", value("something else")),
        atom("\u0000\u0000\u0000\u0002", value(json)),
      ),
    ),
  );
}

/** A whole audio file around `tracks`, its `moov` after the audio, as Voice Memos writes one. */
export function audioFile(...tracks: Buffer[]): Buffer {
  return Buffer.concat([
    atom("ftyp", "M4A "),
    atom("mdat", Buffer.alloc(2048, 7)),
    atom("moov", atom("mvhd", Buffer.alloc(100)), ...tracks),
  ]);
}

/** Words with the seconds each starts and ends at, as Foundation writes a transcript of them. */
export function transcriptJson(
  words: [text: string, start: number, end: number][],
  shape: "inline" | "table" = "table",
): string {
  const locale = { current: 0, identifier: "en_US" };
  return JSON.stringify(
    shape === "inline"
      ? {
          attributedString: words.flatMap(([text, start, end]) => [
            text,
            { timeRange: [start, end] },
          ]),
          locale,
        }
      : {
          attributedString: {
            attributeTable: words.map(([, start, end]) => ({
              timeRange: [start, end],
            })),
            runs: words.flatMap(([text], at) => [text, at]),
          },
          locale,
        },
  );
}

export interface InventedRecording {
  at: string;
  /** The audio file's bytes, or nothing for a recording only in iCloud. */
  audio?: Buffer;
  deleted?: boolean;
  duration?: number;
  file?: null | string;
  folder?: string;
  label?: string;
  title?: string;
}

/**
 * A recordings folder shaped as Voice Memos keeps its own: the tables and
 * columns its reader reads, and each recording's audio file beside them.
 * Ids count from 1, in the order given.
 */
export function writeVoiceMemosRecordings(
  dir: string,
  recordings: InventedRecording[],
): void {
  mkdirSync(dir, { recursive: true });
  const database = new DatabaseSync(path.join(dir, "CloudRecordings.db"));
  try {
    database.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE ZFOLDER (Z_PK INTEGER PRIMARY KEY, ZRANK INTEGER, ZENCRYPTEDNAME VARCHAR);
      CREATE TABLE ZCLOUDRECORDING (
        Z_PK INTEGER PRIMARY KEY, ZFOLDER INTEGER, ZDATE TIMESTAMP,
        ZEVICTIONDATE TIMESTAMP, ZDURATION FLOAT, ZCUSTOMLABEL VARCHAR,
        ZENCRYPTEDTITLE VARCHAR, ZPATH VARCHAR, ZUNIQUEID VARCHAR
      );
    `);
    const folders = [
      ...new Set(recordings.flatMap((each) => each.folder ?? [])),
    ];
    const addFolder = database.prepare(
      "INSERT INTO ZFOLDER (Z_PK, ZRANK, ZENCRYPTEDNAME) VALUES (?, ?, ?)",
    );
    for (const [at, name] of folders.entries()) {
      addFolder.run(at + 1, at, name);
    }
    const add = database.prepare(
      `INSERT INTO ZCLOUDRECORDING
        (Z_PK, ZFOLDER, ZDATE, ZEVICTIONDATE, ZDURATION, ZCUSTOMLABEL, ZENCRYPTEDTITLE, ZPATH, ZUNIQUEID)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const [at, each] of recordings.entries()) {
      const id = at + 1;
      const madeAt = Date.parse(each.at) / 1000 - APPLE_EPOCH;
      const file = each.file === undefined ? `${id}.m4a` : each.file;
      add.run(
        id,
        each.folder === undefined ? null : folders.indexOf(each.folder) + 1,
        madeAt,
        each.deleted === true ? madeAt : null,
        each.duration ?? 60,
        each.label ?? null,
        each.title ?? null,
        file,
        `RECORDING-${id}`,
      );
      if (file !== null && each.audio !== undefined) {
        writeFileSync(path.join(dir, path.basename(file)), each.audio);
      }
    }
  } finally {
    database.close();
  }
}
