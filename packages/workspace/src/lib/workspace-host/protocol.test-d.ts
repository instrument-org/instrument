import { describe, expectTypeOf, it } from "vitest";

import { type WorkspaceConfig } from "../../types";
import { type HostClient } from "./host-router";
import {
  type ANSWERED_IN_HOST,
  type CROSSINGS,
  type HOST_STREAMS,
  type MainRowPath,
  type ROWS_IN_CONFIG,
  type RowPath,
  type WHY_IN_MAIN,
} from "./protocol";

type AnyFunction = (...args: never[]) => unknown;

/** Each function in `T` by its dotted path, as deep as the config nests. */
type FunctionPath<
  T,
  Prefix extends string = "",
  Depth extends unknown[] = [],
> = Depth["length"] extends 4
  ? never
  : {
      [K in keyof T & string]-?: NonNullable<T[K]> extends AnyFunction
        ? `${Prefix}${K}`
        : NonNullable<T[K]> extends
              | bigint
              | boolean
              | number
              | readonly unknown[]
              | string
          ? never
          : NonNullable<T[K]> extends object
            ? FunctionPath<
                NonNullable<T[K]>,
                `${Prefix}${K}.`,
                [...Depth, unknown]
              >
            : never;
    }[keyof T & string];

/**
 * Each procedure of an oRPC client `C` by its dotted path, of those that
 * answer a stream (`Stream` true) or a single answer (false).
 */
type ProcedurePath<
  C,
  Stream extends boolean,
  Prefix extends string = "",
  Depth extends unknown[] = [],
> = Depth["length"] extends 6
  ? never
  : {
      [K in keyof C & string]-?: C[K] extends (
        ...args: never[]
      ) => Promise<infer Answer>
        ? (
            [Answer] extends [AsyncIterable<unknown>] ? true : false
          ) extends Stream
          ? `${Prefix}${K}`
          : never
        : ProcedurePath<C[K], Stream, `${Prefix}${K}.`, [...Depth, unknown]>;
    }[keyof C & string];

/**
 * A procedure under a `live` or `events` group, or called `live`
 * (packages/workspace/AGENTS.md).
 */
type UnderLiveOrEvents =
  | `${string}.events.${string}`
  | `${string}.live`
  | `${string}.live.${string}`;

type ConfigRowPath = RowPath<typeof ROWS_IN_CONFIG>;

describe("what crosses between main and the host", () => {
  it("sorts every function of the workspace config once", () => {
    expectTypeOf<keyof typeof CROSSINGS>().toEqualTypeOf<
      FunctionPath<WorkspaceConfig>
    >();
    expectTypeOf<
      Extract<ConfigRowPath, keyof typeof ANSWERED_IN_HOST>
    >().toEqualTypeOf<never>();
  });

  it("says why each row main serves lives in main", () => {
    expectTypeOf<keyof typeof WHY_IN_MAIN>().toEqualTypeOf<MainRowPath>();
  });

  it("names every stream of the host outside a live or events group", () => {
    expectTypeOf<
      Exclude<ProcedurePath<HostClient, true>, UnderLiveOrEvents>
    >().toEqualTypeOf<(typeof HOST_STREAMS)[number]>();
    expectTypeOf<
      Extract<ProcedurePath<HostClient, false>, UnderLiveOrEvents>
    >().toEqualTypeOf<never>();
  });
});
