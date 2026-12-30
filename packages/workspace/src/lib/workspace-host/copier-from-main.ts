import path from "node:path";

import {
  dropUnfinishedTrashNotes,
  type RecordsCopier,
  removeTrashedNote,
  writeTrashedNote,
} from "../local-records/copier-client";
import {
  type CopyStatus,
  type Removed,
} from "../local-records/copier-protocol";
import { installRecordsCopier } from "../local-records/held-copies";
import { localRecordsLayout } from "../local-records/local-layout";
import { type CopiedKind, type TakenIn } from "../local-records/records-copy";
import { type DeviceId } from "../records/device-id";
import { workspaceLayout } from "../workspace-layout";
import { type MainClient } from "./main-contract";
import { type CopierService } from "./protocol";

/** The workspace the host's copier copies, as the device it writes as. */
interface CopierPlace {
  deviceId: DeviceId;
  rootDir: string;
  workspaceMachineDir: string;
}

/** Tells each of `listeners` of `item`; one that throws does not keep it from the rest. */
function tell<T>(listeners: ReadonlySet<(item: T) => void>, item: T): void {
  for (const listener of listeners) {
    try {
      listener(item);
    } catch (error) {
      console.warn("A listener to the records copier failed", error);
    }
  }
}

/**
 * The host's records copier: each call reaches main's one client of the
 * copier through main, and what the copier says (its status, the files it
 * changed) comes from main on one stream each, opened when this is made and
 * shared by every listener here. Paths are worked out here, and the note
 * that keeps a chat going to the Trash from being taken in again is written
 * here, before the chat's local copy goes, as main's client writes it.
 */
class CopierFromMain implements RecordsCopier {
  readonly device: DeviceId;
  readonly folderDir: string;
  readonly localDir: string;
  readonly watchesFolder = true;
  readonly #changed = new Set<(files: ReadonlySet<string>) => void>();
  readonly #copier: CopierService;
  readonly #machineDir: string;
  readonly #chatFiles = new Set<(files: readonly string[]) => void>();
  #status: CopyStatus | undefined;
  readonly #statusListeners = new Set<(status: CopyStatus) => void>();

  constructor(copier: CopierService, place: CopierPlace) {
    this.#copier = copier;
    this.device = place.deviceId;
    this.folderDir = workspaceLayout(place.rootDir).devicesDir;
    this.#machineDir = place.workspaceMachineDir;
    this.localDir = localRecordsLayout(place.workspaceMachineDir).devicesDir;
    // Followed for as long as the link to main is open.
    const { signal } = new AbortController();
    this.#follow("statuses", copier.statuses(signal), (status) => {
      this.#status = status;
      tell(this.#statusListeners, status);
    });
    this.#follow("changes", copier.changes(signal), (files) => {
      tell(this.#changed, new Set(files));
    });
    this.#follow("chatFiles", copier.chatFiles(signal), (files) => {
      tell(this.#chatFiles, files);
    });
  }

  get status(): CopyStatus | undefined {
    return this.#status;
  }

  chatPutBack(chat: string): void {
    removeTrashedNote(this.#machineDir, chat);
    this.#send("chatPutBack", this.#copier.chatPutBack(chat));
  }

  chatTrashed(chat: string): void {
    this.#send("chatTrashed", this.#copier.chatTrashed(chat));
  }

  chatTrashing(chat: string): void {
    writeTrashedNote(this.#machineDir, chat);
  }

  async fetched(): Promise<void> {
    await this.#copier.fetched().catch(() => undefined);
  }

  judged(chat: string, stays: boolean): void {
    this.#send("judged", this.#copier.judged(chat, stays));
  }

  localPath(file: string): string {
    return path.join(this.localDir, file);
  }

  look(): void {
    this.#send("look", this.#copier.look());
  }

  lookAt(chat: string): Promise<void> {
    return this.#copier.lookAt(chat);
  }

  lookedOnce(): Promise<void> {
    return this.#copier.lookedOnce();
  }

  onChatFiles(listener: (files: readonly string[]) => void): () => void {
    this.#chatFiles.add(listener);
    return () => {
      this.#chatFiles.delete(listener);
    };
  }

  /**
   * A stream of its own for each listener, opened as it starts to hear:
   * main's client keeps what the copier says until something does.
   */
  onHeldChats(listener: (chats: readonly string[]) => void): () => void {
    const hearing = new AbortController();
    this.#follow(
      "heldChats",
      this.#copier.heldChats(hearing.signal),
      listener,
      hearing.signal,
    );
    return () => {
      hearing.abort();
    };
  }

  onStatus(listener: (status: CopyStatus) => void): () => void {
    this.#statusListeners.add(listener);
    return () => {
      this.#statusListeners.delete(listener);
    };
  }

  ownFile(kind: CopiedKind, name: string): string {
    return path.posix.join(this.device, kind.folder, name);
  }

  ownReady(file: string, waitMs: number): Promise<void> {
    return this.#copier.ownReady(file, waitMs);
  }

  removeForGood(chat: string): Promise<Removed> {
    return this.#copier.removeForGood(chat);
  }

  settled(): Promise<void> {
    return this.#copier.settled();
  }

  subscribe(listener: (files: ReadonlySet<string>) => void): () => void {
    this.#changed.add(listener);
    return () => {
      this.#changed.delete(listener);
    };
  }

  async takeIn(kinds: readonly CopiedKind[]): Promise<TakenIn> {
    try {
      return await this.#copier.takeIn(kinds.map((kind) => kind.id));
    } catch {
      return { behind: true };
    }
  }

  async takeInOwn(kind: CopiedKind, waitMs: number): Promise<boolean> {
    try {
      return await this.#copier.takeInOwn(kind.id, waitMs);
    } catch {
      return false;
    }
  }

  /** A message to the copier, whose answer only says it reached main. */
  #send(what: string, told: Promise<void>): void {
    told.catch((error: unknown) => {
      console.warn(`Could not tell the records copier ${what}`, error);
    });
  }

  /** Hands each item of one of main's streams to `heard`, until `signal`, where there is one, ends it. */
  #follow<T>(
    what: string,
    stream: Promise<AsyncIterable<T>>,
    heard: (item: T) => void,
    signal?: AbortSignal,
  ): void {
    void (async () => {
      try {
        for await (const item of await stream) {
          heard(item);
        }
      } catch (error) {
        if (!signal?.aborted) {
          console.warn(`The records copier's ${what} from main ended`, error);
        }
      }
    })();
  }
}

/**
 * Installs the host's records copier, which reaches main's one copier
 * client through `main` (`CopierFromMain`), before anything opens a chat or
 * a synced store, for the workspace and device `place` names. It hears from
 * main for as long as the link to main is open. The chats the run before
 * this one ended in the middle of trashing are copied again from here on.
 */
export function installCopierFromMain(
  main: MainClient,
  place: CopierPlace,
): void {
  try {
    dropUnfinishedTrashNotes(place.workspaceMachineDir);
  } catch (error) {
    console.warn("Could not drop the notes of unfinished trashes", error);
  }
  installRecordsCopier(new CopierFromMain(main.copier, place));
}
