import { type Node as ProseMirrorNode } from "prosemirror-model";
import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

/**
 * Words handed over to the box for the person to send, shown writing in:
 * each word comes in a beat after the one before it, so the request reads
 * as written for them and theirs to change, and is whole in well under a
 * second. The words are in the document from the start; only how they are
 * drawn is timed.
 */

/** How long words handed over take to write in, from the first to the last. */
export const WRITE_IN_MS = 560;

/** How long one word takes to come in; `.write-in-word` in `globals.css`. */
const WORD_MS = 140;

/** The longest one word waits on the one before it, which a short request keeps. */
const WORD_GAP_MS = 14;

/** `start` shows the document's words writing in, `end` shows them as they are. */
export const writeInKey = new PluginKey<DecorationSet>("write-in");

export const writeInPlugin = () =>
  new Plugin<DecorationSet>({
    key: writeInKey,
    props: {
      // The caret is after the last word, which is not drawn yet.
      attributes: (state): Record<string, string> =>
        writeInKey.getState(state) === DecorationSet.empty
          ? {}
          : { class: "write-in" },
      decorations: (state) => writeInKey.getState(state),
    },
    state: {
      apply: (tr, shown) => {
        const asked = tr.getMeta(writeInKey) as "end" | "start" | undefined;
        if (asked === "start") {
          return wordsOf(tr.doc);
        }
        // An edit is the person's from here: the words stand as they are.
        return asked === "end" || tr.docChanged ? DecorationSet.empty : shown;
      },
      init: () => DecorationSet.empty,
    },
  });

/** Each word and each quote of a document, set to come in after the one before. */
function wordsOf(doc: ProseMirrorNode): DecorationSet {
  const places: { from: number; isNode: boolean; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.isText) {
      for (const word of (node.text ?? "").matchAll(/\S+/g)) {
        const from = pos + word.index;
        places.push({ from, isNode: false, to: from + word[0].length });
      }
    } else if (node.type.spec.atom) {
      places.push({ from: pos, isNode: true, to: pos + node.nodeSize });
      return false;
    }
    return true;
  });
  const gap = Math.min(
    WORD_GAP_MS,
    (WRITE_IN_MS - WORD_MS) / Math.max(1, places.length - 1),
  );
  return DecorationSet.create(
    doc,
    places.map(({ from, isNode, to }, index) => {
      const attrs = {
        class: "write-in-word",
        style: `animation-delay: ${Math.round(index * gap).toString()}ms`,
      };
      return isNode
        ? Decoration.node(from, to, attrs)
        : Decoration.inline(from, to, attrs);
    }),
  );
}
