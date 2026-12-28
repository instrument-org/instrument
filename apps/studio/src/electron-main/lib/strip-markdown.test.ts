import {
  stripInlineMarkdown,
  stripMarkdown,
} from "@instrument-org/shared/strip-markdown";
import { describe, expect, it } from "vitest";

const cases: Record<string, string> = {
  blockquote: "> quoted line\n> another",
  emphasis: "**bold** and *italic* and _underline_",
  "fenced code block": "```ts\nconst x = 1\n```",
  headings: "# Heading\n## Subheading",
  "horizontal rule": "---\ntext below",
  image: "![alt text](https://example.com/img.png) caption",
  "inline code": "Run `npm install` then `build`",
  link: "See [the docs](https://example.com/path) here",
  "link cut short": "Smaller than [Oslo](https://example.com/os...",
  "link to a file with parentheses":
    "Saved [Invoice (1).pdf](</files/Invoice (1).pdf>) for you",
  "link to a page with parentheses":
    "See [Mercury](https://example.com/Mercury_(planet)) now",
  "list markers": "- one\n- two\n* three\n1. four\n2) five",
  "loose asterisks preserved": "a * b * c and 2 * 3 = 6",
  mixed: "## Done\n\nUpdated **three** files and ran `pnpm test`.",
  "nested emphasis": "***everything*** together",
  "snake_case preserved": "keep some_snake_case_name intact",
  "marks inside inline code": "Renamed `*.ts` and `*.tsx`, read `__init__.py`",
  "side by side brackets": "Reads rows[0][1] here",
  strikethrough: "~~struck~~ through",
  table: "| City | Cost |\n| --- | --- |\n| Rome | **$5** |",
  "task list": "- [x] Book flights\n    - [ ] Pack",
};

describe("stripMarkdown", () => {
  it.each([
    [
      "code in a fence",
      "Use:\n```yaml\n- name: web\n  run: 2*3*4\n```\nDone",
      "Use:\n- name: web\n  run: 2*3*4\nDone",
    ],
    [
      "a Windows path",
      String.raw`Saved **it** to C:\_work\_a and \\server\_share`,
      String.raw`Saved it to C:\_work\_a and \\server\_share`,
    ],
    ["an escaped mark", String.raw`Keep snake\_case`, "Keep snake_case"],
  ])("keeps %s as written", (_case, markdown, plain) => {
    expect(stripMarkdown(markdown)).toBe(plain);
  });

  // Each mark once looked to the end of the text for its close: 18 s here.
  it("strips a long text of marks nothing closes without a stall", () => {
    const markdown = "a **b c d e f g h\n".repeat(11_000);
    const started = performance.now();
    stripMarkdown(markdown);
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("strips markdown to plain text", () => {
    const output = Object.fromEntries(
      Object.entries(cases).map(([name, input]) => [
        name,
        stripMarkdown(input),
      ]),
    );
    expect(output).toMatchInlineSnapshot(`
      {
        "blockquote": "quoted line
      another",
        "emphasis": "bold and italic and underline",
        "fenced code block": "const x = 1",
        "headings": "Heading
      Subheading",
        "horizontal rule": "
      text below",
        "image": " caption",
        "inline code": "Run npm install then build",
        "link": "See the docs here",
        "link cut short": "Smaller than Oslo",
        "link to a file with parentheses": "Saved Invoice (1).pdf for you",
        "link to a page with parentheses": "See Mercury now",
        "list markers": "one
      two
      three
      four
      five",
        "loose asterisks preserved": "a * b * c and 2 * 3 = 6",
        "marks inside inline code": "Renamed *.ts and *.tsx, read __init__.py",
        "mixed": "Done

      Updated three files and ran pnpm test.",
        "nested emphasis": "everything together",
        "side by side brackets": "Reads rows[0][1] here",
        "snake_case preserved": "keep some_snake_case_name intact",
        "strikethrough": "struck through",
        "table": "City · Cost
      Rome · $5",
        "task list": "Book flights
      Pack",
      }
    `);
  });
});

describe("stripInlineMarkdown", () => {
  it.each([
    ["monthly_active_users", "monthly_active_users"],
    ["![Oak table](oak.png)", "Oak table"],
    ["- 5", "- 5"],
  ])("reads the cell %s", (cell, words) => {
    expect(stripInlineMarkdown(cell)).toBe(words);
  });
});
