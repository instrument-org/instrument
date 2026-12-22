/**
 * Throws where `value` holds what a message between processes cannot carry
 * as it is: a function, a class instance other than the few the RPC
 * serializer and the structured clone keep (`Date`, `Map`, `Set`, `URL`,
 * `RegExp`, an error, binary data), or a symbol. In process such a value
 * passes through a call untouched, so this is what tells a procedure that
 * will break across a port before it is ever sent across one. `where` names
 * the call in the error.
 */
export function assertCrossesPort(value: unknown, where: string): void {
  const problem = whatCannotCross(value, new Set(), "");
  if (problem !== undefined) {
    throw new TypeError(`${where} can't cross to another process: ${problem}`);
  }
}

const KEPT_CLASSES = [Date, Map, Set, URL, RegExp, Error] as const;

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
  if (
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    value instanceof Blob
  ) {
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
  const prototype: unknown = Object.getPrototypeOf(value);
  if (
    !Array.isArray(value) &&
    prototype !== Object.prototype &&
    prototype !== null
  ) {
    return `${place} is a ${value.constructor.name}`;
  }
  for (const [key, field] of Object.entries(value)) {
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
