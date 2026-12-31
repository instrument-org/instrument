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

describe("findDocxMatches with changes and comments", () => {
  // "The fee is [$5,000 deleted][$9,000 inserted] monthly." with a comment.
  const nodeId = "docx:x/word/document.xml/body/0";
  const ref = {
    documentId: "x",
    nodeId,
    offsetEncoding: "utf-16",
    partName: "word/document.xml",
    story: "body",
  } as const;
  const text = (id: string, content: string, story = "body") => ({
    children: [],
    content,
    details: {},
    id,
    object: "block" as const,
    sourceRefs: [{ ...ref, nodeId: id, story }],
    type: "text" as const,
    words: [
      { blockId: id, content, id, object: "word" as const, sourceRefs: [] },
    ],
  });
  const blocks = [
    text(nodeId, "The fee is $9,000 monthly."),
    text("docx:x/word/comments.xml/comment/0/0", "A fee?", "comment"),
  ];
  const at = {
    documentLoadNonce: 1,
    location: { kind: "paragraph", nodeIndex: 0 },
    nodeIndex: 0,
    sourceFingerprint: "",
  } as const;
  const markup = {
    comments: [
      { ...at, blockId: nodeId, commentId: 0, id: "c", text: "A fee?" },
    ],
    trackedChanges: [
      {
        ...at,
        id: "d",
        kind: "deletion" as const,
        revision: {
          id: "d",
          kind: "deletion" as const,
          scope: "text" as const,
          sourceRefs: [{ ...ref, end: 11, start: 11 }],
          text: "$5,000",
        },
      },
    ],
  };
  const found = (query: string, shown = true) =>
    findDocxMatches(blocks, query, shown ? markup : undefined).map(
      ({ comment, content, sourceRefs: [source] }) =>
        comment
          ? `comment ${comment.start}-${comment.end}`
          : `${source?.start}-${source?.end} ${content}`,
    );

  it.each([
    ["$5,000", ["11-17 $5,000"]],
    ["$9,000", ["17-23 $9,000"]],
    ["monthly", ["24-31 monthly"]],
    // Reads on across the deletion once the change is accepted.
    ["is $9,000", ["8-23 is $5,000$9,000"]],
    ["fee", ["4-7 fee", "comment 2-5"]],
  ])("finds %s where the page shows it", (query, expected) => {
    expect(found(query)).toEqual(expected);
  });

  it("leaves out what is hidden", () => {
    expect(found("$5,000", false)).toEqual([]);
    expect(found("fee", false)).toEqual(["4-7 fee"]);
  });
});
