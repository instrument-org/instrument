export function mergeGenerators<T extends readonly unknown[]>(generators: {
  [K in keyof T]: AsyncGenerator<T[K]>;
}): AsyncGenerator<T[number]>;
export function mergeGenerators<T>(
  generators: AsyncGenerator<T>[],
): AsyncGenerator<T>;
export async function* mergeGenerators<T>(
  generators: AsyncGenerator<T>[] | { [K in keyof T]: AsyncGenerator<T[K]> },
) {
  type GeneratorType = T extends readonly unknown[] ? T[number] : T;
  type IteratorPromise = Promise<{
    index: number;
    result: IteratorResult<GeneratorType>;
  }>;

  const sources = generators as AsyncGenerator<GeneratorType>[];
  const promises: (IteratorPromise | null)[] = sources.map((gen, index) =>
    gen.next().then((result) => ({ index, result })),
  );

  try {
    while (promises.some(Boolean)) {
      const promise = await Promise.race(
        promises.filter((p): p is IteratorPromise => p !== null),
      );

      const { index, result } = promise;

      if (!result.done) {
        yield result.value;
      }

      promises[index] = result.done
        ? null
        : (sources[index]?.next().then((r) => ({ index, result: r })) ?? null);
    }
  } finally {
    // Every source still going is let go, its subscription with it. Not
    // awaited: one may be waiting on an event that never comes, and what it
    // was waiting for is dropped, a failure included.
    for (const [index, promise] of promises.entries()) {
      if (promise !== null) {
        promise.catch(() => undefined);
        void sources[index]?.return(undefined).catch(() => undefined);
      }
    }
  }
}
