const key = Symbol.for("instrument.hostLoopsSeen");
const held: unknown = Reflect.get(globalThis, key);

/**
 * Each time main asked the host while answering it that `refuseHostLoop`
 * threw for, in a development run or a test, whose teardown fails on any
 * (`tests/setup.ts`). One list for the process, so a module a test loads
 * afresh (`vi.resetModules`) adds to the one the teardown reads.
 */
export const hostLoopsSeen = Array.isArray(held) ? (held as string[]) : [];
Reflect.set(globalThis, key, hostLoopsSeen);
