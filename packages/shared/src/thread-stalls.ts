import { constants, PerformanceObserver } from "node:perf_hooks";

/**
 * What a stall line says beside its length, for main's (`main-thread-stalls.ts`
 * in Studio) and the workspace host's (`host-stalls.ts`): which calls ran
 * during it, and the garbage collection and memory across it.
 */

/** How far back garbage collections are remembered for a stall to be read against. */
const COLLECTIONS_KEPT_MS = 60_000;

/**
 * Names what ran during a stall apart from what was only in flight across
 * it, since a call awaiting a reply holds no thread.
 */
export function describeStall(ran: Set<string>, inFlight: Iterable<string>) {
  const waiting = [...new Set(inFlight)].filter((path) => !ran.has(path));
  const during = ran.size > 0 ? `during ${[...ran].join(", ")}` : "outside RPC";
  return waiting.length > 0
    ? `${during} (in flight: ${waiting.join(", ")})`
    : during;
}

/** A garbage collection's time on this thread, on `performance.now()`'s clock. */
export type Collection = { end: number; major: boolean; start: number };

/** How long garbage collection ran in a stretch, and how much of that was major collections. */
export type Collected = { majorMs: number; ms: number };

/**
 * Remembers this thread's recent garbage collections, and gives back a way
 * to ask how much of a stretch they took. The observer runs only when a
 * collection has happened.
 */
export function watchGarbageCollection(): (
  from: number,
  to: number,
) => Collected {
  let recent: Collection[] = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const detail: unknown = "detail" in entry ? entry.detail : undefined;
      recent.push({
        end: entry.startTime + entry.duration,
        major:
          typeof detail === "object" &&
          detail !== null &&
          "kind" in detail &&
          detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR,
        start: entry.startTime,
      });
    }
    const oldest = performance.now() - COLLECTIONS_KEPT_MS;
    if (recent[0] && recent[0].end < oldest) {
      recent = recent.filter((collection) => collection.end >= oldest);
    }
  }).observe({ entryTypes: ["gc"] });
  return (from, to) => collectedBetween(recent, from, to);
}

/** How long the collections ran between `from` and `to`, and how much of that was major ones. */
export function collectedBetween(
  collections: readonly Collection[],
  from: number,
  to: number,
): Collected {
  let ms = 0;
  let majorMs = 0;
  for (const collection of collections) {
    const within =
      Math.min(collection.end, to) - Math.max(collection.start, from);
    if (within <= 0) {
      continue;
    }
    ms += within;
    if (collection.major) {
      majorMs += within;
    }
  }
  return { majorMs, ms };
}

/**
 * Garbage collection inside a stall, the process's resident memory after it
 * and how much that grew during it, as `key=value` words.
 */
export function describeMemory({
  collected,
  grew,
  rss,
}: {
  collected: Collected;
  grew: number;
  rss: number;
}) {
  const major =
    collected.majorMs >= 1 ? ` gcMajor=${Math.round(collected.majorMs)}ms` : "";
  return `gc=${Math.round(collected.ms)}ms${major} rss=${megabytes(rss)}MB grew=${megabytes(grew)}MB`;
}

function megabytes(bytes: number) {
  return Math.round(bytes / (1024 * 1024));
}
