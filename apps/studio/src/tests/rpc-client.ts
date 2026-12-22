import { type rpcClient } from "@/client/rpc/client";
import {
  createTanstackQueryUtils,
  OPERATION_CONTEXT_SYMBOL,
} from "@orpc/tanstack-query";

/**
 * What a route answers, by its path under `rpcClient` ("files.open").
 * Undefined leaves the caller waiting.
 */
type Answer = (route: string, input: unknown) => unknown;
interface Answers {
  call?: Answer;
  mutate?: Answer;
  query?: Answer;
}

/**
 * The stand-in for `rpcClient` in a test that renders or calls something
 * reading it. Mock the client with it:
 *
 *     vi.mock("@/client/rpc/client", async () => ({
 *       rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
 *         files: { open: { call: open } },
 *       }),
 *     }));
 *
 * The test names only the routes it is about. Every other route is there too
 * and never answers, the way one still loading is, so a component that comes
 * to read one more leaves the test as it was. A test about many routes
 * answers those it does not name by path, in `answers`: queries, live ones
 * included, with `query`, plain calls with `call`, mutations with `mutate`.
 *
 * The query keys and options are oRPC's own, over a connection that only
 * this answers.
 */
export function fakeRpcClient(
  routes: object = {},
  answers: Answers = {},
): typeof rpcClient {
  // `as`: a client answering by name has no type of its own.
  const utils = createTanstackQueryUtils(connection([], answers) as never);
  return over(utils, routes) as typeof rpcClient;
}

/** The client oRPC's utilities call: any path, answered from `answers`. */
function connection(route: string[], answers: Answers): object {
  const call = async (
    input: unknown,
    options?: {
      context?: { [OPERATION_CONTEXT_SYMBOL]?: { type: string } };
    },
  ) => {
    const operation = options?.context?.[OPERATION_CONTEXT_SYMBOL];
    const type = operation?.type;
    const answer =
      type === undefined
        ? answers.call
        : type === "mutation"
          ? answers.mutate
          : answers.query;
    const value = await answer?.(route.join("."), input);
    if (value === undefined) {
      return new Promise<never>(() => undefined);
    }
    return type === "live" || type === "streamed" ? once(value) : value;
  };
  return new Proxy(call, {
    get: (target, name) =>
      typeof name === "string"
        ? connection([...route, name], answers)
        : (Reflect.get(target, name) as unknown),
  });
}

async function* once(value: unknown) {
  yield await Promise.resolve(value);
}

/** `utils` with the routes the test names laid over it. */
function over(utils: object, routes: object): object {
  return new Proxy(utils, {
    get(target, name) {
      const real: unknown = Reflect.get(target, name);
      if (!Reflect.has(routes, name)) {
        return real;
      }
      const named: unknown = Reflect.get(routes, name);
      return isRoutes(named) ? over(real as object, named) : named;
    },
  });
}

/** An object literal naming more routes, rather than a value at one. */
function isRoutes(value: unknown): value is object {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
