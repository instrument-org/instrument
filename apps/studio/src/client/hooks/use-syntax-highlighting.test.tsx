import { type Input } from "@lezer/common";
import { highlightCode } from "@lezer/highlight";
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { highlightLoaded, syntaxLanguage } from "@/shared/syntax-highlight";

import { useSyntaxHighlighting } from "./use-syntax-highlighting";

vi.mock(import("@lezer/highlight"), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, highlightCode: vi.fn(original.highlightCode) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(highlightCode).mockClear();
});

async function loadedLanguage(name: string) {
  const description = syntaxLanguage(name);
  if (!description) {
    throw new Error(`no grammar for ${name}`);
  }
  await description.load();
  return description;
}

/**
 * The characters the grammar's tokenizer reads in each parse, found by handing
 * the parser the code in small chunks: a parse that reuses the previous tree
 * skips what is under the nodes it reuses.
 */
async function charactersTokenized(name: string) {
  const description = await loadedLanguage(name);
  const parser = description.support?.language.parser;
  if (!parser) {
    throw new Error(`no parser for ${name}`);
  }
  const perParse: number[] = [];
  const parse = parser.parse.bind(parser);
  vi.spyOn(parser, "parse").mockImplementation((input, fragments, ranges) => {
    const text =
      typeof input === "string" ? input : input.read(0, input.length);
    const read = new Set<number>();
    const chunked: Input = {
      chunk: (from) => {
        const to = Math.min(from + 8, text.length);
        for (let at = from; at < to; at++) {
          read.add(at);
        }
        return text.slice(from, to);
      },
      length: text.length,
      lineChunks: false,
      read: (from, to) => text.slice(from, to),
    };
    const tree = parse(chunked, fragments, ranges);
    perParse.push(read.size);
    return tree;
  });
  return perParse;
}

/** The characters marked into lines in each call to the highlighter. */
const charactersMarked = () =>
  vi
    .mocked(highlightCode)
    .mock.calls.map(([code, , , , , from = 0, to = code.length]) => to - from);

const unit = (index: number) =>
  `export function count${index}(input: string[]): number {\n  // the ones that match\n  const found = input.filter((each) => each.startsWith("a${index}"));\n  return found.length * ${index};\n}\n\n`;

describe("useSyntaxHighlighting", () => {
  it("highlights a streaming block in proportion to what arrived, not the whole block per update", async () => {
    let code = "";
    for (let index = 0; code.length < 32 * 1024; index++) {
      code += unit(index);
    }
    const tokenized = await charactersTokenized("ts");

    const lengths: number[] = [];
    for (let length = 400; length < code.length; length += 400) {
      lengths.push(length);
    }
    lengths.push(code.length);
    const { rerender, result } = renderHook(
      (props: { code: string; isArriving: boolean }) =>
        useSyntaxHighlighting({ ...props, language: "ts" }),
      { initialProps: { code: "", isArriving: true } },
    );
    for (const length of lengths) {
      rerender({ code: code.slice(0, length), isArriving: true });
    }

    // Each update after the first reads a window at the end of the code: the
    // 400 characters that arrived, and the last few functions, which Lezer
    // parses again rather than reuse while one might still be growing. The
    // whole block is 32 KB, which highlighting all of it reads every time.
    expect(tokenized).toHaveLength(lengths.length);
    expect(Math.max(...tokenized.slice(1))).toBeLessThan(8 * 1024);
    expect(Math.max(...charactersMarked().slice(1))).toBeLessThan(1024);

    rerender({ code, isArriving: false });
    expect(result.current.highlightedHtml).toEqual(
      highlightLoaded(code, await loadedLanguage("ts")),
    );
  });

  it("colors every line from the whole code once it stops arriving", async () => {
    const markdown = await loadedLanguage("markdown");
    const { rerender, result } = renderHook(
      (props: { code: string; isArriving: boolean }) =>
        useSyntaxHighlighting({ ...props, language: "markdown" }),
      { initialProps: { code: "Title\n", isArriving: true } },
    );
    // The underline makes the line above it a heading.
    rerender({ code: "Title\n=====\n", isArriving: true });
    expect(result.current.highlightedHtml?.[0]).not.toContain("syntax-heading");

    rerender({ code: "Title\n=====\n", isArriving: false });
    expect(result.current.highlightedHtml).toEqual(
      highlightLoaded("Title\n=====\n", markdown),
    );
    expect(result.current.highlightedHtml?.[0]).toContain("syntax-heading");
  });
});
