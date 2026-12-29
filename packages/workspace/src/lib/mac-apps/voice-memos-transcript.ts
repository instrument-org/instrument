import { z } from "zod";

/**
 * The transcript Voice Memos writes into a recording's own audio file, as
 * JSON in the metadata of a track. Apple documents neither place:
 *
 * - `.m4a`: a `tsrp` atom in the track's user data, `moov/trak/udta` or
 *   `moov/trak/mdia/udta`.
 * - `.qta`: an item of the track's QuickTime metadata, `moov/trak/meta`,
 *   whose `keys` atom names `com.apple.VoiceMemos.tsrp`.
 */

const TRANSCRIPT_ATOM = "tsrp";
const TRANSCRIPT_KEY = "com.apple.VoiceMemos.tsrp";

/** A pause this long, in seconds, starts a new passage. */
const PASSAGE_PAUSE = 1.5;
/** A passage this long ends at the end of its sentence. */
const PASSAGE_LENGTH = 240;
const SENTENCE_END = /[.!?。！？…]["'”’)]*\s*$/;

/** Words said together, and when they start, in seconds from the recording's beginning. */
interface Passage {
  start: null | number;
  text: string;
}

export interface Transcript {
  /** The language Voice Memos heard, as `en_US`, where the file says. */
  language: null | string;
  passages: Passage[];
}

interface Atom {
  data: Buffer;
  type: string;
}

/** Where an atom's data starts and ends in `bytes`, from its header at `at`, or undefined for a damaged one. */
export function atomAt(
  header: Buffer,
  at: number,
  end: number,
): undefined | { end: number; start: number; type: string } {
  if (header.length < 8) {
    return undefined;
  }
  const short = header.readUInt32BE(0);
  const long = short === 1;
  if (long && header.length < 16) {
    return undefined;
  }
  const headerSize = long ? 16 : 8;
  const size =
    short === 0 ? end - at : long ? Number(header.readBigUInt64BE(8)) : short;
  return size < headerSize
    ? undefined
    : {
        end: at + size,
        start: at + headerSize,
        type: header.toString("latin1", 4, 8),
      };
}

/** The atoms side by side in `bytes`, up to the first damaged one. */
function atomsIn(bytes: Buffer): Atom[] {
  const atoms: Atom[] = [];
  let at = 0;
  while (at < bytes.length) {
    const atom = atomAt(bytes.subarray(at, at + 16), at, bytes.length);
    if (atom === undefined) {
      break;
    }
    atoms.push({
      data: bytes.subarray(atom.start, atom.end),
      type: atom.type,
    });
    at = atom.end;
  }
  return atoms;
}

/** Every atom at `path` under `bytes`. */
function atomsAt(bytes: Buffer, path: string[]): Buffer[] {
  return path.reduce<Buffer[]>(
    (parents, type) =>
      parents.flatMap((parent) =>
        atomsIn(parent)
          .filter((atom) => atom.type === type)
          .map((atom) => atom.data),
      ),
    [bytes],
  );
}

/** The transcript item of a QuickTime `meta` atom, whose items are typed by their place in `keys`. */
function metadataTranscript(meta: Buffer): Buffer | undefined {
  // Some writers put a version and flags, all zero, ahead of the atoms.
  const body =
    meta.length >= 4 && meta.readUInt32BE(0) === 0 ? meta.subarray(4) : meta;
  const [keys] = atomsAt(body, ["keys"]);
  if (keys === undefined || keys.length < 8) {
    return undefined;
  }
  // A version and flags, then a count, then each key as an atom of its
  // namespace, which the items number from 1.
  const index = atomsIn(keys.subarray(8)).findIndex(
    (key) => key.data.toString("utf8") === TRANSCRIPT_KEY,
  );
  if (index === -1) {
    return undefined;
  }
  const type = Buffer.alloc(4);
  type.writeUInt32BE(index + 1);
  const [value] = atomsAt(body, ["ilst", type.toString("latin1"), "data"]);
  // The value follows its type and its locale.
  return value?.subarray(8);
}

/** The transcript's JSON in a recording's `moov` atom, or undefined where it has none. */
function transcriptJson(moov: Buffer): Buffer | undefined {
  for (const track of atomsAt(moov, ["trak"])) {
    const found =
      atomsAt(track, ["udta", TRANSCRIPT_ATOM])[0] ??
      atomsAt(track, ["mdia", "udta", TRANSCRIPT_ATOM])[0] ??
      atomsAt(track, ["meta"])
        .map(metadataTranscript)
        .find((each) => each !== undefined);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

const AttributesSchema = z.object({
  /** The start and the end, in seconds. */
  timeRange: z.tuple([z.number(), z.number()]).optional().catch(undefined),
});

/**
 * Foundation's encoding of an `AttributedString`: plain text, runs of text
 * each followed by its attributes, or runs each followed by its place in a
 * table of attributes.
 */
const TranscriptSchema = z.object({
  attributedString: z.union([
    z.string(),
    z.array(z.union([z.string(), AttributesSchema])),
    z.object({
      attributeTable: z.array(AttributesSchema).default([]),
      runs: z.array(z.union([z.string(), z.number()])),
    }),
  ]),
  locale: z.object({ identifier: z.string() }).optional().catch(undefined),
});

interface Run {
  end?: number;
  start?: number;
  text: string;
}

/** The transcript's runs, usually a word each, with their times where it has them. */
function runsOf(
  written: z.output<typeof TranscriptSchema>["attributedString"],
): Run[] {
  if (typeof written === "string") {
    return written === "" ? [] : [{ text: written }];
  }
  const items = Array.isArray(written) ? written : written.runs;
  const table = Array.isArray(written) ? [] : written.attributeTable;
  return items.flatMap((item, at) => {
    if (typeof item !== "string") {
      return [];
    }
    const next = items[at + 1];
    const attributes = typeof next === "number" ? table[next] : next;
    const range =
      typeof attributes === "object" ? attributes.timeRange : undefined;
    return [
      {
        text: item,
        ...(range !== undefined && { end: range[1], start: range[0] }),
      },
    ];
  });
}

/** The runs joined into passages, each ending at a pause or, once long, at the end of a sentence. */
function passagesOf(runs: Run[]): Passage[] {
  const passages: Passage[] = [];
  let open: Passage | undefined;
  let heardUntil: number | undefined;
  for (const run of runs) {
    const paused =
      run.start !== undefined &&
      heardUntil !== undefined &&
      run.start - heardUntil >= PASSAGE_PAUSE;
    const full =
      open !== undefined &&
      open.text.length >= PASSAGE_LENGTH &&
      SENTENCE_END.test(open.text);
    if (open === undefined || paused || full) {
      open = { start: run.start ?? null, text: "" };
      passages.push(open);
    }
    open.text += run.text;
    open.start ??= run.start ?? null;
    heardUntil = run.end ?? heardUntil;
  }
  return passages
    .map((passage) => ({ ...passage, text: passage.text.trim() }))
    .filter((passage) => passage.text !== "");
}

/**
 * The transcript in a recording's `moov` atom, null where it has none, with
 * no passages where Voice Memos heard no speech. Throws for one in a shape
 * this doesn't know.
 */
export function transcriptIn(moov: Buffer): null | Transcript {
  const json = transcriptJson(moov);
  if (json === undefined) {
    return null;
  }
  const { attributedString, locale } = TranscriptSchema.parse(
    JSON.parse(json.toString("utf8")),
  );
  return {
    language: locale?.identifier ?? null,
    passages: passagesOf(runsOf(attributedString)),
  };
}
