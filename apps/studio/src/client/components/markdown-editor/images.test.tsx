import { Editor, parserCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { type Node as PMNode } from "@milkdown/kit/prose/model";
import { Transform } from "@milkdown/kit/prose/transform";
import { beforeAll, describe, expect, it } from "vitest";

import { imageOfTag, imageTags, imageWidth, obsidianEmbeds } from "./images";

let parse: (markdown: string) => PMNode;
let serialize: (doc: PMNode) => string;

beforeAll(async () => {
  const editor = Editor.make()
    .use(commonmark)
    .use(gfm)
    .use(imageTags)
    .use(obsidianEmbeds)
    .use(imageWidth);
  await editor.create();
  editor.action((ctx) => {
    parse = ctx.get(parserCtx);
    serialize = ctx.get(serializerCtx);
  });
});

/** The first image in `doc`, by its attributes, or the first inline HTML's value. */
function firstInline(doc: PMNode) {
  let found: unknown;
  doc.descendants((node) => {
    if (
      found === undefined &&
      (node.type.name === "image" || node.type.name === "html")
    ) {
      found = { [node.type.name]: node.attrs };
    }
  });
  return found;
}

describe("imageOfTag", () => {
  it.each([
    ['<img src="a.png">', { alt: "", src: "a.png", title: "", width: null }],
    [
      "<img src='a b.png' alt=\"A &amp; B\" width=300 />",
      { alt: "A & B", src: "a b.png", title: "", width: 300 },
    ],
    [
      '<img src="a.png" width="120px">',
      { alt: "", src: "a.png", title: "", width: 120 },
    ],
    ['<img src="a.png" style="float: left">', undefined],
    ['<img src="a.png" width="50%">', undefined],
    ['<img alt="no source">', undefined],
    ['<img src="a.png"><img src="b.png">', undefined],
  ])("%s", (html, expected) => {
    expect(imageOfTag(html)).toEqual(expected);
  });
});

describe("a picture's width", () => {
  it.each([
    '<img src="a%20b.png" width="300">\n',
    'Hi <img src="a.png" alt="x" width="30"> there\n',
    "![plain](a.png)\n",
  ])("reads %j as a picture and writes it back the same", (markdown) => {
    const doc = parse(markdown);
    expect(firstInline(doc)).toHaveProperty("image");
    expect(serialize(doc)).toBe(markdown);
  });

  it("leaves an <img> tag that says more than a picture can as HTML", () => {
    const doc = parse('<img src="a.png" style="float: left">\n');
    expect(firstInline(doc)).toHaveProperty("html");
  });

  it("writes a picture given a width as an <img> tag, and one without as Markdown", () => {
    const doc = parse("![A cat](cat.png)\n");
    let pos = -1;
    doc.descendants((node, at) => {
      if (node.type.name === "image") {
        pos = at;
      }
    });
    const image = doc.nodeAt(pos);
    if (!image) {
      throw new Error("no image");
    }
    const sized = doc.type.schema.node("doc", null, [
      doc.type.schema.node("paragraph", null, [
        image.type.create({ ...image.attrs, width: 240 }),
      ]),
    ]);
    expect(serialize(sized)).toBe(
      '<img src="cat.png" alt="A cat" width="240">\n',
    );
    expect(serialize(parse(serialize(sized)))).toBe(serialize(sized));
  });
});

/** `doc` with every image drawn at `width`, as the resize handle sets it. */
function resized(doc: PMNode, width: null | number): PMNode {
  const tr = new Transform(doc);
  doc.descendants((node, at) => {
    if (node.type.name === "image") {
      tr.setNodeMarkup(at, undefined, { ...node.attrs, width });
    }
  });
  return tr.doc;
}

describe("an Obsidian image embed", () => {
  it.each([
    "![[Pasted image 20261208144500.png]]\n",
    "See ![[sub/pic.png|300]] here\n",
    "![[pic.png|300x200]]\n",
    "![[pic.png|A cat|300]]\n",
    "![[pic.png#ignored]]\n",
    // The serializer pads a table's columns, which a save keeps out of what
    // it writes for any row the person did not change.
    "| a                 |\n| ----------------- |\n| ![[pic.png\\|300]] |\n",
  ])("reads %j as a picture and writes it back the same", (markdown) => {
    const doc = parse(markdown);
    expect(firstInline(doc)).toHaveProperty("image");
    expect(serialize(doc)).toBe(markdown);
  });

  it("reads the picture's path, alt text and width", () => {
    expect(firstInline(parse("![[sub/Pasted image.png|A cat|300]]\n"))).toEqual(
      {
        image: {
          alt: "A cat",
          embed: "![[sub/Pasted image.png|A cat|300]]",
          src: "sub/Pasted%20image.png",
          title: "",
          width: 300,
        },
      },
    );
  });

  it("leaves a note's embed as text", () => {
    expect(firstInline(parse("![[Some Note.md]]\n"))).toBeUndefined();
  });

  it.each([
    ["![[pic.png]]\n", 240, "![[pic.png|240]]\n"],
    ["![[pic.png|300x200]]\n", 240, "![[pic.png|240]]\n"],
    ["![[pic.png#x|A cat|300]]\n", 240, "![[pic.png#x|A cat|240]]\n"],
    ["![[pic.png|A cat|300]]\n", null, "![[pic.png|A cat]]\n"],
    [
      "| a |\n| - |\n| ![[pic.png\\|300]] |\n",
      240,
      "| a                 |\n| ----------------- |\n| ![[pic.png\\|240]] |\n",
    ],
  ])(
    "writes %j resized to %j as the same embed",
    (markdown, width, expected) => {
      expect(serialize(resized(parse(markdown), width))).toBe(expected);
    },
  );
});
