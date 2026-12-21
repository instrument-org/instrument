import {
  Editor,
  editorViewCtx,
  parserCtx,
  serializerCtx,
} from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import {
  Fragment,
  type Node as PMNode,
  Slice,
} from "@milkdown/kit/prose/model";
import { type EditorView } from "@milkdown/kit/prose/view";
import { $remark } from "@milkdown/kit/utils";
import remarkMath from "remark-math";
import { beforeAll, expect, it } from "vitest";

import { configureMarkdown } from "./crepe-setup";
import { createDocSync } from "./doc-sync";
import { highlightMark, highlightSyntax } from "./highlight";
import { wikilinkMark, wikilinkSyntax } from "./wikilinks";

let parse: (markdown: string) => PMNode;
let serialize: (doc: PMNode) => string;
let view: EditorView;

// The editor's parser and serializer, read and written the way every
// Markdown editor in Studio sets them up.
beforeAll(async () => {
  const editor = Editor.make();
  configureMarkdown(editor);
  editor
    .use(commonmark)
    .use(gfm)
    .use(highlightSyntax)
    .use(highlightMark)
    .use(wikilinkSyntax)
    .use(wikilinkMark)
    // Crepe's math feature, whose options the editors set.
    .use($remark("remarkMath", () => remarkMath));
  await editor.create();
  editor.action((ctx) => {
    parse = ctx.get(parserCtx);
    serialize = ctx.get(serializerCtx);
    view = ctx.get(editorViewCtx);
  });
});

/** The text a save writes once a word is typed at the end of the file's first block. */
function typedAtEnd(disk: string) {
  const sync = createDocSync({ parse, serialize, view: () => view });
  const doc = parse(disk);
  const first = doc.firstChild;
  if (!first?.isTextblock) {
    throw new Error("the file opens on no paragraph");
  }
  const end = first.nodeSize - 1;
  const edited = doc.replace(end, end, parse("x").slice(1, 2));
  return sync.splicedBody(edited, sync.loadDisk(disk, "1"));
}

it("keeps a single tilde as text when its line is edited", () => {
  expect(typedAtEnd("H~2~O in ~5 min\n")).toBe("H~2~O in ~5 minx\n");
});

/** The marks over each piece of text in the file's first block. */
function marksOf(markdown: string) {
  const out: [string, string[]][] = [];
  parse(markdown).firstChild?.forEach((node) => {
    out.push([
      node.text ?? "",
      node.marks.map((mark) => mark.type.name).toSorted(),
    ]);
  });
  return out;
}

it.each([
  [
    "==a **b**==",
    [
      ["a ", ["highlight"]],
      ["b", ["highlight", "strong"]],
    ],
  ],
  ["a == b == c", [["a == b == c", []]]],
  ["===a===", [["===a===", []]]],
  [
    "x==y==z",
    [
      ["x", []],
      ["y", ["highlight"]],
      ["z", []],
    ],
  ],
  ["\\==a==", [["==a==", []]]],
])("reads %s as highlighted only between two `==`", (markdown, marks) => {
  expect(marksOf(markdown)).toEqual(marks);
});

it("writes a highlight back as it was when its line is edited", () => {
  expect(typedAtEnd("Some ==key **words**== here\n")).toBe(
    "Some ==key **words**== herex\n",
  );
});

/** Each piece of the first block's text and the link over it, if any. */
function linksOf(markdown: string) {
  const out: [string, null | { href: unknown; wikilink: unknown }][] = [];
  parse(markdown).firstChild?.forEach((node) => {
    const link = node.marks.find((mark) => mark.type.name === "link");
    out.push([
      node.text ?? "",
      link ? { href: link.attrs.href, wikilink: link.attrs.wikilink } : null,
    ]);
  });
  return out;
}

it.each([
  ["[[2026-12-10]]", "2026-12-10", "2026-12-10.md"],
  ["[[📣 Posts|Launch notes]]", "Launch notes", "%F0%9F%93%A3%20Posts.md"],
  ["[[Plans/Q3#Goals]]", "Plans/Q3 > Goals", "Plans/Q3.md#Goals"],
  ["[[#Goals]]", "Goals", "#Goals"],
  ["[[report.pdf]]", "report.pdf", "report.pdf"],
  ["![[Other note]]", "Other note", "Other%20note.md"],
  ["[[a\\|b]]", "b", "a.md"],
])("reads %s as a link to its note", (markdown, words, href) => {
  expect(linksOf(markdown)).toEqual([[words, { href, wikilink: markdown }]]);
});

it.each([["`[[a]]`"], ["\\[[a]]"], ["[[]]"], ["[[a\nb]]"], ["![[pic.png]]"]])(
  "leaves %j alone",
  (markdown) => {
    expect(linksOf(markdown).every(([, link]) => link === null)).toBe(true);
  },
);

it.each([
  [
    "See [[2026-12-10]] and [[Posts|Launch notes]] today",
    "See [[2026-12-10]] and [[Posts|Launch notes]] todayx",
  ],
  ["![[Other note]] here", "![[Other note]] herex"],
])("writes %s back as it was when its line is edited", (disk, written) => {
  expect(typedAtEnd(`${disk}\n`)).toBe(`${written}\n`);
});

it("writes changed words back as the wikilink's alias", () => {
  const doc = parse("[[Posts|Launch notes]]\n");
  const link = doc.firstChild?.firstChild;
  if (!link?.isText) {
    throw new Error("no link");
  }
  const renamed = doc.replace(1, 1 + link.nodeSize, parse("x").slice(0, 0));
  const words = doc.type.schema.text("Launch posts", link.marks);
  expect(
    serialize(renamed.replace(1, 1, new Slice(Fragment.from(words), 0, 0))),
  ).toBe("[[Posts|Launch posts]]\n");
});
