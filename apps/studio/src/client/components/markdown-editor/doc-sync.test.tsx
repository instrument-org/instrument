import {
  Editor,
  editorViewCtx,
  parserCtx,
  remarkStringifyOptionsCtx,
  serializerCtx,
} from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { type Node as PMNode } from "@milkdown/kit/prose/model";
import { type EditorView } from "@milkdown/kit/prose/view";
import { beforeAll, describe, expect, it } from "vitest";

import { createDocSync } from "./doc-sync";
import { imageWidth, obsidianEmbeds } from "./images";

let parse: (markdown: string) => PMNode;
let serialize: (doc: PMNode) => string;
let view: EditorView;

// The editor's own parser and serializer, set up the way the session sets
// them: lists and rules serialized with `-`.
beforeAll(async () => {
  const editor = Editor.make()
    .config((ctx) => {
      ctx.update(remarkStringifyOptionsCtx, (prev) => ({
        ...prev,
        bullet: "-" as const,
        rule: "-" as const,
      }));
    })
    .use(commonmark)
    .use(gfm)
    .use(obsidianEmbeds)
    .use(imageWidth);
  await editor.create();
  editor.action((ctx) => {
    parse = ctx.get(parserCtx);
    serialize = ctx.get(serializerCtx);
    view = ctx.get(editorViewCtx);
  });
});

/**
 * The text a save writes over `disk` once the editor holds what `edited`
 * parses into, checked to mean exactly that, a list's bullet marker and
 * number delimiter aside: a save writes the disk list's own.
 */
function save(disk: string, edited: string) {
  const sync = createDocSync({ parse, serialize, view: () => view });
  const text = sync.splicedBody(parse(edited), sync.loadDisk(disk, "1"));
  expect(withoutListMarkers(parse(text))).toEqual(
    withoutListMarkers(parse(edited)),
  );
  return text;
}

function withoutListMarkers(doc: PMNode): unknown {
  return JSON.parse(JSON.stringify(doc.toJSON()), (_key, value: unknown) => {
    if (
      value &&
      typeof value === "object" &&
      "type" in value &&
      "attrs" in value &&
      typeof value.attrs === "object" &&
      (value.type === "bullet_list" || value.type === "ordered_list")
    ) {
      return {
        ...value,
        attrs: { ...value.attrs, delimiter: null, marker: null },
      };
    }
    return value;
  });
}

describe("splicedBody", () => {
  it("writes an untouched file back byte for byte", () => {
    const disk = "# Title\n\n* one\n    * nested\n* two\n";
    expect(save(disk, disk)).toBe(disk);
  });

  it("keeps a list's untouched items byte for byte when one item changes", () => {
    expect(
      save(
        "# Title\n\n* one\n    * nested\n* two\n* three\n\nAfter.\n",
        "# Title\n\n- one\n  - nested\n- TWO\n- three\n\nAfter.\n",
      ),
    ).toBe("# Title\n\n* one\n    * nested\n* TWO\n* three\n\nAfter.\n");
  });

  it.each([
    [
      "a nested item",
      "* one\n    * nested\n    * nested2\n* two\n",
      "- one\n  - NESTED\n  - nested2\n- two\n",
      "* one\n    * NESTED\n    * nested2\n* two\n",
    ],
    [
      "an item two levels down",
      "* a\n    * b\n        * c\n        * d\n* e\n",
      "- a\n  - b\n    - C\n    - d\n- e\n",
      "* a\n    * b\n        * C\n        * d\n* e\n",
    ],
    [
      "an item over a nested list",
      "* one\n    * nested\n* two\n",
      "- ONE\n  - nested\n- two\n",
      "* ONE\n    * nested\n* two\n",
    ],
    [
      "an added item",
      "* one\n* two\n",
      "- one\n- two\n- three\n",
      "* one\n* two\n* three\n",
    ],
    [
      "an added nested item",
      "* a\n    * b\n* e\n",
      "- a\n  - b\n  - new\n- e\n",
      "* a\n    * b\n    * new\n* e\n",
    ],
    [
      "a removed item",
      "* one\n* two\n* three\n",
      "- one\n- three\n",
      "* one\n* three\n",
    ],
    [
      "a checked task",
      "* [ ] one\n* [ ] two\n",
      "- [x] one\n- [ ] two\n",
      "* [x] one\n* [ ] two\n",
    ],
    [
      "a loose list",
      "* one\n\n* two\n\n* three\n",
      "- one\n\n- TWO\n\n- three\n",
      "* one\n\n* TWO\n\n* three\n",
    ],
    [
      "an ordered list's numbers and delimiter",
      "3) one\n4) two\n5) three\n",
      "3. one\n4. TWO\n5. three\n",
      "3) one\n4) TWO\n5) three\n",
    ],
    [
      "a nested list in an ordered one",
      "1. a\n   * b\n2. c\n",
      "1. a\n   - B\n2. c\n",
      "1. a\n   * B\n2. c\n",
    ],
    [
      "an item holding a code block",
      "* a\n\n    ```js\n    x\n    ```\n* e\n",
      "- A\n\n  ```js\n  x\n  ```\n- e\n",
      "* A\n\n    ```js\n    x\n    ```\n* e\n",
    ],
    [
      "a list followed by its link definitions",
      "* one [x]\n* two\n\n[x]: http://a\n",
      "- one [x]\n- TWO\n\n[x]: http://a\n",
      "* one [x]\n* TWO\n\n[x]: http://a\n",
    ],
    [
      "two lists",
      "* a\n* b\n\npara\n\n* c\n* d\n",
      "- a\n- B\n\npara\n\n- c\n- D\n",
      "* a\n* B\n\npara\n\n* c\n* D\n",
    ],
  ])("writes %s in the list's own style", (_name, disk, edited, expected) => {
    expect(save(disk, edited)).toBe(expected);
  });
});

