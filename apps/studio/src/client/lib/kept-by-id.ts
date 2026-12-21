import { type KeptFile } from "@/shared/kept-state";
import { useAtomValue, useSetAtom, type WritableAtom } from "jotai";
import { type RESET, selectAtom } from "jotai/utils";
import { isEqual } from "radashi";
import { type SetStateAction, useMemo } from "react";
import { type z } from "zod";

import { keptMembersAtom } from "./kept-state";

type ById<T> = Readonly<Record<string, T>>;

/** What a kept atom is set with, as `atomWithStorage` takes it. */
type KeptChange<T> = T | typeof RESET | ((current: T) => T | typeof RESET);

type ByIdAtom<T> = WritableAtom<ById<T>, [KeptChange<ById<T>>], void>;

/**
 * Values kept across launches by id, each a member of `file` under `key`
 * (`<name>.v<n>`), so two windows writing different ids never undo each other.
 * A member `value` does not parse is left unread. For words typed into a box
 * that a reload or a renderer crash would otherwise lose: whoever writes one
 * removes it again once the box sends, saves or is canceled.
 */
export function keptByIdAtom<S extends z.ZodType>(
  file: KeptFile,
  key: string,
  value: S,
): ByIdAtom<z.output<S>> {
  return keptMembersAtom<ById<z.output<S>>>(() => file, key, {
    join: (members) =>
      Object.fromEntries(
        [...members].flatMap(([id, kept]) => {
          const read = value.safeParse(kept);
          return read.success ? [[id, read.data]] : [];
        }),
      ),
    split: (all) => new Map(Object.entries(all)),
  });
}

/** `all` with `value` under `id`, or without `id` when `value` is `undefined` or empty text. */
export function withKept<T>(
  all: ById<T>,
  id: string,
  value: T | undefined,
): ById<T> {
  const { [id]: _was, ...rest } = all;
  return value === undefined || value === "" ? rest : { ...rest, [id]: value };
}

/**
 * One id's value of a `keptByIdAtom` (or any kept record by id), drawn again
 * only as that id's value changes, and a setter that removes it given
 * `undefined` or empty text. With no id there is nothing, and the setter does
 * nothing.
 */
export function useKeptById<T>(
  byId: ByIdAtom<T>,
  id: string | undefined,
): [T | undefined, (value: SetStateAction<T | undefined>) => void] {
  const valueAtom = useMemo(
    () =>
      selectAtom(
        byId,
        (all): T | undefined => (id === undefined ? undefined : all[id]),
        isEqual,
      ),
    [byId, id],
  );
  const value = useAtomValue(valueAtom);
  const setAll = useSetAtom(byId);
  const setValue = (next: SetStateAction<T | undefined>) => {
    if (id === undefined) {
      return;
    }
    setAll((all) =>
      withKept(
        all,
        id,
        typeof next === "function"
          ? // A kept value is JSON, never a function, so a function is a change to it.
            (next as (current: T | undefined) => T | undefined)(all[id])
          : next,
      ),
    );
  };
  return [value, setValue];
}
