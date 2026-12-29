import { spawn } from "node:child_process";
import { z } from "zod";

import { macHelperBinPath } from "./mac-native";

/**
 * Photos of the person's library for a reply that names them by their id,
 * read from Photos by the Mac helper each time and never written to disk.
 *
 * A helper answers any number of photos and takes as long to start as to draw
 * half a dozen, so the photos asked for together (a reply's, as it comes on
 * screen) share one.
 */

export type PhotoPicture =
  | { jpeg: Uint8Array<ArrayBuffer>; status: "here" }
  | {
      /**
       * `missing` is in no photo on this Mac: deleted since, or a photo of
       * another computer's library. `not-allowed` is macOS keeping the app
       * out of Photos. `undrawn` has no picture here, and `unsupported` is a
       * computer with no Photos.
       */
      status: "missing" | "not-allowed" | "undrawn" | "unsupported";
    };

interface PhotoAsk {
  /** Whether a photo only in iCloud is downloaded. */
  download: boolean;
  id: string;
  /** The picture's longest side at most, in pixels. */
  longest: number;
}

/** How long to wait for the rest of a reply's photos. */
const GATHER_MS = 20;

/** How long a helper may take to answer all it was asked. */
const HELPER_TIMEOUT_MS = 10 * 60_000;

/** The exit code of a command macOS refused. */
const REFUSED = 2;

const LineSchema = z.object({
  bytes: z.number().int().nonnegative().optional(),
  id: z.string(),
  status: z.enum(["here", "missing", "undrawn"]),
});

/**
 * Reads the helper's `photo-pictures` answer as it comes: a line of JSON for
 * each photo, then as many bytes of picture as it gives.
 */
export function photoPictureReader(
  onPicture: (id: string, picture: PhotoPicture) => void,
) {
  let held: Buffer = Buffer.alloc(0);
  let line: undefined | z.output<typeof LineSchema>;
  return (chunk: Buffer) => {
    held = held.length === 0 ? chunk : Buffer.concat([held, chunk]);
    for (;;) {
      if (line === undefined) {
        const end = held.indexOf("\n");
        if (end === -1) {
          return;
        }
        line = LineSchema.parse(JSON.parse(held.toString("utf8", 0, end)));
        held = held.subarray(end + 1);
      }
      const size = line.bytes ?? 0;
      if (held.length < size) {
        return;
      }
      onPicture(
        line.id,
        line.status === "here"
          ? { jpeg: new Uint8Array(held.subarray(0, size)), status: "here" }
          : { status: line.status },
      );
      held = held.subarray(size);
      line = undefined;
    }
  };
}

type Waiting = Map<string, ((picture: PhotoPicture) => void)[]>;

function askHelper(
  helper: string,
  { download, longest }: Omit<PhotoAsk, "id">,
  waiting: Waiting,
) {
  const settle = (id: string, picture: PhotoPicture) => {
    for (const resolve of waiting.get(id) ?? []) {
      resolve(picture);
    }
    waiting.delete(id);
  };
  const child = spawn(
    helper,
    [
      "photo-pictures",
      "--ids",
      [...waiting.keys()].join(","),
      "--longest",
      String(longest),
      ...(download ? ["--download"] : []),
    ],
    { stdio: ["ignore", "pipe", "ignore"], timeout: HELPER_TIMEOUT_MS },
  );
  const read = photoPictureReader(settle);
  child.stdout.on("data", (chunk: Buffer) => {
    try {
      read(chunk);
    } catch {
      child.kill();
    }
  });
  // Whatever it left unanswered: refused, stopped, or never started.
  const settleRest = (code: null | number) => {
    for (const id of waiting.keys()) {
      settle(id, { status: code === REFUSED ? "not-allowed" : "undrawn" });
    }
  };
  child.on("error", () => {
    settleRest(null);
  });
  child.on("close", settleRest);
}

/** Asks not yet handed to a helper, by the size and download they share. */
const gathering = new Map<string, Waiting>();

export function photoPicture(
  { download, id, longest }: PhotoAsk,
  helper = macHelperBinPath(),
): Promise<PhotoPicture> {
  if (helper === undefined) {
    return Promise.resolve({ status: "unsupported" });
  }
  return new Promise((resolve) => {
    const key = `${longest} ${String(download)}`;
    let waiting = gathering.get(key);
    if (waiting === undefined) {
      const started: Waiting = new Map();
      waiting = started;
      gathering.set(key, started);
      setTimeout(() => {
        gathering.delete(key);
        askHelper(helper, { download, longest }, started);
      }, GATHER_MS);
    }
    waiting.set(id, [...(waiting.get(id) ?? []), resolve]);
  });
}
