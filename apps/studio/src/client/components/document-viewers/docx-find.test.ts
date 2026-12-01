import {
  buildDocModelFromBytes,
  createMinimalDocxPackage,
  extractDocumentBlocks,
  packageToArrayBuffer,
} from "@extend-ai/react-docx";
import { describe, expect, it } from "vitest";

import { findDocxMatches } from "./docx-find";

// A paragraph split across differently formatted runs, a second paragraph, and
// a table, whose paragraph is nested two blocks below the one at the top.
const DOCUMENT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t xml:space="preserve">Hello brave </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>new</w:t></w:r><w:r><w:t xml:space="preserve"> world, hello again.</w:t></w:r></w:p>
<w:p><w:r><w:t>Second paragraph says hello-world.</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>cell HELLO</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>`;

const extract = async () => {
  const bytes = await packageToArrayBuffer(
    createMinimalDocxPackage(DOCUMENT_XML),
  );
  const { model } = await buildDocModelFromBytes(bytes);
  return (await extractDocumentBlocks(model, { includeWords: true })).blocks;
};

const describeMatches = (matches: ReturnType<typeof findDocxMatches>) =>
  matches.map(({ content, sourceRefs: [ref] }) => ({
    content,
    end: ref?.end,
    node: ref?.nodeId.split("/word/document.xml/")[1],
    start: ref?.start,
  }));

describe("findDocxMatches", () => {
  it("finds every occurrence regardless of case, each table text once", async () => {
    expect(describeMatches(findDocxMatches(await extract(), "hello")))
      .toMatchInlineSnapshot(`
        [
          {
            "content": "Hello",
            "end": 5,
            "node": "body/0",
            "start": 0,
          },
          {
            "content": "hello",
            "end": 28,
            "node": "body/0",
            "start": 23,
          },
          {
            "content": "hello",
            "end": 27,
            "node": "body/1",
            "start": 22,
          },
          {
            "content": "HELLO",
            "end": 10,
            "node": "body/2/row/0/cell/0/0",
            "start": 5,
          },
        ]
      `);
  });

  it("spans runs and words, and trims to part of a word", async () => {
    const blocks = await extract();
    expect(describeMatches(findDocxMatches(blocks, "brave new wor")))
      .toMatchInlineSnapshot(`
        [
          {
            "content": "brave new wor",
            "end": 19,
            "node": "body/0",
            "start": 6,
          },
        ]
      `);
  });

  it("finds nothing for an empty query", async () => {
    expect(findDocxMatches(await extract(), "")).toEqual([]);
  });
});
