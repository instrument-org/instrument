import { Plugin } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

/**
 * Marks each token a selection covers (a quote's card, a skill, an app, a
 * project, a paste, an address) with `data-in-selection`, so it shows as
 * selected beside the words. The browser paints no selection over a token,
 * which is drawn apart from the editable text, though a copy or a delete of
 * the selection takes it along.
 */
export function selectedTokensPlugin() {
  return new Plugin({
    props: {
      decorations: ({ doc, selection }) => {
        if (selection.empty) {
          return null;
        }
        const decorations: Decoration[] = [];
        doc.nodesBetween(selection.from, selection.to, (node, pos) => {
          if (
            node.isAtom &&
            !node.isText &&
            pos >= selection.from &&
            pos + node.nodeSize <= selection.to
          ) {
            decorations.push(
              Decoration.node(pos, pos + node.nodeSize, {
                "data-in-selection": "",
              }),
            );
          }
        });
        return DecorationSet.create(doc, decorations);
      },
    },
  });
}
