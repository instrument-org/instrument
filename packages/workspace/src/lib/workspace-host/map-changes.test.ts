import { describe, expect, it } from "vitest";

import { applyMapChanges, mapChanges } from "./map-changes";

describe("a map streamed as it changes", () => {
  it("sends each changed key's new value and a key gone as null, until stopped", async () => {
    const map = new Map([
      ["a", 1],
      ["b", 2],
    ]);
    const listeners = new Set<() => void>();
    const changed = () => {
      for (const listener of listeners) {
        listener();
      }
    };
    const controller = new AbortController();
    const stream = mapChanges({
      onChange: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      read: () => new Map(map),
      signal: controller.signal,
    });
    const copy = new Map<string, number>();
    const next = async () => {
      const changes = (await stream.next()).value;
      if (changes) {
        applyMapChanges(copy, changes);
      }
      return changes;
    };

    expect(await next()).toEqual({
      entries: [
        ["a", 1],
        ["b", 2],
      ],
      whole: true,
    });
    const answer = next();
    changed();
    map.delete("a");
    map.set("b", 3);
    changed();

    expect(await answer).toEqual({
      entries: [
        ["b", 3],
        ["a", null],
      ],
      whole: false,
    });
    expect(copy).toEqual(map);
    controller.abort();
    changed();
    expect((await stream.next()).done).toBe(true);
  });
});
