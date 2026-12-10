import { describe, expect, it } from "vitest";

import {
  dropSurface,
  putSurface,
  sameSurface,
  surfaceLocation,
} from "./tab-surface";

const walkedTo = (walked: string) => ({ hostPath: "/Users/casey", walked });

describe("putSurface", () => {
  it("adds a fact beside the tab's others and leaves other tabs alone", () => {
    const walked = walkedTo("~/a");
    const other = { walked: walkedTo("~/b") };
    const next = putSurface({ other }, "tab", "walked", walked);
    expect(next).toEqual({ other, tab: { walked } });
    expect(next.other).toBe(other);
  });

  it("returns the same surfaces when the fact is already that value", () => {
    const walked = walkedTo("~/a");
    const surfaces = { tab: { walked } };
    expect(putSurface(surfaces, "tab", "walked", walked)).toBe(surfaces);
  });
});

describe("dropSurface", () => {
  it("drops a tab left with nothing to say", () => {
    const walked = walkedTo("~/a");
    expect(dropSurface({ tab: { walked } }, "tab", "walked", walked)).toEqual(
      {},
    );
  });

  it("leaves a fact another screen has said since", () => {
    const surfaces = { tab: { walked: walkedTo("~/b") } };
    expect(dropSurface(surfaces, "tab", "walked", walkedTo("~/a"))).toBe(
      surfaces,
    );
  });

  it("leaves a tab nothing was said for", () => {
    const surfaces = {};
    expect(dropSurface(surfaces, "tab", "walked", walkedTo("~/a"))).toBe(
      surfaces,
    );
  });
});

describe("sameSurface", () => {
  it("tells a Finder by what it holds, however freshly built", () => {
    const finder = () => ({
      folder: "/Users/casey",
      selected: [{ kind: "file" as const, path: "/Users/casey/a.md" }],
    });
    expect(sameSurface("finder", finder(), finder())).toBe(true);
    expect(sameSurface("finder", finder(), { ...finder(), selected: [] })).toBe(
      false,
    );
  });

  it("tells nothing said from something said", () => {
    expect(sameSurface("walked", null, walkedTo("~/a"))).toBe(false);
    expect(sameSurface("walked", null, null)).toBe(true);
  });
});

describe("surfaceLocation", () => {
  const folderView = {
    folder: { display: "~/Documents", selected: [] },
    screen: "computer" as const,
  };
  const finder = (...paths: string[]) => ({
    folder: "/Users/casey/Documents",
    selected: paths.map((path) => ({ kind: "file" as const, path })),
  });

  it.each([
    [
      "one item",
      ["/Users/casey/Documents/a.pdf"],
      "/Users/casey/Documents/a.pdf",
    ],
    ["nothing", [], undefined],
    [
      "several",
      ["/Users/casey/Documents/a.pdf", "/Users/casey/Documents/b.pdf"],
      undefined,
    ],
  ])("names the selection when it is %s", (_name, paths, selected) => {
    const location = surfaceLocation(
      { kind: "folder", path: "~/Documents" },
      { finder: finder(...paths), view: folderView },
    );
    expect(location.kind === "folder" ? location.selected : null).toBe(
      selected,
    );
  });
});
