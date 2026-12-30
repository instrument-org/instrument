import fc from "fast-check";
import { type Node as ProseMirrorNode } from "prosemirror-model";
import { expect, it } from "vitest";

import { messageLines } from "@/client/lib/message-lines";
import { splitMessageText } from "@/client/lib/skill-text";
import { splitQuotes } from "@/shared/message-quotes";

import { withAddresses, withAddressesApart } from "./prompt-editor-addresses";
import {
  addressNode,
  addressOfNode,
  pastedNode,
  promptDocFromText,
  promptSchema,
  promptTextFromDoc,
} from "./prompt-editor-model";

/**
 * Whatever tokens and words stand side by side in the box, the text it is
 * kept and sent as reads back as the same ones. A new kind of token goes in
 * `inline`.
 *
 * Runs 1,000 boxes, or as many as `ROUND_TRIPS` gives, 60,000 taking about
 * ten seconds; `ROUND_TRIPS_SEED` picks other ones. Run thousands after
 * changing how a token is written or read:
 *
 *   ROUND_TRIPS=60000 pnpm --filter @instrument-org/studio exec vitest run src/client/components/prompt-editor-round-trip.test.ts
 */
const env: Record<string, string | undefined> = process.env;
const runs = {
  numRuns: Number(env.ROUND_TRIPS ?? 1000),
  seed: Number(env.ROUND_TRIPS_SEED ?? 1),
};

const { nodes, marks } = promptSchema;

const inline = fc.oneof(
  fc
    .string({
      maxLength: 6,
      minLength: 1,
      unit: fc.constantFrom(...Array.from("ab .,:;!()[]")),
    })
    .map((text) => promptSchema.text(text)),
  fc
    .constantFrom(" and/or", " notes.md", "x", " /plugin add a/b", "'s")
    .map((text) => promptSchema.text(text)),
  fc
    .constantFrom(
      "https://example.com/reports/2026/quarterly/summary-page",
      "https://example.com/wiki/A_long_page_name_(second_edition)",
      "/Users/mac-user/Documents/reports/quarterly/summary.pdf",
      "/Users/mac-user/Documents/reports/quarterly/drafts",
      '"/Users/mac-user/My Docs"',
    )
    .map(addressNode),
  fc
    .constantFrom("a\nb", "a\n\n> q\n\nb", "```\nx", "</pasted_text>", "\uFFFC")
    .map(pastedNode),
  fc.constantFrom("docs", "a:b").map((name) => nodes.skill.create({ name })),
  fc
    .constantFrom("Mail", "Mail [work]")
    .map((name) => nodes.app.create({ name, slug: "mail" })),
  fc
    .constantFrom("Taxes", "[2026] Taxes")
    .map((name) => nodes.project.create({ id: "prj_a", name })),
  fc
    .constantFrom("said this", "a [b] c")
    .map((text) => promptSchema.text(text, [marks.dictated.create()])),
  fc
    .constantFrom("words", "words [1]")
    .map((text) =>
      promptSchema.text(text, [
        marks.link.create({ href: "https://example.com/a" }),
      ]),
    ),
);

const line = fc
  .array(inline, { maxLength: 5 })
  .map((content) => nodes.paragraph.create(null, content));

const box = fc
  .array(
    fc.tuple(
      fc.option(fc.constantFrom("One.", "Two.\n\nThree."), { freq: 4 }),
      line,
    ),
    { maxLength: 3, minLength: 1 },
  )
  .map((parts) =>
    nodes.doc.create(
      null,
      parts.flatMap(([words, paragraph]) =>
        words === null
          ? [paragraph]
          : [nodes.quote.create({ words }), paragraph],
      ),
    ),
  );

const bare = (path: string) => path.replaceAll('"', "");

/** Every token in the box in order, and the words between them without their spaces. */
function tokensIn(doc: ProseMirrorNode) {
  const found: string[] = [];
  let words = "";
  const endWords = () => {
    if (words) {
      found.push(words);
    }
    words = "";
  };
  doc.descendants((node) => {
    if (node.isText && node.marks.length === 0) {
      words += (node.text ?? "").replaceAll(/\s/g, "");
    } else if (node.isText || node.type.spec.atom) {
      endWords();
      const address = addressOfNode(node);
      found.push(
        address === undefined
          ? JSON.stringify([node.type.name, node.attrs, node.text, node.marks])
          : `address ${bare(address)}`,
      );
    }
  });
  endWords();
  return found;
}

const written = (doc: ProseMirrorNode) =>
  promptTextFromDoc(withAddressesApart(doc, "darwin"));

it("reads back every token and word it wrote", { timeout: 600_000 }, () => {
  fc.assert(
    fc.property(box, (doc) => {
      const text = written(doc);
      const read = withAddresses(promptDocFromText(text), "darwin");
      expect(tokensIn(read)).toEqual(tokensIn(doc));
      // Kept again, it is the same text: a draft never grows by being opened.
      expect(written(read)).toBe(text);
    }),
    runs,
  );
});

it("sends every address as the one in the box", { timeout: 600_000 }, () => {
  fc.assert(
    fc.property(box, (doc) => {
      const inBox: string[] = [];
      doc.descendants((node) => {
        const address = addressOfNode(node);
        if (address !== undefined) {
          inBox.push(bare(address));
        }
      });
      const sent = splitQuotes(written(doc))
        .flatMap((part) => ("words" in part ? messageLines(part.words) : []))
        .flatMap(({ segments }) => segments)
        .filter(({ type }) => type === "text")
        .flatMap(({ text }) => splitMessageText(text, "darwin"))
        .flatMap((segment) =>
          segment.type === "path" ||
          (segment.type === "link" && segment.label === segment.href)
            ? [segment.type === "path" ? segment.text : segment.href]
            : [],
        );
      expect(sent).toEqual(inBox);
    }),
    runs,
  );
});
