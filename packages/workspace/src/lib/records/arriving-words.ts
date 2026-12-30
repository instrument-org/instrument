import fs from "node:fs/promises";
import path from "node:path";

import { type SessionMessagePart } from "../../schemas/session/message-part";
import { renameWhenAllowed } from "../json-record-file";
import { PartSchema } from "./record";

/**
 * The words still arriving in a chat's replies, in its record folder: what a
 * process that dies mid-reply leaves of them, which the next one writes in
 * the records as a Stop would have (`#sweep` in `chat-records.ts`). It is no
 * record: this computer alone reads it, the copier leaves it here, and it
 * goes once nothing is arriving.
 */
const FILE_NAME = "arriving.json";
const TEMPORARY_NAME = `${FILE_NAME}.tmp`;

/** How far behind the words on screen the file may be. */
const WRITE_EVERY_MS = 500;

/** Whether a file of a chat's record folder is this one, or its temporary. */
export function isArrivingWords(name: string): boolean {
  return name === FILE_NAME || name === TEMPORARY_NAME;
}

/** What the folder's file has: nothing where there is none, or none to be read. */
export async function readArrivingWords(
  dir: string,
): Promise<SessionMessagePart.Type[]> {
  try {
    const parts: unknown = JSON.parse(
      await fs.readFile(path.join(dir, FILE_NAME), "utf8"),
    );
    return Array.isArray(parts)
      ? parts.flatMap((part) => PartSchema.safeParse(part).data ?? [])
      : [];
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a reply is only cut off without its last words, and nothing is written back
  } catch {
    return [];
  }
}

export async function removeArrivingWords(dir: string): Promise<void> {
  for (const name of [TEMPORARY_NAME, FILE_NAME]) {
    await fs.rm(path.join(dir, name), { force: true });
  }
}

/** Keeps one chat's file as the words arrive, a write at most every half second. */
export class ArrivingWords {
  readonly #dir: string;
  #isThere = false;
  readonly #read: () => SessionMessagePart.Type[];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #writing: Promise<void> = Promise.resolve();

  /** `read` answers the words arriving as they stand. */
  constructor(dir: string, read: () => SessionMessagePart.Type[]) {
    this.#dir = dir;
    this.#read = read;
  }

  /** Says the words may have changed. */
  changed(): void {
    if (this.#timer) {
      return;
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#write();
    }, WRITE_EVERY_MS);
    this.#timer.unref();
  }

  /** Leaves the file as the words stand, and settles once it is. */
  async stop(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#write();
    await this.#writing;
  }

  #write(): void {
    const parts = this.#read();
    if (parts.length === 0 && !this.#isThere) {
      return;
    }
    this.#isThere = parts.length > 0;
    this.#writing = this.#writing
      .then(async () => {
        if (parts.length === 0) {
          await removeArrivingWords(this.#dir);
          return;
        }
        const temporary = path.join(this.#dir, TEMPORARY_NAME);
        await fs.writeFile(temporary, JSON.stringify(parts));
        await renameWhenAllowed(temporary, path.join(this.#dir, FILE_NAME));
      })
      // Lost only if this process dies too: the reply is written whole at
      // its end. A chat whose folder is gone is not made again.
      .catch(() => undefined);
  }
}
