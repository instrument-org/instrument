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

  it.each([
    [
      "the title above it is deleted",
      "# Trip\n\n---\n\nPack light.\n\n---\n\nLeave at nine.\n",
      "---\n\nPack light.\n\n---\n\nLeave at nine.\n",
    ],
    [
      "a second divider is added below it",
      "---\n\nPack light.\n\nLeave at nine.\n",
      "---\n\nPack light.\n\n---\n\nLeave at nine.\n",
    ],
  ])(
    "writes a divider the file starts with so it is not read as properties, when %s",
    (_name, disk, edited) => {
      const text = save(disk, edited);
      expect(text).toBe("***\n\nPack light.\n\n---\n\nLeave at nine.\n");
      const sync = createDocSync({ parse, serialize, view: () => view });
      expect(sync.loadDisk(text, "2").fm).toBe("");
    },
  );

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

describe("an empty paragraph inside a list item or a quote", () => {
  // Milkdown reads a `<br />` on a line of its own as an empty paragraph.
  it.each([
    ["after an item's text", "- a\n- b\n", "- a\n\n  <br />\n", "- a\n"],
    ["at a quote's end", "> a\n", "> a\n>\n> <br />\n", "> a\n"],
    ["alone in a quote", "One.\n\n> a\n", "One.\n\n> <br />\n", "One.\n"],
  ])("is not written %s", (_name, disk, held, expected) => {
    const sync = createDocSync({ parse, serialize, view: () => view });
    expect(sync.splicedBody(parse(held), sync.loadDisk(disk, "1"))).toBe(
      expected,
    );
  });

  it.each([
    ["a bare quote", "One.\n\n>\n\nTwo.\n", "Two", "Too"],
    ["a bare quote in a list item", "- a\n  >\n\nTwo.\n", "Two", "Too"],
    [
      "a quote with only a definition",
      "> [a]: https://x.example\n\nTwo.\n",
      "Two",
      "Too",
    ],
    ["a bare quote in the list edited", "- a\n  >\n- b\n", "- b", "- bee"],
    ["a bare quote in the item edited", "- a\n  >\n- b\n", "- a", "- ay"],
    ["an empty item", "- a\n-\n- b\n\nTwo.\n", "Two", "Too"],
  ])("leaves %s the file has as it is", (_name, disk, from, to) => {
    const sync = createDocSync({ parse, serialize, view: () => view });
    const edited = disk.replace(from, to);
    expect(sync.splicedBody(parse(edited), sync.loadDisk(disk, "1"))).toBe(
      edited,
    );
  });

  it("stays in a file that has one", () => {
    const disk = "- a\n\n  <br />\n\n  more\n- b\n";
    const sync = createDocSync({ parse, serialize, view: () => view });
    const edited = disk.replace("- b", "- bee");
    expect(sync.splicedBody(parse(edited), sync.loadDisk(disk, "1"))).toBe(
      edited,
    );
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

/**
 * What is saved once the agent wrote `theirs` over `base` while the editor
 * held `ours`, unsaved, and how many blocks the person's version was kept of.
 */
function merge(base: string, ours: string, theirs: string) {
  view.dispatch(
    view.state.tr.replaceWith(
      0,
      view.state.doc.content.size,
      parse(ours).content,
    ),
  );
  const sync = createDocSync({ parse, serialize, view: () => view });
  const { conflicts, next } = sync.merge(
    sync.loadDisk(base, "1"),
    theirs,
    "2",
    () => undefined,
  );
  return { conflicts, text: sync.splicedBody(view.state.doc, next) };
}

describe("merge", () => {
  it.each([
    [
      "items added to a list being typed in",
      "- Milk\n- Eggs\n",
      "- Milk\n- Eggs and ham\n",
      "- Milk\n- Eggs\n- Flour\n- Sugar\n",
      "- Milk\n- Eggs and ham\n- Flour\n- Sugar\n",
    ],
    [
      "an item reworded while its box is ticked",
      "- [ ] Milk\n- [ ] Eggs\n",
      "- [x] Milk\n- [ ] Eggs\n",
      "- [ ] Milk, two pints\n  - Whole\n- [ ] Eggs\n",
      "- [x] Milk, two pints\n  - Whole\n- [ ] Eggs\n",
    ],
    [
      "an item added above one being typed in, in a numbered list",
      "1. Mix\n2. Bake\n",
      "1. Mix\n2. Bake slowly\n",
      "1. Weigh\n2. Mix\n3. Bake\n",
      "1. Weigh\n2. Mix\n3. Bake slowly\n",
    ],
    [
      "a row added to a table being typed in",
      "| a | b |\n| - | - |\n| 1 | 2 |\n",
      "| a | b |\n| - | - |\n| 1 | 2x |\n",
      "| a | b |\n| - | - |\n| 1y | 2 |\n| 3 | 4 |\n",
      "| a  | b  |\n| -- | -- |\n| 1y | 2x |\n| 3  | 4  |\n",
    ],
    [
      "a row added to a table while something else is typed in",
      "One.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n",
      "One, typed on.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n",
      "One.\n\n| a | b |\n| - | - |\n| 5 | 6 |\n| 1 | 2 |\n| 3 | 44 |\n",
      "One, typed on.\n\n| a | b |\n| - | - |\n| 5 | 6 |\n| 1 | 2 |\n| 3 | 44 |\n",
    ],
    [
      "a paragraph added before the heading being typed in",
      "## A\n\nOne.\n\n## B\n\nTwo.\n",
      "## A\n\nOne.\n\n## Bee\n\nTwo.\n",
      "## A\n\nOne.\n\nMore of A.\n\n## B\n\nTwo.\n",
      "## A\n\nOne.\n\nMore of A.\n\n## Bee\n\nTwo.\n",
    ],
    [
      "the same paragraph, added by both",
      "One.\n\nTwo.\n",
      "One.\n\nNew.\n\nTwo, typed on.\n",
      "One.\n\nNew.\n\nTwo.\n",
      "One.\n\nNew.\n\nTwo, typed on.\n",
    ],
    [
      "a paragraph rewritten past recognition while it is typed in, beside it",
      "First.\n\nLast para.\n",
      "First.\n\nLast para. And more.\n",
      "First.\n\nWe finish here, reworked.\n",
      "First.\n\nLast para. And more.\n\nWe finish here, reworked.\n",
    ],
  ])("takes in %s", (_name, base, ours, theirs, expected) => {
    expect(merge(base, ours, theirs)).toEqual({ conflicts: 0, text: expected });
  });

  it("keeps the person's version of the one paragraph both changed, and says so", () => {
    expect(
      merge(
        "Plan for the trip.\n\nPack light.\n\nLeave at nine.\n",
        "Plan for the trip.\n\nPack very light.\n\nLeave at nine.\n",
        "A plan for the trip.\n\nPack light, please.\n\nLeave at ten.\n\n## Budget\n\nTwo hundred.\n",
      ),
    ).toEqual({
      conflicts: 1,
      text: "A plan for the trip.\n\nPack very light.\n\nLeave at ten.\n\n## Budget\n\nTwo hundred.\n",
    });
  });

  it("keeps the person's table when the agent moved its columns", () => {
    const ours = "| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n";
    expect(
      merge(
        "| a | b |\n| - | - |\n| 1 | 2 |\n",
        ours,
        "| b | a |\n| - | - |\n| 2 | 1 |\n",
      ),
    ).toMatchObject({ conflicts: 1 });
  });

  // `MERGE_SEEDS=5000` tries more.
  it("loses nothing either side wrote, whatever both did at once", () => {
    const seeds = Number(process.env.MERGE_SEEDS ?? 40);
    for (let seed = 1; seed <= seeds; seed++) {
      const base = randomFile(seed);
      const ours = editedAtRandom(base, "mine", seed * 7);
      const theirs = editedAtRandom(base, "theirs", seed * 13);
      const [was, mine, agents] = [base, ours.file, theirs.file].map(written);
      const { conflicts, text } = merge(was ?? "", mine ?? "", agents ?? "");
      const missing = (words: string[]) =>
        words.filter((word) => !text.includes(word));
      const removedByOne = [
        ...[...ours.removed].filter((id) => !theirs.touched.has(id)),
        ...[...theirs.removed].filter((id) => !ours.touched.has(id)),
      ];
      const outcome = {
        // An addition is lost only with the list or table it was made to.
        agentAdded: missing(theirs.added).filter(
          (word) => !ours.removed.has(theirs.addedTo.get(word) ?? ""),
        ),
        // Words put in a block both changed, and what stood in a block only
        // one removed, may go the person's way, which they are told of.
        agentWrote: conflicts === 0 ? missing(theirs.wrote) : [],
        cameBack:
          conflicts === 0
            ? removedByOne.filter((id) => text.includes(`${id} `))
            : [],
        personWrote: missing(ours.wrote),
      };
      const nothing = {
        agentAdded: [],
        agentWrote: [],
        cameBack: [],
        personWrote: [],
      };
      // The files, for a seed that fails.
      const files = { agents, mine, seed, text, was };
      expect({ files, outcome }).toEqual({ files, outcome: nothing });
    }
  });
});

/** A block of a file as the merge's test makes one, by a word only it has. */
interface Part {
  id: string;
  /** A list's bullet: lists side by side are two only by having their own. */
  marker?: string | undefined;
  /** A list's items, a quote's paragraphs, or a table's rows after its header. */
  parts?: Part[];
  kind: "heading" | "item" | "list" | "paragraph" | "quote" | "row" | "table";
  words: string[];
}

const INSIDE: Partial<Record<Part["kind"], Part["kind"]>> = {
  list: "item",
  quote: "paragraph",
  table: "row",
};

const WORDS =
  "apple river stone cloud window garden paper silver morning letter bridge candle".split(
    " ",
  );

function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    // Mulberry32: small, and the same everywhere.
    state = (state + 0x6d_2b_79_f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    below: (n: number) => Math.floor(next() * n),
    pick: <T,>(from: readonly T[]) => from[Math.floor(next() * from.length)],
  };
}

function randomFile(seed: number): Part[] {
  const random = randomFrom(seed);
  let made = 0;
  let lists = 0;
  const part = (kind: Part["kind"]): Part => {
    made++;
    const id = `b${seed}x${made}`;
    const inside = INSIDE[kind];
    const parts =
      inside && Array.from({ length: 1 + random.below(4) }, () => part(inside));
    return {
      id,
      kind,
      words: Array.from(
        { length: 1 + random.below(6) },
        () => random.pick(WORDS) ?? "",
      ),
      ...(parts ? { parts } : {}),
      ...(kind === "list" ? { marker: "-*+"[lists++ % 3] } : {}),
    };
  };
  return Array.from({ length: 1 + random.below(6) }, () =>
    part(
      random.pick([
        "heading",
        "list",
        "paragraph",
        "paragraph",
        "quote",
        "table",
      ]) ?? "paragraph",
    ),
  );
}

/** `file` with a few random edits, and what they were. */
function editedAtRandom(file: Part[], who: string, seed: number) {
  const random = randomFrom(seed);
  const edited = structuredClone(file);
  const wrote: string[] = [];
  const added: string[] = [];
  /** What each addition inside a list or table was added to. */
  const addedTo = new Map<string, string>();
  const removed = new Set<string>();
  const touched = new Set<string>();
  const word = () => {
    const made = `${who}${wrote.length}z`;
    wrote.push(made);
    return made;
  };
  for (let edit = 1 + random.below(3); edit > 0; edit--) {
    const within = random.pick([undefined, ...edited.filter((p) => p.parts)]);
    const among = within?.parts ?? edited;
    if (within) {
      touched.add(within.id);
    }
    const at = random.below(among.length);
    const target = among[at];
    switch (random.pick(["add", "change", "change", "remove"]) ?? "add") {
      case "add": {
        const id = word();
        added.push(id);
        if (within) {
          addedTo.set(id, within.id);
        }
        among.splice(random.below(among.length + 1), 0, {
          id,
          kind: (within && INSIDE[within.kind]) ?? "paragraph",
          // Like nothing else in the file, so it can't pass for a block of it
          // that was reworded.
          words: [`${id}a`, `${id}b`],
        });
        break;
      }
      case "change": {
        if (target && !target.parts) {
          target.words.splice(random.below(target.words.length + 1), 0, word());
          touched.add(target.id);
        }
        break;
      }
      case "remove": {
        // Not the last row or item, which would take its table or list along,
        // nor what this side wrote itself.
        if (target && among.length > 1 && target.id.startsWith("b")) {
          among.splice(at, 1);
          removed.add(target.id);
        }
        break;
      }
    }
  }
  // What went with a list or table removed whole stays or goes with it.
  for (const { id, parts } of file) {
    if (removed.has(id)) {
      parts?.forEach((part) => removed.delete(part.id));
    }
  }
  const text = written(edited);
  return {
    added: added.filter((made) => text.includes(made)),
    addedTo,
    file: edited,
    removed,
    touched,
    wrote: wrote.filter((made) => text.includes(made)),
  };
}

function written(file: Part[]): string {
  const line = ({ id, words }: Part) => [id, ...words].join(" ");
  return `${file
    .map((part) => {
      switch (part.kind) {
        case "heading": {
          return `## ${line(part)}`;
        }
        case "list": {
          return (part.parts ?? [])
            .map((item) => `${part.marker} ${line(item)}`)
            .join("\n");
        }
        case "quote": {
          return (part.parts ?? []).map((p) => `> ${line(p)}`).join("\n>\n");
        }
        case "table": {
          return [
            `| ${line(part)} | Notes |`,
            "| - | - |",
            ...(part.parts ?? []).map(
              ({ id, words }) => `| ${id} | ${words.join(" ")} |`,
            ),
          ].join("\n");
        }
        default: {
          return line(part);
        }
      }
    })
    .join("\n\n")}\n`;
}
