import { describe, expect, it, vi } from "vitest";

import { menuSymbol } from "./symbol";

const createMenuSymbol = vi.hoisted(() =>
  vi.fn<(name: string) => { name: string }>((name) => ({ name })),
);
vi.mock("electron", () => ({ nativeImage: { createMenuSymbol } }));

describe.skipIf(process.platform !== "darwin")("menuSymbol", () => {
  it("makes a name's image once, however many rows ask for it", () => {
    const first = menuSymbol("gearshape");
    const again = menuSymbol("gearshape");
    const other = menuSymbol("trash");

    expect(again.icon).toBe(first.icon);
    expect(other.icon).not.toBe(first.icon);
    expect(createMenuSymbol.mock.calls).toEqual([["gearshape"], ["trash"]]);
    expect(again).not.toBe(first);
  });
});
