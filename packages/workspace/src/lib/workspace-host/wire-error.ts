import { SerializedErrorSchema } from "@instrument-org/shared/exceptions";
import { mapEventIterator, ORPCError } from "@orpc/client";

import { SignInAgainError } from "../apps/mcp/sign-in-again-error";
import { SignInNeededError } from "../apps/sign-in-needed-error";
import {
  fromWireError,
  toWireError,
  type WireError,
} from "../bash-worker/protocol";
import { CdpCommandTimeoutError } from "../cdp-command-timeout-error";
import { DocumentChangedError } from "../document-changed-error";
import { TypedError } from "../errors";
import { FolderHeldUpError } from "../local-records/folder-gate";
import { SubprocessTreeTerminationError } from "../subprocess-tree";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";
import { isStream } from "./link";
import { type CROSSING_ERROR_NAMES, WORKSPACE_ERROR } from "./protocol";

/**
 * The class of each error that arrives as itself across a link
 * (`CROSSING_ERROR_NAMES`), by its name there.
 *
 * The shell's own protocol (`bash-worker/protocol.ts`) keeps its plain
 * `toWireError`/`fromWireError`, so the shell's bundle loads none of these.
 */
export const CROSSING_ERRORS = {
  CdpCommandTimeoutError,
  DocumentChangedError,
  FolderHeldUpError,
  SignInAgainError,
  SignInNeededError,
  SubprocessTreeTerminationError,
  "TypedError.APICall": TypedError.APICall,
  "TypedError.Conflict": TypedError.Conflict,
  "TypedError.FileSystem": TypedError.FileSystem,
  "TypedError.InvalidInput": TypedError.InvalidInput,
  "TypedError.NotFound": TypedError.NotFound,
  "TypedError.Parse": TypedError.Parse,
  "TypedError.ProviderLimitation": TypedError.ProviderLimitation,
  "TypedError.Storage": TypedError.Storage,
  "TypedError.Unknown": TypedError.Unknown,
  WorkspaceNotStartedError,
} as const satisfies Record<
  (typeof CROSSING_ERROR_NAMES)[number],
  abstract new (...args: never[]) => Error
>;

/**
 * Where in a crossing error's `data` its class in `CROSSING_ERRORS` is
 * named. Several of the classes leave `name` as `Error`, so the name alone
 * cannot say which one it was.
 */
const CROSSING_CLASS = "__crossingClass__";

const crossingClassByPrototype = new Map<object, string>(
  Object.entries(CROSSING_ERRORS).map(([key, crossing]) => [
    crossing.prototype,
    key,
  ]),
);

/** The nearest class in `CROSSING_ERRORS` that `error` is an instance of. */
function crossingClassOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  for (
    let prototype: unknown = Object.getPrototypeOf(error);
    typeof prototype === "object" &&
    prototype !== null &&
    prototype !== Error.prototype;
    prototype = Object.getPrototypeOf(prototype)
  ) {
    const key = crossingClassByPrototype.get(prototype);
    if (key !== undefined) {
      return key;
    }
  }
  return undefined;
}

/**
 * The error a link of a `WireError` came from: `source` is where it sat on
 * its parent (`cause`, `errors[2]`, `suppressed`).
 */
function linkedError(parent: unknown, source: string): unknown {
  if (typeof parent !== "object" || parent === null) {
    return undefined;
  }
  const indexed = /^errors\[(\d+)\]$/.exec(source);
  if (indexed) {
    const errors: unknown = Reflect.get(parent, "errors");
    return Array.isArray(errors) ? errors[Number(indexed[1])] : undefined;
  }
  return Reflect.get(parent, source);
}

/**
 * `data`, made from `error`, with each of `error`'s own fields that is a
 * string, number, boolean, null or undefined as it is: `toWireError` writes
 * undefined as `"[undefined]"` and cuts a long string short, and the code
 * that catches a crossing class reads its fields (a `DocumentChangedError`'s
 * address).
 */
function withOwnValues(
  error: unknown,
  data: WireError["data"],
): WireError["data"] {
  if (data === undefined || typeof error !== "object" || error === null) {
    return data;
  }
  return Object.fromEntries(
    Object.entries(data).map(([field, normalized]) => {
      const own: unknown = Reflect.get(error, field);
      const asItIs =
        Object.hasOwn(error, field) &&
        (own === null ||
          ["boolean", "number", "string", "undefined"].includes(typeof own));
      return [field, asItIs ? own : normalized];
    }),
  );
}

