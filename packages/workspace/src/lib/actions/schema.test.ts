import { describe, expect, it } from "vitest";

import { LoggedActionSchema } from "./schema";

const reads = (line: {
  did: string;
  id?: string;
  name: string;
  thing: string;
}) =>
  LoggedActionSchema.safeParse({
    ...line,
    at: "2026-11-05T20:02:11.120Z",
    kind: "change",
  }).success;

describe("a change line", () => {
  // The log keeps its lines for good, so one an earlier build wrote without
  // what is optional has to go on reading.
  it("reads a line with or without what its shape leaves optional", () => {
    expect(
      [
        { did: "renamed", id: "c1", name: "Roof quotes", thing: "chat" },
        { did: "moved", id: "c1", name: "Roof quotes", thing: "chat" },
        { did: "undone", name: "Roof quotes", thing: "chat" },
        { did: "renamed", name: "a project", thing: "project" },
        {
          did: "removed",
          name: "/Users/mac-user/Desktop/untitled folder",
          thing: "folder",
        },
        { did: "cleared", name: "Browsing history", thing: "browsing data" },
      ].map(reads),
    ).toEqual([true, true, true, true, true, true]);
  });

  it("refuses what is never done to a thing, and a line without what its shape needs", () => {
    expect(
      [
        { did: "loaded", name: "Prefers metric units", thing: "memory" },
        { did: "archived", name: "Roof quotes", thing: "chat" },
        { did: "model changed", id: "c1", name: "Roof quotes", thing: "chat" },
        { did: "moved", name: "Home", thing: "workspace" },
        { did: "added", name: "/Users/mac-user/Site", thing: "folder" },
      ].map(reads),
    ).toEqual([false, false, false, false, false]);
  });
});
