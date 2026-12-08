/**
 * The timers the records copy keeps its own time with, taken when this
 * module loads, before a test can swap the globals for a fake clock: a
 * test's fake timers would otherwise count, hold or fast-forward the copy's
 * waits and limits, which run on real disk work.
 */
export const realSetTimeout = globalThis.setTimeout;
export const realClearTimeout = globalThis.clearTimeout;
