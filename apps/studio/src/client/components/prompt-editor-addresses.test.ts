import { describe, expect, it } from "vitest";

import { withAddresses } from "./prompt-editor-addresses";
import { addressOfNode, promptDocFromText } from "./prompt-editor-model";

/** Each line's nodes, an address as `[its text]` and words as they are. */
const shown = (text: string, options?: { paths?: boolean }) => {
  const lines: string[] = [];
  withAddresses(promptDocFromText(text), "darwin", options).forEach(
    (paragraph) => {
      let line = "";
      paragraph.forEach((node) => {
        const address = addressOfNode(node);
        line += address === undefined ? (node.text ?? "#") : `[${address}]`;
      });
      lines.push(line);
    },
  );
  return lines;
};

const PAGE =
  "https://www.freshworks.com/freshdesk/pricing/compare-plans/?tab=annual";

describe("withAddresses", () => {
  it("makes a token of a long address and a quoted path, and leaves other words", () => {
    expect(
      shown(
        `say "hi there" "/Users/casey/My Docs" now\nsee ${PAGE} and https://a.com/b\n~/notes/todo.md`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "say "hi there" ["/Users/casey/My Docs"] now",
        "see [https://www.freshworks.com/freshdesk/pricing/compare-plans/?tab=annual] and https://a.com/b",
        "~/notes/todo.md",
      ]
    `);
  });

  it("leaves paths as words when asked to", () => {
    expect(shown('open "/Users/casey/My Docs" now', { paths: false }))
      .toMatchInlineSnapshot(`
      [
        "open "/Users/casey/My Docs" now",
      ]
    `);
  });

  it("finds an address past a chip", () => {
    expect(shown(`[$ffmpeg](skill:ffmpeg) on ${PAGE}`)).toMatchInlineSnapshot(`
      [
        "# on [https://www.freshworks.com/freshdesk/pricing/compare-plans/?tab=annual]",
      ]
    `);
  });
});
