import { type AnyRouter, os, type } from "@orpc/server";

import { type Notice } from "./notices";

/**
 * How one function main serves the host crosses:
 *
 * - `call`: answered once; its arguments go as they are, an `AbortSignal`
 *   among them, or in an options argument's `signal`, as the call's own
 *   signal, and an answer of bytes comes back as a `Buffer`.
 * - `stream`: answered with what it yields, item by item, until the call's
 *   signal aborts or the stream ends.
 * - `notice`: told one way through the notice lane (`notices.ts`), returning
 *   at once, as the synchronous function it stands for does; the host's
 *   stand-in answers a promise that settles once main has applied it.
 */
type RowKind = "call" | "notice" | "stream";

/**
 * How a function answering `R` may cross, so the host's stand-in answers as
 * the function's own type says: a promise of an async iterable as a
 * `stream`, any other promise as a `call`, and nothing as a `notice`. A
 * function answering a value at once crosses no way: the host reads it from
 * its copy of main's state instead.
 */
type RowKindOf<R> = [R] extends [PromiseLike<infer A>]
  ? [A] extends [AsyncIterable<unknown>]
    ? "stream"
    : "call"
  : [R] extends [undefined | void]
    ? "notice"
    : never;

/**
 * The rows of `T`: each function main serves, by its name in `T`, with how
 * it crosses, and the rows of each group of functions under it. A member
 * not named is not served.
 */
export type RowTable<T> = {
  [K in keyof T]?: NonNullable<T[K]> extends (...args: never[]) => infer R
    ? RowKindOf<R>
    : RowTable<NonNullable<T[K]>>;
};

/** Any table of rows, as the functions that walk one read it. */
interface AnyRowTable {
  readonly [name: string]: AnyRowTable | RowKind | undefined;
}

/**
 * The members of `T` a table `R` names, typed as `T` has them: what the
 * host is handed in place of main's own functions, but that each notice
 * answers a promise that settles once main has applied it (`noticeLane`).
 */
export type RowsOf<T, R> = {
  -readonly [K in keyof R & keyof T]-?: R[K] extends "notice"
    ? NonNullable<T[K]> extends (...args: infer A) => unknown
      ? (...args: A) => Promise<void>
      : never
    : R[K] extends RowKind
      ? NonNullable<T[K]>
      : RowsOf<NonNullable<T[K]>, R[K]>;
};

/** `rows` as a table of `T`'s rows, checked to name only members of `T`. */
export function rowTable<T>() {
  return <const R extends RowTable<T>>(
    rows: R & Record<Exclude<keyof R, keyof T>, never>,
  ): R => rows;
}

/**
 * A call's arguments as they cross: where an `AbortSignal` was, or an
 * options argument's `signal`, the signal is left out, and the serving side
 * puts the call's own signal back there.
 */
