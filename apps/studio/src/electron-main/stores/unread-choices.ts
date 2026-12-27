import { type PersonChoice } from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

/**
 * Tells a store's switches the person set from the ones it can't know. A
 * store whose file can't be read answers its defaults, which nobody chose,
 * and its next write puts them on disk, so from then on a switch reads as
 * `not read` until it changes.
 */
export function createUnreadChoices<T extends object>() {
  let isUnread = false;
  const setSince = new Set<string>();
  return {
    /** The store's `deserialize` could not read its file. */
    noteUnread: () => {
      isUnread = true;
    },
    /** For the store's `onDidAnyChange`. */
    noteChange: (now?: Readonly<T>, before?: Readonly<T>) => {
      for (const [key, value] of Object.entries(now ?? {})) {
        if (!isEqual(value, before && Reflect.get(before, key))) {
          setSince.add(key);
        }
      }
    },
    /** The switch `key`, which the store answers as `value`, as the person left it. */
    choice: (key: keyof T & string, value: boolean): PersonChoice =>
      isUnread && !setSince.has(key) ? "not read" : value,
  };
}