describe("a link definition or hidden comment, which the editor does not show", () => {
  const note = "[//]: # (do not publish before March)";

  it.each([
    [
      "the block above it changes",
      `# T\n\nPara one.\n\n${note}\n\nPara two.\n`,
      "# T\n\nPara ONE.\n\nPara two.\n",
      `# T\n\nPara ONE.\n\n${note}\n\nPara two.\n`,
    ],
    [
      "both blocks around it change",
      `One.\n\n${note}\n\nTwo.\n\nThree.\n`,
      "ONE.\n\nTWO.\n\nThree.\n",
      `ONE.\n\n${note}\n\nTWO.\n\nThree.\n`,
    ],
    [
      "it opens the file",
      `${note}\n\nOne.\n\nTwo.\n`,
      "One.\n\nTWO.\n",
      `${note}\n\nOne.\n\nTWO.\n`,
    ],
    [
      "the block above it is deleted",
      `One.\n\nTwo.\n\n${note}\n`,
      "One.\n",
      `One.\n\n${note}\n`,
    ],
    [
      "a heading it stands right under turns into a paragraph",
      `# One\n${note}\n\nTwo.\n`,
      "One\n\nTwo.\n",
      `One\n\n${note}\n\nTwo.\n`,
    ],
  ])("is kept when %s", (_name, disk, edited, expected) => {
    expect(save(disk, edited)).toBe(expected);
  });

  it("keeps every link to it, unrewritten, when the paragraph above it changes", () => {
    const links = Array.from({ length: 12 }, (_, i) => i);
    const disk = `${links.map((i) => `See [${i}].`).join("\n\n")}\n\nEnd.\n\n${links.map((i) => `[${i}]: https://example.com/${i}`).join("\n")}\n`;
    const sync = createDocSync({ parse, serialize, view: () => view });
    const doc = parse(disk.replace("End.", "The end."));
    expect(sync.splicedBody(doc, sync.loadDisk(disk, "1"))).toBe(
      disk.replace("End.", "The end."),
    );
  });
});

describe("an empty list item", () => {
  /** `markdown` parsed, with an empty item added at the end of its first list, as Return at an item's end leaves it. */
  function withEmptyItem(markdown: string) {
    const doc = parse(markdown);
    let at = -1;
    doc.descendants((node, pos) => {
      if (at === -1 && node.type.name === "bullet_list") {
        at = pos + node.nodeSize - 1;
      }
      return at === -1;
    });
    const { list_item: item, paragraph } = doc.type.schema.nodes;
    if (!item || !paragraph) {
      throw new Error("no list item in the schema");
    }
    return view.state
      .apply(view.state.tr.replaceWith(0, view.state.doc.content.size, doc))
      .tr.insert(at, item.create(null, paragraph.create())).doc;
  }

  it("is not written", () => {
    const disk = "* one\n* two\n";
    const sync = createDocSync({ parse, serialize, view: () => view });
    const text = sync.splicedBody(
      withEmptyItem(disk),
      sync.loadDisk(disk, "1"),
    );
    expect(text).not.toContain("<br");
    expect(text).toMatchInlineSnapshot(`
      "* one
      * two
      "
    `);
  });
});

describe("an Obsidian image embed", () => {
  const disk =
    "# Trip\n\nThe view ![[Pasted image 20261208144500.png|300]] from here.\n\n| a |\n| - |\n| ![[sub/map.png\\|200]] |\n\nAfter.\n";

  it("is written as it was when a word beside it changes", () => {
    expect(
      save(
        disk,
        disk.replace("from here", "from there").replace("After", "Later"),
      ),
    ).toBe(disk.replace("from here", "from there").replace("After", "Later"));
  });

  it("is written as the same embed with its new width when it is resized", () => {
    const sync = createDocSync({ parse, serialize, view: () => view });
    const doc = parse(disk.replace("from here", "from there"));
    const tr = view.state.apply(
      view.state.tr.replaceWith(0, view.state.doc.content.size, doc),
    ).tr;
    doc.descendants((node, at) => {
      // The one in the paragraph: a table that changed is written whole.
      if (node.type.name === "image" && node.attrs.width === 300) {
        tr.setNodeMarkup(at, undefined, { ...node.attrs, width: 240 });
      }
    });
    expect(sync.splicedBody(tr.doc, sync.loadDisk(disk, "1"))).toBe(
      disk.replace("from here", "from there").replace("|300]]", "|240]]"),
    );
  });
});
