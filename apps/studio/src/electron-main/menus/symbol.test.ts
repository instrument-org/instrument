import { describe, expect, it, vi } from "vitest";

import { drawMenuSymbols, menuSymbol } from "./symbol";

const createMenuSymbol = vi.hoisted(() =>
  vi.fn<(name: string) => { name: string }>((name) => ({ name })),
);
vi.mock("electron", () => ({ nativeImage: { createMenuSymbol } }));

describe.skipIf(process.platform !== "darwin")("menuSymbol", () => {
  it("makes no image until the launch has the menus draw them", () => {
    expect(menuSymbol("gearshape")).toEqual({});
    expect(createMenuSymbol).not.toHaveBeenCalled();
    drawMenuSymbols();
    expect(menuSymbol("gearshape").icon).toBeDefined();
  });

  it("makes a name's image once, however many rows ask for it", () => {
    drawMenuSymbols();
    createMenuSymbol.mockClear();
    const first = menuSymbol("book");
    const again = menuSymbol("book");
    const other = menuSymbol("trash");

    expect(again.icon).toBe(first.icon);
    expect(other.icon).not.toBe(first.icon);
    expect(createMenuSymbol.mock.calls).toEqual([["book"], ["trash"]]);
    expect(again).not.toBe(first);
  });
});
