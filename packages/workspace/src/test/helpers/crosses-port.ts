import { StandardRPCJsonSerializer } from "@orpc/client/standard";

/**
 * Throws where `value` holds what oRPC's RPC serializer does not carry to
 * another process: a function, a symbol, or a class instance other than the
 * few it keeps (`Date`, `Map`, `Set`, `URL`, `RegExp`, a `Blob`) and the
 * binary data the port's structured message copies. An error is a class
 * instance like any other: the serializer has no type for one, so a
 * structured clone of it arrives without its own properties (a `code`) or
 * a class of the app's own, and a JSON one as an empty object. In process
 * such a value passes through a call untouched, so this is what tells a
 * procedure that will break across a port before it is ever sent across
 * one. `where` names the call in the error.
 */
export function assertCrossesPort(value: unknown, where: string): void {
  const problem = whatCannotCross(value, new Set(), "");
  if (problem !== undefined) {
    throw new TypeError(`${where} can't cross to another process: ${problem}`);
  }
}

const serializer = new StandardRPCJsonSerializer();

/**
 * `value` as the process at the other end of a port gets it: checked by
 * `assertCrossesPort`, then put through oRPC's RPC serializer and a
 * structured clone, as the port's message is, so it shares nothing with
 * `value`.
 */
export function crossPort<T>(value: T, where: string): T {
  assertCrossesPort(value, where);
  const [json, meta] = serializer.serialize(value);
  const copy = structuredClone({ json, meta });
  // The serializer's answer is untyped; it is `value` rebuilt.
  return serializer.deserialize(copy.json, copy.meta) as T;
}

const KEPT_CLASSES = [Date, Map, Set, URL, RegExp, Blob] as const;

/** A plain object as the serializer tells one (`isObject` in `@orpc/shared`). */
function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    prototype === Object.prototype ||
    prototype === null ||
    (typeof prototype === "object" && !Reflect.get(prototype, "constructor"))
  );
}

function whatCannotCross(
  value: unknown,
  seen: Set<object>,
  at: string,
): string | undefined {
  const place = at === "" ? "the value" : at;
  if (typeof value === "function") {
    return `${place} is a function`;
  }
  if (typeof value === "symbol") {
    return `${place} is a symbol`;
  }
  if (typeof value !== "object" || value === null || seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return undefined;
  }
  if (KEPT_CLASSES.some((kept) => value instanceof kept)) {
    if (value instanceof Map || value instanceof Set) {
      let index = 0;
      for (const entry of value) {
        const problem = whatCannotCross(entry, seen, `${at}[${index}]`);
        if (problem !== undefined) {
          return problem;
        }
        index += 1;
      }
    }
    return undefined;
  }
  if (!Array.isArray(value) && !isPlainObject(value)) {
    return `${place} is an instance of ${value.constructor.name}`;
  }
  for (const [key, field] of Object.entries(value)) {
    // The serializer leaves out an object's own `toJSON`.
    if (key === "toJSON" && typeof field === "function") {
      continue;
    }
    const problem = whatCannotCross(
      field,
      seen,
      at === "" ? key : `${at}.${key}`,
    );
    if (problem !== undefined) {
      return problem;
    }
  }
  return undefined;
}
