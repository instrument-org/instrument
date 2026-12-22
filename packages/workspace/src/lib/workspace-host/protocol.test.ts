// land: every landing. It reads protocol.ts as text, which `vitest related`
// cannot trace to the change that breaks it.
// turn end: packages/workspace/src/lib/workspace-host/protocol.ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("the protocol file", () => {
  // Main, the host, a window and a later command line all read it, so it
  // loads no module of the workspace's own.
  it("imports only zod and types", () => {
    const text = fs.readFileSync(
      path.join(import.meta.dirname, "protocol.ts"),
      "utf8",
    );
    const imports = [...text.matchAll(/^import\s[^;]*;/gm)].map(
      ([statement]) => statement,
    );

    expect(imports.length).toBeGreaterThan(0);
    expect(
      imports.filter(
        (statement) =>
          !statement.startsWith("import type ") &&
          !statement.endsWith(' from "zod";'),
      ),
    ).toEqual([]);
  });
});
