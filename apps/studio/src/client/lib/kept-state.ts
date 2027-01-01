import {
  type FilesMoved,
  type KeptFile,
  type TabsAsk,
  type TabsChanged,
  WINDOW_KEPT_FILE,
} from "@/shared/kept-state";
import { atom, getDefaultStore } from "jotai";
import { atomWithStorage, RESET } from "jotai/utils";
import { windowApi } from "@/shared/window-api";

/**
 * What the windows keep across launches, as this window holds it: read from
 * the preload once, written through to the main process (which owns the
 * files, see `stores/workspace/kept-state.ts`), and kept up with what other
 * windows write. Outside Electron (tests) it is memory alone.
 */
let values: Map<string, unknown> | null = null;

/** Each kept atom set back to its default in the default store, which `clearKeptState` runs. */
const keptAtomResets = new Set<() => void>();

const listeners = new Set<
  (file: KeptFile, key: string, value: unknown) => void
>();

/** The preload's side of the kept state, where there is one. */
function bridge() {
  return windowApi()?.keptState;
}

/** Where a value is held in this window: its file and key together. */
const slotOf = (file: KeptFile, key: string) => `${file}/${key}`;

function kept(): Map<string, unknown> {
  if (values) {
    return values;
  }
  values = new Map(
    Object.entries(bridge()?.initial ?? {}).flatMap(([file, keys]) =>
      Object.entries(keys).map(([key, value]) => [`${file}/${key}`, value]),
    ),
  );
  bridge()?.onChange((file, key, value) => {
    remember(file, key, value);
    for (const listener of listeners) {
      listener(file, key, value);
    }
  });
  bridge()?.onTabsChanged(hearTabsChanged);
  return values;
}

/** Who hears which of this window's asks of the tabs the main process has answered. */
const answerListeners = new Set<(id: string) => void>();

/** Who hears of the files and folders the app renames or moves. */
const moveListeners = new Set<(moved: FilesMoved) => void>();

/**
 * What a change to the tabs changed, as the main process tells it: every
 * member is taken in before anyone hears of one, so no reader sees half of a
 * tab's move, and the ask it answers is let go only after. A move of files is
 * heard before any of it, so a screen on one has followed it by the time its
 * tab's address changes.
 */
export function hearTabsChanged({ answers, changes, moved }: TabsChanged) {
  if (moved) {
    for (const listener of moveListeners) {
      listener(moved);
    }
  }
  for (const [file, key, value] of changes) {
    remember(file, key, value);
  }
  for (const [file, key, value] of changes) {
    for (const listener of listeners) {
      listener(file, key, value);
    }
  }
  if (answers !== undefined) {
    for (const listener of answerListeners) {
      listener(answers);
    }
  }
}

/** Calls `listener` with the files and folders each rename or move the app makes took, ahead of the tabs that follow it. */
export function onFilesMoved(listener: (moved: FilesMoved) => void) {
  kept();
  moveListeners.add(listener);
  return () => {
    moveListeners.delete(listener);
  };
}

let asks = 0;

/** An id for an ask of the tabs, which no other ask of this window's has. */
export function nextTabAskId(): string {
  asks += 1;
  return asks.toString();
}

/**
 * Asks the main process, which owns the tabs, for one change to them.
 * False outside Electron, where no one owns them but the asker.
 */
export function askTabs(ask: TabsAsk): boolean {
  const owner = bridge();
  if (!owner) {
    return false;
  }
  kept();
  owner.askTabs(ask);
  return true;
}

/** Calls `listener` with each of this window's asks as the main process answers it. */
export function onTabsAnswered(listener: (id: string) => void) {
  kept();
  answerListeners.add(listener);
  return () => {
    answerListeners.delete(listener);
  };
}

function remember(file: KeptFile, key: string, value: unknown) {
  if (value === undefined) {
    kept().delete(slotOf(file, key));
  } else {
    kept().set(slotOf(file, key), value);
  }
}

