import { describe, expect, it } from "vitest";

import { keepLicenseComments } from "./license-comments";

describe("keepLicenseComments", () => {
  it("marks each comment that names a license as one the build keeps", () => {
    const code = [
      "/**",
      " * Copyright (c) 2016 “Sam”, MIT License",
      " */",
      'const glob = "/** license */"; /** What it matches. */',
      "export { glob };",
    ].join("\n");
    expect(keepLicenseComments(code, "glob.js")).toMatchInlineSnapshot(`
      "/*!
       * Copyright (c) 2016 \\u201cSam\\u201d, MIT License
       */
      const glob = "/** license */"; /** What it matches. */
      export { glob };"
    `);
  });
});
