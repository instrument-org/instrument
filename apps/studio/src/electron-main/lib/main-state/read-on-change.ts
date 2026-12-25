import { type MainStateSource } from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

/**
 * Where main reads one service's part of the host's state, as
 * `readOnChange` makes it: `check` reads again at once what may change
 * with no event to say so.
 */
interface MainStateReadOnChange<T> extends MainStateSource<T> {
  /** Reads again what `readChecked` reads, and pushes the fields that changed. */
  check(): void;
}

/** One `changes` subscriber, with the state it was last sent. */
interface Subscriber<T> {
  push: (changed: Partial<T>) => void;
  sent: T;
}

/** Hands `subscriber` the fields of `now` that differ from what it was last sent. */
function pushChanged<T extends object>(
  subscriber: Subscriber<T>,
  now: Partial<T>,
): void {
  const changed = Object.fromEntries(
    Object.entries(now).filter(
      ([field, value]) => !isEqual(value, Reflect.get(subscriber.sent, field)),
    ),
  );
  if (Object.keys(changed).length === 0) {
    return;
  }
  // Built from `now`'s own fields, which are `T`'s.
  const fields = changed as Partial<T>;
  subscriber.sent = { ...subscriber.sent, ...fields };
  subscriber.push(fields);
}

/**
 * A service's part of main's state, read whole by `read`: read again once
 * `onChange` hears a change (as many changes as come in one go read once,
 * before any later step of the call that made them), and pushed field by
 * field where it reads otherwise than it was last sent. `readChecked`,
 * where given, reads the fields whose sources may change with no event,
 * which `check` reads again at once.
 */
export function readOnChange<T extends object>({
  onChange,
  read,
  readChecked,
}: {
  onChange: (readSoon: () => void) => () => void;
  read: () => T;
  readChecked?: () => Partial<T>;
}): MainStateReadOnChange<T> {
  const subscribers = new Set<Subscriber<T>>();
  return {
    changes: (push) => {
      const subscriber: Subscriber<T> = { push, sent: read() };
      subscribers.add(subscriber);
      let isQueued = false;
      const stop = onChange(() => {
        if (isQueued) {
          return;
        }
        isQueued = true;
        queueMicrotask(() => {
          isQueued = false;
          if (subscribers.has(subscriber)) {
            pushChanged(subscriber, read());
          }
        });
      });
      return () => {
        subscribers.delete(subscriber);
        stop();
      };
    },
    check: () => {
      if (subscribers.size === 0 || !readChecked) {
        return;
      }
      const now = readChecked();
      for (const subscriber of subscribers) {
        pushChanged(subscriber, now);
      }
    },
    full: () => {
      const now = read();
      // What a run is sent whole is what each later change is told against.
      for (const subscriber of subscribers) {
        subscriber.sent = now;
      }
      return now;
    },
  };
}