/** Keeps a value under a key of a file, here and on disk; `undefined` removes it. */
export function writeKept(file: KeptFile, key: string, value: unknown) {
  remember(file, key, value);
  bridge()?.set(file, key, value);
}

/** One key of `window` as every other window kept it, closed ones that can come back included. */
export function keptInOtherWindows(key: string): unknown[] {
  return bridge()?.otherWindows(key) ?? [];
}

/**
 * Whether a kept value is the same kind of thing as the default: a number
 * for a number, an array for an array, and so on. A key's version guards
 * what its value means; this guards against a value of another shape
 * entirely (a file edited by hand, a key reused), which would otherwise
 * reach code that maps over it.
 */
function isLike<T>(value: unknown, initial: T): value is T {
  if (initial === null) {
    return value === null || typeof value === "string";
  }
  if (Array.isArray(initial)) {
    return Array.isArray(value);
  }
  return (
    typeof value === typeof initial && value !== null && !Array.isArray(value)
  );
}

/**
 * A value the windows keep across launches, under `key` in one of the kept
 * files, read before the first render. The key carries a version (`.v1`),
 * bumped when what the value means changes so an old one is ignored rather
 * than misread. `read` makes what was kept into what this build uses, for a
 * value that needs more than a check of its kind; it returns the default for
 * anything it cannot use.
 */
