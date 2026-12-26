import {
  closingPunctuation,
  openingPunctuation,
  widthBesidePunctuation,
} from "@/client/lib/chip-punctuation";
import { type Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

import { codeLinesIn } from "./prompt-editor-code";

// Keeps a chip in the reply box on one line with the bracket, quote or comma
// that touches it. Whether a line can break between two things is up to what
// holds them both, which is the paragraph, and the editor gives the two no
// element of their own to hold them. So a paragraph where they touch does not
// wrap, and its words are marked as wrapping. Only drawn: the document, what
// is copied and what is sent know nothing of it.

const punctuationKey = new PluginKey<DecorationSet>("prompt-chip-punctuation");

export const chipPunctuationPlugin = () =>
  new Plugin<DecorationSet>({
    key: punctuationKey,
    props: {
      decorations: (state) => punctuationKey.getState(state),
    },
    state: {
      apply: (tr, previous) =>
        tr.docChanged ? punctuationDecorations(tr.doc) : previous,
      init: (_config, state) => punctuationDecorations(state.doc),
    },
  });

function punctuationDecorations(doc: ProseMirrorNode) {
  const code = codeLinesIn(doc);
  const decorations: Decoration[] = [];
  doc.forEach((paragraph, offset, index) => {
    if (paragraph.type.name === "paragraph" && !code[index]) {
      decorations.push(...lineDecorations(paragraph, offset));
    }
  });
  return DecorationSet.create(doc, decorations);
}

function lineDecorations(paragraph: ProseMirrorNode, offset: number) {
  const chips: { from: number; to: number }[] = [];
  // The words before each chip, and those after the last.
  const runs = [{ from: offset + 1, words: "" }];
  paragraph.forEach((node, nodeOffset) => {
    if (node.isText) {
      const run = runs.at(-1);
      if (run) {
        run.words += node.text ?? "";
      }
      return;
    }
    const from = offset + 1 + nodeOffset;
    const to = from + node.nodeSize;
    chips.push({ from, to });
    runs.push({ from: to, words: "" });
  });
  const touching = runs.map(({ words }, at) => {
    const closing = at > 0 ? closingPunctuation(words).length : 0;
    const opening =
      at < chips.length ? openingPunctuation(words.slice(closing)).length : 0;
    return { closing, opening };
  });
  if (!touching.some(({ closing, opening }) => closing + opening > 0)) {
    return [];
  }
  const decorations = [
    Decoration.node(offset, offset + paragraph.nodeSize, {
      class: "prompt-line-held",
    }),
  ];
  chips.forEach(({ from, to }, at) => {
    const characters =
      (touching[at]?.opening ?? 0) + (touching[at + 1]?.closing ?? 0);
    decorations.push(
      Decoration.node(from, to, {
        class: "prompt-wraps",
        style: `max-width: ${widthBesidePunctuation(characters)}`,
      }),
    );
  });
  runs.forEach(({ from, words }, at) => {
    const { closing = 0, opening = 0 } = touching[at] ?? {};
    const start = from + closing;
    const end = from + words.length - opening;
    if (start < end) {
      decorations.push(
        Decoration.inline(start, end, { class: "prompt-wraps" }),
      );
    } else if (at > 0 && at < chips.length) {
      // Two chips with no words between them, which can still part.
      decorations.push(
        Decoration.widget(start, breakPoint, {
          ignoreSelection: true,
          key: "break-point",
        }),
      );
    }
  });
  return decorations;
}

function breakPoint() {
  const span = document.createElement("span");
  span.className = "prompt-wraps";
  span.append(document.createElement("wbr"));
  return span;
}
