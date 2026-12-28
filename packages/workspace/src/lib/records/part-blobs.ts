import { SessionMessagePart } from "../../schemas/session/message-part";
import { isToolPart } from "../is-tool-part";
import { blobName, isBlobName } from "./blobs";

/**
 * A part's bytes as a log keeps them. A tool that returns a file (`read_file`
 * on an image, a PDF, audio or video) puts it in its output as base64; a log
 * keeps the bytes in a blob instead, and the blob's name, media type and size
 * where `base64Data` was:
 *
 *     { base64Data: "iVBOR…", mimeType: "image/png", … }
 *     { blob: "sha256-….png", mediaType: "image/png", bytes: 5120, mimeType: "image/png", … }
 *
 * An object with a `blob`, `bytes` or `mediaType` of its own, or whose
 * `base64Data` is not base64 as Node writes it, keeps its bytes inline, so a
 * part that goes to a log and back is the part it was.
 */

export type LoadBlob = (name: string) => Promise<Uint8Array>;

const UNKNOWN_MEDIA_TYPE = "application/octet-stream";

/**
 * The part as a log keeps it, every `base64Data` in its output named as a
 * blob, with the bytes to write under each name before its line is.
 */
export function partToRecord(part: SessionMessagePart.Type): {
  blobs: ReadonlyMap<string, Uint8Array>;
  part: SessionMessagePart.Type;
} {
  const blobs = new Map<string, Uint8Array>();
  return {
    blobs,
    part: withOutput(part, (output) =>
      mapObjects(output, (object) => {
        const { base64Data, ...rest } = object;
        if (
          typeof base64Data !== "string" ||
          "blob" in rest ||
          "bytes" in rest ||
          "mediaType" in rest
        ) {
          return object;
        }
        const bytes = Buffer.from(base64Data, "base64");
        if (bytes.toString("base64") !== base64Data) {
          return object;
        }
        const mediaType =
          typeof rest.mimeType === "string"
            ? rest.mimeType
            : UNKNOWN_MEDIA_TYPE;
        const blob = blobName(bytes, mediaType);
        blobs.set(blob, bytes);
        return { ...rest, blob, mediaType, bytes: bytes.length };
      }),
    ),
  };
}

/** The part with every blob in its output read back into `base64Data`. */
export async function partFromRecord(
  part: SessionMessagePart.Type,
  load: LoadBlob,
): Promise<SessionMessagePart.Type> {
  const blobs = await loaded(part, load);
  return withOutput(part, (output) => readBack(output, blobs));
}

/**
 * The part with every blob in its output read back, and each object whose
 * blob could not be read left out of the object or list it was in: a
 * command's screenshot goes, and what the command printed stays. Undefined
 * when the output itself was the file that could not be read.
 */
export async function partFromRecordWithoutUnread(
  part: SessionMessagePart.Type,
  load: LoadBlob,
): Promise<SessionMessagePart.Type | undefined> {
  const blobs = await loaded(part, (name) => load(name).catch(() => undefined));
  if (!isToolPart(part)) {
    return part;
  }
  const output = readBack(part.output, blobs);
  return output === UNREAD ? undefined : withOutput(part, () => output);
}

/** An object whose blob could not be read, left out of what holds it. */
const UNREAD: Record<string, unknown> = {};

/** What reading each blob a part's output names gave, by name. */
async function loaded<Read>(
  part: SessionMessagePart.Type,
  load: (name: string) => Promise<Read>,
): Promise<Map<string, Read>> {
  const names = new Set<string>();
  withOutput(part, (output) =>
    mapObjects(output, (object) => {
      const name = blobIn(object);
      if (name !== undefined) {
        names.add(name);
      }
      return object;
    }),
  );
  return new Map(
    await Promise.all(
      [...names].map(async (name) => [name, await load(name)] as const),
    ),
  );
}

/** The value with each blob read back into `base64Data`. */
function readBack(
  value: unknown,
  blobs: ReadonlyMap<string, Uint8Array | undefined>,
): unknown {
  return mapObjects(value, (object) => {
    const name = blobIn(object);
    if (name === undefined) {
      return object;
    }
    const data = blobs.get(name);
    if (!data) {
      return UNREAD;
    }
    const { blob: _blob, bytes: _bytes, mediaType: _type, ...rest } = object;
    return { ...rest, base64Data: Buffer.from(data).toString("base64") };
  });
}

/** The name of the blob an object stands for, when it is one `partToRecord` made. */
function blobIn(object: Record<string, unknown>): string | undefined {
  const { blob, bytes, mediaType } = object;
  return typeof blob === "string" &&
    isBlobName(blob) &&
    typeof bytes === "number" &&
    typeof mediaType === "string" &&
    !("base64Data" in object)
    ? blob
    : undefined;
}

function withOutput(
  part: SessionMessagePart.Type,
  change: (output: unknown) => unknown,
): SessionMessagePart.Type {
  if (!isToolPart(part) || part.output === undefined) {
    return part;
  }
  const output = change(part.output);
  return output === part.output
    ? part
    : SessionMessagePart.coerce({ ...part, output });
}

/**
 * The value with `change` applied to every object in it, innermost first.
 * Whatever `change` leaves alone comes back as the same value.
 */
function mapObjects(
  value: unknown,
  change: (object: Record<string, unknown>) => Record<string, unknown>,
): unknown {
  if (Array.isArray(value)) {
    const kept = value
      .map((item) => mapObjects(item, change))
      .filter((item) => item !== UNREAD);
    return kept.length === value.length &&
      kept.every((item, index) => item === value[index])
      ? value
      : kept;
  }
  if (!isRecord(value)) {
    return value;
  }
  const entries = Object.entries(value);
  const kept = entries
    .map(([key, item]) => [key, mapObjects(item, change)] as const)
    .filter(([, item]) => item !== UNREAD);
  const same =
    kept.length === entries.length &&
    kept.every(([key, item]) => item === value[key]);
  return change(same ? value : Object.fromEntries(kept));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
