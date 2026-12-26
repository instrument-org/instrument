import { type Node as ProseMirrorNode } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
} from "prosemirror-state";
import { type EditorView } from "prosemirror-view";

import { quoteOfNode } from "./prompt-editor-model";

// The keys that move or delete by the line as drawn, where the browser gets
// them wrong: beside a chip, which it takes the caret into or skips the line
// of, and across a quote's card, where it stops. Everywhere else they are
// the browser's own.

/** Where the caret is headed as Up and Down cross lines, until it moves another way. */
const columnKey = new PluginKey<null | number>("prompt-line-column");

export const lineKeysPlugin = () =>
  new Plugin<null | number>({
    key: columnKey,
    state: {
      apply: (tr, column) => {
        // Written only by `moveByLine`.
        const set = tr.getMeta(columnKey) as number | undefined;
        return set ?? (tr.docChanged || tr.selectionSet ? null : column);
      },
      init: () => null,
    },
  });

/** A place the caret can stand, and where it is drawn there. */
interface Place {
  left: number;
  middle: number;
  pos: number;
}

const placeAt = (view: EditorView, pos: number): Place => {
  const { bottom, left, top } = view.coordsAtPos(pos, 1);
  return { left, middle: (top + bottom) / 2, pos };
};

/** The paragraph's lines as drawn, each with the places on it from first to last. */
function linesOf(view: EditorView, paragraph: ProseMirrorNode, start: number) {
  const lines: Place[][] = [];
  // A line's own height keeps a taller or shorter thing on it from reading
  // as a line of its own.
  const apart =
    Number.parseFloat(getComputedStyle(view.dom).lineHeight) *
    (view.dom.currentCSSZoom || 1) *
    0.5;
  for (let at = 0; at <= paragraph.content.size; at++) {
    const place = placeAt(view, start + at);
    const line = lines.at(-1);
    if (line?.[0] && Math.abs(place.middle - line[0].middle) < apart) {
      line.push(place);
    } else {
      lines.push([place]);
    }
  }
  return lines;
}

const nearest = (line: Place[], left: number) =>
  line.reduce((best, place) =>
    Math.abs(place.left - left) < Math.abs(best.left - left) ? place : best,
  );

const hasChip = (paragraph: ProseMirrorNode) =>
  paragraph.children.some((node) => !node.isText);

const lineIndexOf = (lines: Place[][], pos: number) =>
  lines.findIndex((line) => line.some((place) => place.pos === pos));

/**
 * Up and Down among chips, and over a quote to the line on its other side,
 * keeping to the column the caret set out from.
 */
export function moveByLine(dir: "down" | "up"): Command {
  return (state, dispatch, view) => {
    const { $cursor } = state.selection as TextSelection;
    if (!$cursor || $cursor.depth !== 1 || !view) {
      return false;
    }
    const step = dir === "up" ? -1 : 1;
    const index = $cursor.index(0);
    const beside = state.doc.maybeChild(index + step);
    const isByQuote = beside !== null && quoteOfNode(beside) !== undefined;
    const isAmongChips = hasChip($cursor.parent);
    if (!isAmongChips && !(isByQuote && view.endOfTextblock(dir))) {
      return false;
    }
    const lines = linesOf(view, $cursor.parent, $cursor.start());
    const column = columnKey.getState(state) ?? placeAt(view, $cursor.pos).left;
    let line = lines[lineIndexOf(lines, $cursor.pos) + step];
    if (!line && isByQuote) {
      const beyond = state.doc.maybeChild(index + 2 * step);
      if (!beyond) {
        return false;
      }
      const start =
        dir === "up"
          ? $cursor.before(1) - beside.nodeSize - beyond.nodeSize + 1
          : $cursor.after(1) + beside.nodeSize + 1;
      line = linesOf(view, beyond, start).at(dir === "up" ? -1 : 0);
    }
    if (!line) {
      return false;
    }
    dispatch?.(
      state.tr
        .setSelection(
          TextSelection.create(state.doc, nearest(line, column).pos),
        )
        .setMeta(columnKey, column)
        .scrollIntoView(),
    );
    return true;
  };
}

/** The start of the line the caret is drawn on, where chips are in its paragraph. */
function lineStart(state: EditorState, view: EditorView | undefined) {
  const { $head } = state.selection;
  if (!view || $head.depth !== 1 || !hasChip($head.parent)) {
    return undefined;
  }
  const lines = linesOf(view, $head.parent, $head.start());
  return lines[lineIndexOf(lines, $head.pos)]?.[0]?.pos;
}

/** To the start of the line as drawn, the selection stretched there when `extend`. */
export function moveToLineStart({ extend }: { extend: boolean }): Command {
  return (state, dispatch, view) => {
    const start = lineStart(state, view);
    if (start === undefined) {
      return false;
    }
    dispatch?.(
      state.tr
        .setSelection(
          TextSelection.create(
            state.doc,
            extend ? state.selection.anchor : start,
            start,
          ),
        )
        .scrollIntoView(),
    );
    return true;
  };
}

/** Deletes back to the start of the line as drawn. At its start, the key is left to the others. */
export const deleteToLineStart: Command = (state, dispatch, view) => {
  const start = lineStart(state, view);
  if (
    start === undefined ||
    !state.selection.empty ||
    start === state.selection.head
  ) {
    return false;
  }
  dispatch?.(state.tr.delete(start, state.selection.head).scrollIntoView());
  return true;
};
