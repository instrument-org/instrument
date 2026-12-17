import { describe, expect, it } from "vitest";

import { convertHTMLToMarkdown } from "./html-markdown";

describe("convertHTMLToMarkdown", () => {
  // A converter that builds a tree and then moves the children of every
  // element left open one at a time takes minutes here and runs past the
  // test's timeout; one that reads the page once takes milliseconds.
  it("converts a large page full of tags left open", () => {
    const page =
      "<h1>Records</h1><div><table><tr><td>" +
      "<p>Baptism <b>1820".repeat(100_000);
    expect(convertHTMLToMarkdown(page)).toMatch(/^# Records\n/);
  });
});
