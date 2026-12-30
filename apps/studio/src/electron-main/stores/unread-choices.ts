import { type PersonChoice } from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

import { type Store } from "./store";

/**
 * Tells a store's `switches` the person set from the ones it can't know. A
 * store whose file can't be read answers its defaults, which nobody chose,
 * as it does for a switch whose value there is none it knows, and its next
 * write puts them on disk, so from then on such a switch reads as `not read`
 * until it changes.
 */
export function createUnreadChoices<T extends object>(
  switches: readonly (keyof T & string)[],
) {
  const misread = new Set<string>();
  const setSince = new Set<string>();
  return {
    /** The JSON the store read, before its schema. */
    noteStored: (stored: unknown) => {
      for (const key of switches) {
        const value: unknown =
          typeof stored === "object" && stored !== null
            ? Reflect.get(stored, key)
            : undefined;
        if (value !== undefined && typeof value !== "boolean") {
          misread.add(key);
        }
      }
    },
    /** For the store's `onDidAnyChange`. */
    noteChange: (now?: Readonly<T>, before?: Readonly<T>) => {
      for (const [key, value] of Object.entries(now ?? {})) {
        if (!isEqual(value, before && Reflect.get(before, key))) {
          setSince.add(key);
        }
      }
    },
    /** The switch `key` of the store, as the person left it. */
    choice: (
      store: Store<T>,
      key: { [K in keyof T]: T[K] extends boolean ? K : never }[keyof T] &
        string,
    ): PersonChoice => {
      const value: unknown = store.get(key);
      return (store.answersDefaults || misread.has(key)) && !setSince.has(key)
        ? "not read"
        : value === true;
    },
  };
}
