import { type AnyRouter, os, type } from "@orpc/server";
import { AsyncLocalStorage } from "node:async_hooks";

/*
 * How what `protocol.ts` lists crosses: the rows main serves the host and
 * the host's stand-ins for them, the notice lane the host tells main
 * through, and the order the host applies main's inbox batches in.
 */

/**
 * One thing the host tells main one way: the row it stands for, by its
 * dotted path (`browser.sleepGuest`, `captureException`), and the
 * arguments it was told with.
 */
export interface Notice {
  args: unknown[];
  row: string;
}

/**
 * Whether `error` is a message refused before it was sent, for holding a
 * value no structured clone carries (a function, a class's instance of the
 * runtime's own): Node's port throws a `DataCloneError`, and V8's
 * serializer under Electron's an `Error` saying the same.
 */
function isCloneFailure(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "DataCloneError" ||
      // oxlint-disable-next-line studio/no-word-matching -- V8's serializer's own message, the one sign of a clone failure it gives under Electron
      /could not be cloned/.test(error.message))
  );
}

/**
 * The host's side of the notice lane: notices said in one tick go to main
 * as one batch, posted once the batch before it has been answered, so main
 * applies them in the order they were said. `say` returns at once, as the
 * synchronous function each notice stands for does, with a promise that
 * settles once main has applied the batch the notice went in, or once
 * posting it failed; it never rejects. A batch that fails to post goes to
 * `failed`, and the next batch still posts. A batch refused for a notice no
 * message can carry was never sent, so its notices are then posted one at a
 * time, in order, and only the ones refused alone go to `failed`.
 */
export function noticeLane({
  failed,
  post,
}: {
  failed: (error: unknown) => void;
  post: (batch: Notice[]) => Promise<unknown>;
}): (notice: Notice) => Promise<void> {
  /** This tick's batch, until the tick ends. */
  let gathering: { applied: Promise<void>; notices: Notice[] } | undefined;
  let posting = Promise.resolve();
  return (notice) => {
    if (gathering) {
      gathering.notices.push(notice);
      return gathering.applied;
    }
    const notices = [notice];
    const gathered = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        gathering = undefined;
        resolve();
      });
    });
    const applied = Promise.all([posting, gathered]).then(async () => {
      try {
        await post(notices);
      } catch (error) {
        if (notices.length === 1 || !isCloneFailure(error)) {
          failed(error);
          return;
        }
        for (const one of notices) {
          try {
            await post([one]);
          } catch (alone) {
            failed(alone);
          }
        }
      }
    });
    gathering = { applied, notices };
    posting = applied;
    return applied;
  };
}

/**
 * Main's side of the notice lane: applies each notice of `batch` in order,
 * through the handler its row names. Each stands alone: one that throws,
 * or whose row has no handler, goes to `capture`, and the rest still apply.
 */
export function applyNotices(
  batch: readonly Notice[],
  handlers: ReadonlyMap<string, (...args: unknown[]) => unknown>,
  capture: (error: unknown, notice: Notice) => void,
): void {
  for (const notice of batch) {
    try {
      const apply = handlers.get(notice.row);
      if (!apply) {
        throw new Error(`Main has no notice "${notice.row}"`);
      }
      apply(...notice.args);
    } catch (error) {
      capture(error, notice);
    }
  }
}

/**
 * How one function main serves the host crosses:
 *
 * - `call`: answered once; its arguments go as they are, an `AbortSignal`
 *   among them, or in an options argument's `signal`, as the call's own
 *   signal, and an answer of bytes comes back as a `Buffer`.
 * - `stream`: answered with what it yields, item by item, until the call's
 *   signal aborts or the stream ends.
 * - `notice`: told one way through the notice lane (`noticeLane`), returning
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

/**
 * Batches applied strictly in `seq` order, whatever order they arrive in:
 * one that arrives after a gap is held until the batches before it have
 * applied. A batch already applied or held is ignored, so main may post a
 * number again with no messages where posting it failed. Answers from main
 * wait on `applied` (`inbox-barrier.ts`).
 */
function inboxInSeqOrder() {
  let appliedSeq = 0;
  const held = new Map<
    number,
    {
      apply: () => Promise<void>;
      reject: (error: unknown) => void;
      resolve: () => void;
    }
  >();
  const waiting = new Set<{ resolve: () => void; seq: number }>();
  /** The seq of the batch whose messages are being applied, through everything its handlers start. */
  const applying = new AsyncLocalStorage<number>();
  let draining = false;

  const drain = async () => {
    if (draining) {
      return;
    }
    draining = true;
    for (
      let next = held.get(appliedSeq + 1);
      next;
      next = held.get(appliedSeq + 1)
    ) {
      const seq = appliedSeq + 1;
      held.delete(seq);
      try {
        await applying.run(seq, next.apply);
        next.resolve();
      } catch (error) {
        next.reject(error);
      }
      appliedSeq = seq;
      for (const waiter of waiting) {
        if (waiter.seq <= appliedSeq) {
          waiting.delete(waiter);
          waiter.resolve();
        }
      }
    }
    draining = false;
  };

  return {
    /**
     * Settles once every batch up to `seq` has applied. A call made while a
     * batch's own messages apply waits for nothing: the batch it would wait
     * for may be the one applying, which is waiting on that call. Work that
     * batch started (a timer, a stream) keeps its seq after it has applied,
     * and waits as any other call does from then.
     */
    applied(seq: number): Promise<void> {
      const startedBy = applying.getStore();
      if (
        seq <= appliedSeq ||
        (startedBy !== undefined && startedBy > appliedSeq)
      ) {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        waiting.add({ resolve, seq });
      });
    },
    /** Applies batch `seq` with `apply` once those before it have; settles as it does. */
    post(seq: number, apply: () => Promise<void>): Promise<void> {
      if (seq <= appliedSeq || held.has(seq)) {
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        held.set(seq, { apply, reject, resolve });
        void drain();
      });
    },
  };
}

/** This process's inbox from main, in the order main numbered its batches. */
const inOrder = inboxInSeqOrder();

/**
 * Applies batch `seq` with `apply` in this process's inbox once every batch
 * numbered before it has applied (`inboxInSeqOrder`'s `post`).
 */
export function postInboxBatch(
  seq: number,
  apply: () => Promise<void>,
): Promise<void> {
  return inOrder.post(seq, apply);
}

/**
 * Settles once this process's inbox has applied every batch up to `seq`
 * (`inboxInSeqOrder`'s `applied`).
 */
export function whenInboxApplied(seq: number): Promise<void> {
  return inOrder.applied(seq);
}
