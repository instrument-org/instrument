import fs from "node:fs";
import path from "node:path";

import { ChatIdSchema } from "../../schemas/chat-id";
import { NO_PURGES, type Purges, purgesOf, readPurges } from "../purged-chats";
import { parseRecordFileName } from "../records/file-names";
import { type localRecordsLayout } from "./local-layout";

/**
 * The chats some computer purged (`purged-chats.ts`), as the copier treats
 * them. Whether a copy of one here holds something no purge had read takes
 * folding it, which the workspace does, so each is held until it has said: its files
 * are taken in, and it is neither placed, sent, nor moved aside where the
 * workspace folder no longer lists it, since the purge that took it out of
 * there says nothing of this copy. One that stays is sent whole and kept
 * whatever the folder lists; the rest go on being held.
 */
export class HeldChats {
  readonly #dirs: readonly string[];
  #purges: Purges = NO_PURGES;
  /** What was last said of each chat to judge: its files here, and its purges. */
  readonly #said = new Map<string, string>();
  /** The chats the workspace said stay, each with the purges it said so by. */
  readonly #staying = new Map<string, string>();
  readonly #devicesDir: string;

  constructor(
    local: Pick<
      ReturnType<typeof localRecordsLayout>,
      "arrivingDir" | "chatsDir" | "devicesDir" | "removedDir"
    >,
  ) {
    this.#devicesDir = local.devicesDir;
    this.#dirs = [local.chatsDir, local.arrivingDir, local.removedDir];
  }

  isHeld(chat: string): boolean {
    return this.#purgesOf(chat) !== undefined && !this.#staying.has(chat);
  }

  staysHere(chat: string): boolean {
    return this.#staying.has(chat);
  }

  /** Reads the purges again. A chat that stayed by fewer of them is held until it is judged again. */
  async read(): Promise<void> {
    this.#purges = await readPurges(this.#devicesDir);
    for (const [chat, purges] of this.#staying) {
      if (this.#purgesOf(chat) !== purges) {
        this.#staying.delete(chat);
      }
    }
  }

  /**
   * The chats held that have a copy here for the workspace to judge: those with a
   * file or a purge they did not have when last named here, or `every` one.
   */
  async toJudge({ every = false } = {}): Promise<string[]> {
    if (this.#purges.size === 0) {
      return [];
    }
    const held = new Set<string>();
    for (const dir of this.#dirs) {
      for (const chat of await namesIn(dir)) {
        if (this.isHeld(chat)) {
          held.add(chat);
        }
      }
    }
    const named: string[] = [];
    for (const chat of held) {
      const now = `${this.#purgesOf(chat) ?? ""} ${await this.#sizes(chat)}`;
      if (every || this.#said.get(chat) !== now) {
        this.#said.set(chat, now);
        named.push(chat);
      }
    }
    return named;
  }

  /** Takes the workspace's answer, and answers whether the chat has just come to stay. */
  judged(chat: string, stays: boolean): boolean {
    const purges = this.#purgesOf(chat);
    if (!stays || purges === undefined) {
      this.#staying.delete(chat);
      return false;
    }
    const isNew = !this.#staying.has(chat);
    this.#staying.set(chat, purges);
    return isNew;
  }

  /** Holds a chat again, to be judged again: one that could not be brought back in step yet. */
  holdAgain(chat: string): void {
    this.#staying.delete(chat);
    this.#said.delete(chat);
  }

  /** A chat's purges as one string to compare, or undefined where it has none. */
  #purgesOf(name: string): string | undefined {
    if (this.#purges.size === 0) {
      return undefined;
    }
    const chat = ChatIdSchema.safeParse(name);
    const purges = chat.success ? purgesOf(this.#purges, chat.data) : [];
    return purges.length > 0 ? JSON.stringify(purges) : undefined;
  }

  /** Each of the chat's logs and settings files here, with its size. */
  async #sizes(chat: string): Promise<string> {
    const sizes: string[] = [];
    for (const dir of this.#dirs) {
      for (const name of await namesIn(path.join(dir, chat))) {
        if (parseRecordFileName(name)) {
          const file = path.join(dir, chat, name);
          const stats = await fs.promises.stat(file).catch(() => undefined);
          sizes.push(`${file}:${stats?.size ?? 0}`);
        }
      }
    }
    return sizes.toSorted().join("|");
  }
}

async function namesIn(dir: string): Promise<string[]> {
  return fs.promises.readdir(dir).catch(() => []);
}
