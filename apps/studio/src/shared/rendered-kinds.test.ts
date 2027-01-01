import { describe, expect, it } from "vitest";

import { renderedKindOf } from "./rendered-kinds";

describe("renderedKindOf", () => {
  // The system answers for code it has no type for with a blank page.
  it.each([
    ["/kites/main.tf", "code"],
    ["/kites/Dockerfile.dev", "code"],
    ["/kites/.gitignore", "code"],
    ["/kites/flights.jsonl", "code"],
    ["/kites/page.html", "page"],
    ["/kites/notes.txt", "text"],
    ["/kites/photo.png", undefined],
    ["/kites/mystery.zzqq", undefined],
    ["/kites/.env", undefined],
    ["/kites/.env.local", undefined],
    ["/kites/.npmrc", undefined],
  ])("%s is drawn as %s", (file, kind) => {
    expect(renderedKindOf(file)).toBe(kind);
  });
});