interface RowInput {
  args: unknown[];
  signals: { at: number; in: "argument" | "options" }[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function toRowInput(args: readonly unknown[]): {
  input: RowInput;
  signal?: AbortSignal;
} {
  let signal: AbortSignal | undefined;
  const signals: RowInput["signals"] = [];
  const sent = args.map((arg, at) => {
    if (arg instanceof AbortSignal) {
      signal = arg;
      signals.push({ at, in: "argument" });
      return null;
    }
    if (isPlainObject(arg) && arg.signal instanceof AbortSignal) {
      signal = arg.signal;
      signals.push({ at, in: "options" });
      const { signal: _signal, ...options } = arg;
      return options;
    }
    return arg;
  });
  return { input: { args: sent, signals }, ...(signal && { signal }) };
}

function fromRowInput(
  { args, signals }: RowInput,
  signal: AbortSignal | undefined,
): unknown[] {
  const restored = [...args];
  for (const place of signals) {
    restored[place.at] =
      place.in === "argument"
        ? signal
        : { ...(restored[place.at] as object), signal };
  }
  return restored;
}

/** An answer of bytes as a `Buffer`, which a structured clone turns into a plain `Uint8Array`. */
function fromWire(answer: unknown): unknown {
  return answer instanceof Uint8Array && !Buffer.isBuffer(answer)
    ? Buffer.from(answer.buffer, answer.byteOffset, answer.byteLength)
    : answer;
}

async function* streamOf(items: AsyncIterable<unknown>) {
  yield* items;
}

/** A function of `owner` by name, bound to it, or undefined where it has none. */
function functionOf(
  owner: unknown,
  name: string,
): ((...args: unknown[]) => unknown) | undefined {
  const member: unknown =
    typeof owner === "object" && owner !== null
      ? Reflect.get(owner, name)
      : undefined;
  return typeof member === "function"
    ? (...args: unknown[]): unknown =>
        Reflect.apply(member, owner, args) as unknown
    : undefined;
}

/**
 * The router main serves the host for the rows of `table`, each calling
 * the function of `implementation` it names (main's own config, or a
 * service). A row whose function `implementation` does not have throws,
 * naming it. Notices are served by the notice lane (`noticeHandlers`).
 */
export function serveRows(
  table: AnyRowTable,
  implementation: unknown,
  path: readonly string[] = [],
): AnyRouter {
  const router: Record<string, AnyRouter> = {};
  for (const [name, row] of Object.entries(table)) {
    const where = [...path, name];
    if (row === undefined || row === "notice") {
      continue;
    }
    if (typeof row === "object") {
      const group: unknown =
        typeof implementation === "object" && implementation !== null
          ? Reflect.get(implementation, name)
          : undefined;
      router[name] = serveRows(row, group, where);
      continue;
    }
    router[name] = os
      .input(type<RowInput>())
      .handler(async ({ input, signal }) => {
        const call = functionOf(implementation, name);
        if (!call) {
          throw new Error(`Main has no ${where.join(".")}`);
        }
        const answer = await call(...fromRowInput(input, signal));
        // An async iterable is the one answer a stream row gives.
        return row === "stream"
          ? streamOf(answer as AsyncIterable<unknown>)
          : answer;
      });
  }
  return router;
}

/**
 * Each notice row of `table`, by its dotted path, with the function of
 * `implementation` that applies it: what main's side of the notice lane
 * (`applyNotices`) calls. A notice `implementation` has no function for is
 * left out, so applying it throws, naming it.
 */
export function noticeHandlers(
  table: AnyRowTable,
  implementation: unknown,
  path: readonly string[] = [],
  handlers = new Map<string, (...args: unknown[]) => unknown>(),
): Map<string, (...args: unknown[]) => unknown> {
  for (const [name, row] of Object.entries(table)) {
    if (typeof row === "object") {
      const group: unknown =
        typeof implementation === "object" && implementation !== null
          ? Reflect.get(implementation, name)
          : undefined;
      noticeHandlers(row, group, [...path, name], handlers);
    } else if (row === "notice") {
      const apply = functionOf(implementation, name);
      if (apply) {
        handlers.set([...path, name].join("."), apply);
      }
    }
  }
  return handlers;
}

/**
 * The functions the host is handed for the rows of `table`, each reaching
 * main through `client` (oRPC's client of what `serveRows` served, over a
 * link or in this process), and each notice told through `say`, answering
 * what `say` answers.
 */
export function rowsFromMain<T, const R extends RowTable<T>>(
  table: R,
  client: unknown,
  say: (notice: Notice) => Promise<void>,
): RowsOf<T, R> {
  // Built by walking the table, whose names are checked against `T`.
  return rowsAt(table, client, say, []) as RowsOf<T, R>;
}

function rowsAt(
  table: AnyRowTable,
  client: unknown,
  say: (notice: Notice) => Promise<void>,
  path: readonly string[],
): unknown {
  const rows: Record<string, unknown> = {};
  for (const [name, row] of Object.entries(table)) {
    const where = [...path, name];
    // oRPC's client is a proxy that answers every name it is asked for.
    const member: unknown = Reflect.get(client as object, name);
    if (row === undefined) {
      continue;
    }
    if (typeof row === "object") {
      rows[name] = rowsAt(row, member, say, where);
    } else if (row === "notice") {
      rows[name] = (...args: unknown[]) => say({ args, row: where.join(".") });
    } else {
      rows[name] = async (...args: unknown[]) => {
        const { input, signal } = toRowInput(args);
        // oRPC's client of a procedure is a function of its input and options.
        const call = member as (
          input: RowInput,
          options: { signal?: AbortSignal },
        ) => Promise<unknown>;
        const answer = await call(input, { ...(signal && { signal }) });
        return row === "stream" ? answer : fromWire(answer);
      };
    }
  }
  return rows;
}
