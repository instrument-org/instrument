import { describe, expect, it, vi } from "vitest";

import { createSnapshot } from "./snapshot";

describe("createSnapshot", () => {
  it("refuses a read or a part before the value is sent whole", () => {
    const snapshot = createSnapshot<{ a: number }>("The state");
    expect(() => snapshot.current()).toThrow(
      "The state was read before it was sent",
    );
    expect(() => {
      snapshot.update({ a: 1 });
    }).toThrow("The state was read before it was sent");
  });

  it("replaces only the fields a part names, and tells each listener until it leaves", () => {
    const snapshot = createSnapshot<{ a: number; b: string }>("The state");
    const listener = vi.fn();
    const unsubscribe = snapshot.subscribe(listener);
    snapshot.set({ a: 1, b: "one" });
    snapshot.update({ a: 2 });
    expect(snapshot.current()).toEqual({ a: 2, b: "one" });
    unsubscribe();
    snapshot.update({ b: "two" });
    expect(listener.mock.calls).toEqual([
      [{ a: 1, b: "one" }],
      [{ a: 2, b: "one" }],
    ]);
  });
});
