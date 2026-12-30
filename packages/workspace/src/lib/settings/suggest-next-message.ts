import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import ms from "ms";
import path from "node:path";

import { publisher } from "../../rpc/publisher";
import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { report } from "../reporter";
import {
  type SyncedStore,
  SyncedStoreBehindError,
} from "../synced-store/synced-store";
import { saveSetting, settingIn, settingsStore } from "./settings-store";

const NAME = "suggest-next-message";

/**
 * Its field in the machine folder's `agent-state.json`, and in
 * `preferences.json`, where builds before the store kept this computer's own
 * choice.
 */
const FIELD = "suggestNextMessage";

/** How long after a try at the store or a file here failed the next one is. */
const RETRY_MS = ms("1 minute");

/**
 * Whether a chat that settles offers what the person might send next: one
 * choice for every computer sharing the workspace, in the `settings` store.
 * Nobody having chosen, it does.
 *
 * Until the store says, it is what this computer last knew, which
 * `agent-state.json` keeps, so an "off" made on another computer holds while
 * that computer's file is on its way. A computer that knows nothing yet
 * suggests nothing until every file is read, or the wait for them
 * (`SyncedStore.caughtUp`) is over.
 *
 * While `agent-state.json` has no value, what this computer last knew is what
 * `preferences.json` has. An "off" the store has no value for goes into it,
 * dated so that any choice made there stands; an "on" is what a store with
 * none says anyway. `agent-state.json` is written once the store has
 * answered, so its having a value is what says the old file was taken, and a
 * crash before then takes it again. A file here that cannot be read is
 * reported, tried again and never written over, and meanwhile a store with
 * no value is not one where nobody chose.
 */
class SuggestNextMessage {
  /** The value in `agent-state.json`, as last read or written. */
  #kept: boolean | undefined;
  /** What this computer last knew it to be. */
  #last: boolean | undefined;
  readonly #machineDir: string;
  /** The last failure reported, so one that stands is said once. */
  #reported: string | undefined;
  /** What `setting.changed` was last published for. */
  #said: boolean;
  /** Whether a store with no value says nobody chose: every computer's file is read, and an "off" known here is in it. */
  #isSettled = false;
  /** Whether the first wait for the other computers' files ran out. */
  #isWaitOver = false;
  #isStopped = false;
  #store: { stop: () => void; synced: SyncedStore } | undefined;
  #timer: NodeJS.Timeout | undefined;

  constructor(machineDir: string) {
    this.#machineDir = machineDir;
    this.#said = this.isOn();
  }

  isOn(): boolean {
    const stored = this.#stored();
    if (typeof stored === "object") {
      return stored.on;
    }
    if (stored === "unset" && this.#isSettled) {
      return true;
    }
    return this.#last ?? (stored === "unset" && this.#isWaitOver);
  }

  /** Reads what this computer last knew, for the answer until the store opens; a failure is `settle`'s to report. */
  async load(): Promise<void> {
    await this.#readLast().catch(() => undefined);
    this.#said = this.isOn();
  }

  /** Sets it on every computer, answering once it is on disk. */
  async set(on: boolean): Promise<void> {
    await saveSetting(await this.#openStore(), NAME, { on });
  }

  /** Opens the store, puts an "off" known only here in it and waits for the other computers' files, again after a while where one of them fails. */
  async settle(): Promise<void> {
    try {
      const store = await this.#openStore();
      this.#changed();
      await this.#readLast();
      if (this.#last === false) {
        // As of the epoch, which nothing the store has is older than.
        await saveSetting(store, NAME, { on: false }, { at: 0 });
        if (settingIn(store, NAME) === "unset") {
          throw new Error(
            "Turning off suggested messages did not read back from the settings store",
          );
        }
      }
      await store.caughtUp();
      this.#isSettled = true;
    } catch (error) {
      if (error instanceof SyncedStoreBehindError) {
        this.#isWaitOver = true;
      } else {
        this.#report(error);
      }
      if (!this.#isStopped) {
        this.#timer = setTimeout(() => void this.settle(), RETRY_MS).unref();
      }
    }
    this.#changed();
  }

  stop(): void {
    this.#isStopped = true;
    clearTimeout(this.#timer);
    this.#store?.stop();
  }

  /** Says a changed answer, and keeps one the store gave for the next launch. */
  #changed(): void {
    if (this.#isStopped) {
      return;
    }
    const on = this.isOn();
    if (on !== this.#said) {
      this.#said = on;
      publisher.publish("setting.changed", null);
    }
    const stored = this.#stored();
    const isKnown =
      typeof stored === "object" || (stored === "unset" && this.#isSettled);
    if (isKnown && on !== this.#kept) {
      this.#kept = on;
      this.#last = on;
      updateJsonRecord(this.#file("agentState"), () => ({ [FIELD]: on })).catch(
        (error: unknown) => {
          this.#report(error);
        },
      );
    }
  }

  #file(entry: "agentState" | "preferences"): string {
    return path.join(this.#machineDir, WORKSPACE_MACHINE_ENTRIES[entry]);
  }

  async #openStore(): Promise<SyncedStore> {
    const synced = await settingsStore();
    if (synced !== this.#store?.synced && !this.#isStopped) {
      this.#store?.stop();
      this.#store = {
        stop: synced.subscribe(() => {
          this.#changed();
        }),
        synced,
      };
    }
    return synced;
  }

  /** Throws where a file it is in cannot be read, leaving what was known. */
  async #readLast(): Promise<void> {
    this.#kept = await fieldIn(this.#file("agentState"));
    this.#last = this.#kept ?? (await fieldIn(this.#file("preferences")));
  }

  #report(error: unknown): void {
    const said = String(error);
    if (said !== this.#reported) {
      this.#reported = said;
      report(error, { area: "settings" });
    }
  }

  #stored() {
    return this.#store ? settingIn(this.#store.synced, NAME) : "unset";
  }
}

/** The setting in a file of the machine folder, none where the file or the setting is not there. */
async function fieldIn(file: string): Promise<boolean | undefined> {
  const read = await readJsonRecord(file);
  if (read.kind === "unreadable") {
    throw new Error(`${path.basename(file)} could not be read`, {
      cause: read.cause,
    });
  }
  const value = read.kind === "read" ? read.record[FIELD] : undefined;
  return typeof value === "boolean" ? value : undefined;
}

/** The one of the workspace this process runs. */
let running: SuggestNextMessage | undefined;

/**
 * Reads what this computer last knew of the setting, for the workspace about
 * to run from `machineDir` in this process. `settle` then follows the store,
 * once the workspace runs.
 */
export async function loadSuggestNextMessage(
  machineDir: string,
): Promise<SuggestNextMessage> {
  running?.stop();
  const setting = new SuggestNextMessage(machineDir);
  running = setting;
  await setting.load();
  return setting;
}

/** Whether a chat that settles offers what the person might send next; not where no workspace runs. */
export function suggestsNextMessage(): boolean {
  return running?.isOn() ?? false;
}

/** Sets `suggestsNextMessage` on every computer sharing the workspace. Fails where it is not saved. */
export async function setSuggestsNextMessage(on: boolean): Promise<void> {
  if (!running) {
    throw new Error("No workspace runs here");
  }
  await running.set(on);
}