export function keptAtom<T>(
  file: KeptFile,
  key: string,
  initial: T,
  read?: (value: unknown, initial: T) => T,
) {
  const parse = (value: unknown): T => {
    if (value === undefined) {
      return initial;
    }
    if (read) {
      return read(value, initial);
    }
    return isLike(value, initial) ? value : initial;
  };
  const valueAtom = atomWithStorage<T>(
    key,
    initial,
    {
      getItem: () => parse(kept().get(slotOf(file, key))),
      removeItem: () => {
        writeKept(file, key, undefined);
      },
      setItem: (_, value) => {
        writeKept(file, key, value);
      },
      subscribe: (_, callback) => {
        const listener = (
          changedFile: KeptFile,
          changedKey: string,
          value: unknown,
        ) => {
          if (changedFile === file && changedKey === key) {
            callback(parse(value));
          }
        };
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    { getOnInit: true },
  );
  keptAtomResets.add(() => {
    getDefaultStore().set(valueAtom, RESET);
  });
  return valueAtom;
}

/**
 * A value main alone writes, of this window's own file (`APP_TABS_KEY`,
 * `TAB_GROUPS_KEY`) or of another `file` every window shares
 * (`PROJECT_WELLS_KEY`): the window asks each change of it by name, shows its
 * asks at once over what main last told it, and lets each go as its answer
 * comes, as `window-tabs.ts` does for the tab groups. `apply` is the same
 * change main makes, and `share` keeps what is the same as the value shown
 * before as the very objects it was. Outside Electron, with no one to ask,
 * the window keeps the value itself. `seed` sets it whole, as a test starts
 * from it.
 */
export function mainKeptAtom<
  T extends object | null,
  C extends { arg: unknown; op: string },
>(
  key: string,
  initial: T,
  {
    apply,
    file = WINDOW_KEPT_FILE,
    read,
    share = (_was, now) => now,
  }: {
    apply: (value: T, command: C) => T;
    file?: KeptFile;
    read: (value: unknown, initial: T) => T;
    share?: (was: T, now: T) => T;
  },
) {
  const keptValueAtom = keptAtom<T>(file, key, initial, read);
  const askedAtom = atom<readonly { command: C; id: string }[]>([]);
  askedAtom.onMount = (set) =>
    onTabsAnswered((id) => {
      set((asked) =>
        asked.some((each) => each.id === id)
          ? asked.filter((each) => each.id !== id)
          : asked,
      );
    });
  let lastShown: { value: T } | undefined;
  const shown = atom(
    (get) => {
      const now = get(askedAtom).reduce(
        (value, ask) => apply(value, ask.command),
        get(keptValueAtom),
      );
      lastShown = {
        value: lastShown === undefined ? now : share(lastShown.value, now),
      };
      return lastShown.value;
    },
    (get, set, command: C) => {
      const current = get(shown);
      const next = apply(current, command);
      if (next === current) {
        return;
      }
      const asked = { command, id: nextTabAskId() };
      if (
        askTabs({
          command: { args: [command.arg], op: command.op },
          id: asked.id,
          windowKey: key,
        })
      ) {
        set(askedAtom, (all) => [...all, asked]);
      } else {
        set(keptValueAtom, next);
      }
    },
  );
  const seed = atom(null, (get, set, value: T | ((current: T) => T)) => {
    set(keptValueAtom, isChange(value) ? value(get(keptValueAtom)) : value);
  });
  return { atom: shown, seed };
}

/** Whether a seed is a change to the value rather than the value, which is never a function. */
function isChange<T extends object | null>(
  seed: T | ((current: T) => T),
): seed is (current: T) => T {
  return typeof seed === "function";
}

/**
 * Forgets everything kept, for tests, which share one module between them,
 * and one default store: a kept atom there holds the last test's value until
 * a component mounts it and it reads again, which is after the next window's
 * first render.
 *
 * @testonly
 */
export function clearKeptState() {
  values = new Map();
  for (const reset of keptAtomResets) {
    reset();
  }
}

/** A value as it is kept, for what an earlier build kept under a key no atom reads. */
export function readKept(file: KeptFile, key: string): unknown {
  return kept().get(slotOf(file, key));
}

/** A value kept and taken back out, for what an earlier build kept under another key. */
export function takeKept(file: KeptFile, key: string): unknown {
  const value = kept().get(slotOf(file, key));
  if (value !== undefined) {
    writeKept(file, key, undefined);
  }
  return value;
}

/**
 * A value kept member by member, each under a key of its own, in the file
 * `fileOf` names for it. A window writes only the members it changed, so two
 * windows changing different ones at once never undo each other, as whole
 * writes crossing on their way through the main process would.
 */
export function keptMembersAtom<T>(
  fileOf: (member: string) => KeptFile,
  key: string,
  {
    join,
    split,
  }: {
    join: (members: Map<string, unknown>) => T;
    split: (value: T) => Map<string, unknown>;
  },
) {
  const prefix = `${key}/`;
  const memberOf = (slot: string) => {
    const at = slot.indexOf(`/${prefix}`);
    const member = at === -1 ? "" : slot.slice(at + 1 + prefix.length);
    return member !== "" && slot === slotOf(fileOf(member), prefix + member)
      ? [member]
      : [];
  };
  const memberKeys = () => [...kept().keys()].flatMap(memberOf);
  const read = (): T =>
    join(
      new Map(
        memberKeys().map((member) => [
          member,
          kept().get(slotOf(fileOf(member), prefix + member)),
        ]),
      ),
    );
  const membersAtom = atomWithStorage<T>(
    key,
    join(new Map()),
    {
      getItem: read,
      removeItem: () => {
        for (const member of memberKeys()) {
          writeKept(fileOf(member), prefix + member, undefined);
        }
      },
      setItem: (_, value) => {
        const members = split(value);
        for (const member of memberKeys()) {
          if (!members.has(member)) {
            writeKept(fileOf(member), prefix + member, undefined);
          }
        }
        for (const [member, entry] of members) {
          const file = fileOf(member);
          const before = kept().get(slotOf(file, prefix + member));
          if (JSON.stringify(before) !== JSON.stringify(entry)) {
            writeKept(file, prefix + member, entry);
          }
        }
      },
      subscribe: (_, callback) => {
        const listener = (_file: KeptFile, changedKey: string) => {
          if (changedKey.startsWith(prefix)) {
            callback(read());
          }
        };
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    { getOnInit: true },
  );
  keptAtomResets.add(() => {
    getDefaultStore().set(membersAtom, RESET);
  });
  return membersAtom;
}
