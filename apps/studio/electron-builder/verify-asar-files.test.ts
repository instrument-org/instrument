import { describe, expect, it } from "vitest";

import { findStrayAsarFiles } from "./verify-asar-files";

describe("findStrayAsarFiles", () => {
  it("finds sources and source maps, in either platform's separators", () => {
    expect(
      findStrayAsarFiles([
        "/package.json",
        "/out/main/index.js",
        "/out/main/index.js.map",
        "/src/client/app.tsx",
        "\\node_modules\\zod\\index.js",
        "\\scripts\\drive-routes.ts",
      ]),
    ).toEqual([
      "out/main/index.js.map",
      "src/client/app.tsx",
      "scripts/drive-routes.ts",
    ]);
  });
});
