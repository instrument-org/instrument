/**
 * A stand-in for one row of what main and the host serve each other that no
 * work has served yet: calling it throws, naming the row, so a piece left
 * out fails loudly where it is reached.
 */
export function notServedYet(row: string): (...args: unknown[]) => never {
  return () => {
    throw new Error(`not served yet: ${row}`);
  };
}

/**
 * The same for a group of functions (`browser`, `apps.oauth`): each member
 * asked for is a stand-in naming its own row, as is each group under it.
 */
export function notServedYetGroup<T extends object>(row: string): T {
  // A Proxy answers whatever member is asked for, which no type describes.
  return new Proxy(notServedYet(row), {
    get: (_target, name) =>
      // Neither a promise nor a primitive: awaiting the group or printing it
      // reads `then` or a symbol, which must not look like a member.
      typeof name === "string" && name !== "then"
        ? notServedYetGroup<object>(`${row}.${name}`)
        : undefined,
  }) as unknown as T;
}
