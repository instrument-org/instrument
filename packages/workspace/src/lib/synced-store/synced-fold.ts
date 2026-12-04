import { compare, type Place } from "../records/fold";
import { tailHash } from "../records/record-writer";
import {
  readSyncedLines,
  type SyncedRecord,
  syncedPlace,
} from "./synced-record";

/**
 * Folding a synced store's files, every device's and every conflict copy of
 * one, into the newest record of each key (`syncedPlace`). A file is given
 * whole each time it is read, as far as it has arrived; a line is folded
 * once however many files and reads it arrives in, and a file whose bytes
 * no longer begin with what was read of it (evicted, replaced, lost and
 * written again) is read again from its start. The fold
 * comes to the same keys whatever order the files and their bytes arrive in.
 */
export class SyncedFold {
  /**
   * How far each file was read, by the name it was given under, and the
   * tail hash of what was read (`tailHash`).
   */
  readonly #read = new Map<string, { size: number; tail: string }>();
  readonly #newest = new Map<string, { place: Place; record: SyncedRecord }>();
  /** Every line folded so far, by its place, so a copy of one folds once. */
  readonly #seen = new Set<string>();

  /**
   * Folds what a file has gained since it was last given, answering the keys
   * whose newest record changed.
   */
  add(file: string, bytes: Uint8Array): Set<string> {
    const changed = new Set<string>();
    const read = this.#read.get(file);
    const start =
      read === undefined ||
      bytes.length < read.size ||
      tailHash(bytes.subarray(0, read.size)) !== read.tail
        ? 0
        : read.size;
    const whole = bytes.lastIndexOf(0x0a) + 1;
    this.#read.set(file, {
      size: whole,
      tail: tailHash(bytes.subarray(0, whole)),
    });
    if (whole <= start) {
      return changed;
    }
    for (const { line, record } of readSyncedLines(
      bytes.subarray(start, whole),
    )) {
      const place = syncedPlace(record, line);
      const seen = place.join(" ");
      if (this.#seen.has(seen)) {
        continue;
      }
      this.#seen.add(seen);
      const current = this.#newest.get(record.key);
      if (current && compare(current.place, place) >= 0) {
        continue;
      }
      this.#newest.set(record.key, { place, record });
      changed.add(record.key);
    }
    return changed;
  }

  /** The newest record of a key, a delete included. */
  newest(key: string): SyncedRecord | undefined {
    return this.#newest.get(key)?.record;
  }

  /** Every key whose newest record sets it, under `prefix` when one is given, with its value. */
  entries(prefix = ""): Map<string, unknown> {
    const entries = new Map<string, unknown>();
    for (const [key, { record }] of this.#newest) {
      if (record.t === "set" && key.startsWith(prefix)) {
        entries.set(key, record.value);
      }
    }
    return entries;
  }
}