/** `wire`, made from `error`, with the crossing class of it and of each error it links named. */
function withCrossingClasses(error: unknown, wire: WireError): WireError {
  const key = crossingClassOf(error);
  return {
    ...wire,
    ...(key !== undefined && {
      data: {
        ...withOwnValues(error, wire.data),
        [CROSSING_CLASS]: key,
      },
    }),
    ...(wire.links && {
      links: wire.links.map((link) => ({
        error: withCrossingClasses(linkedError(error, link.source), link.error),
        source: link.source,
      })),
    }),
  };
}

/** `error` as it crosses a link, its class named where `CROSSING_ERRORS` has it. */
export function toCrossingWireError(error: unknown): WireError {
  return withCrossingClasses(error, toWireError(error));
}

/** Gives `error`, rebuilt from `wire`, and the errors it links their classes back. */
function restoreCrossingClasses(error: unknown, wire: WireError): void {
  if (typeof error !== "object" || error === null) {
    return;
  }
  const key = wire.data?.[CROSSING_CLASS];
  if (typeof key === "string" && Object.hasOwn(CROSSING_ERRORS, key)) {
    // `key` was checked to be one of the registry's own.
    const crossing = CROSSING_ERRORS[key as keyof typeof CROSSING_ERRORS];
    Object.setPrototypeOf(error, crossing.prototype);
  }
  Reflect.deleteProperty(error, CROSSING_CLASS);
  for (const link of wire.links ?? []) {
    // `fromWireError` rebuilds a cause and an AggregateError's errors.
    if (link.source === "cause" || link.source.startsWith("errors[")) {
      restoreCrossingClasses(linkedError(error, link.source), link.error);
    }
  }
}

/** The error a `toCrossingWireError` was made from, its class restored where `CROSSING_ERRORS` has it. */
export function fromCrossingWireError(wire: WireError): Error {
  const error = fromWireError(wire);
  restoreCrossingClasses(error, wire);
  return error;
}

/** `error` as an `ORPCError` that carries it across; an `ORPCError` crosses as itself. */
function toWorkspaceError(error: unknown): unknown {
  if (error instanceof ORPCError) {
    return error;
  }
  const wire = toCrossingWireError(error);
  return new ORPCError(WORKSPACE_ERROR, { data: wire, message: wire.value });
}

/** The error a `WORKSPACE_ERROR` carries; any other error as it is. */
function fromWorkspaceError(error: unknown): unknown {
  if (!(error instanceof ORPCError) || error.code !== WORKSPACE_ERROR) {
    return error;
  }
  const wire = SerializedErrorSchema.safeParse(error.data);
  return wire.success ? fromCrossingWireError(wire.data) : error;
}

/**
 * The serving side's interceptor (`serveOnPort`): what a procedure throws,
 * or the stream it answers ends with, crosses as a `WORKSPACE_ERROR` that
 * carries it. oRPC would otherwise send any error but its own as an
 * internal error with no message.
 */
export async function throwWireErrors({
  next,
}: {
  next: () => Promise<unknown>;
}): Promise<unknown> {
  let output: unknown;
  try {
    output = await next();
  } catch (error) {
    throw toWorkspaceError(error);
  }
  return isStream(output)
    ? mapEventIterator(output, {
        error: (error) => Promise.resolve(toWorkspaceError(error)),
        value: (item) => Promise.resolve(item),
      })
    : output;
}

/**
 * The calling side's interceptor (`overPort`): a `WORKSPACE_ERROR` is
 * thrown again as the error it carries, from a call or from the stream it
 * answered. An answer that holds a `WireError` as a value is left as it is.
 */
export async function rethrowWireErrors({
  next,
}: {
  next: () => Promise<unknown>;
}): Promise<unknown> {
  let output: unknown;
  try {
    output = await next();
  } catch (error) {
    throw fromWorkspaceError(error);
  }
  return isStream(output)
    ? mapEventIterator(output, {
        error: (error) => Promise.resolve(fromWorkspaceError(error)),
        value: (item) => Promise.resolve(item),
      })
    : output;
}
