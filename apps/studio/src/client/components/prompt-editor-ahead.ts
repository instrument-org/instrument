import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";

/** Where the rest of an address the box wrote in after the caret is, while it is still selected. */
type Ahead = { from: number; to: number };

const aheadKey = new PluginKey<Ahead | null>("ahead");

/**
 * Keeps track of the letters `writeAhead` put in after the caret. They are
 * in the box until the next edit or until the caret leaves them.
 */
export function aheadPlugin() {
  return new Plugin<Ahead | null>({
    key: aheadKey,
    state: {
      init: () => null,
      apply: (tr, held) => {
        // Only `writeAhead` and `takeOut` set it, always to one of these.
        const written = tr.getMeta(aheadKey) as Ahead | null | undefined;
        if (written !== undefined) {
          return written;
        }
        return held !== null &&
          !tr.docChanged &&
          tr.selection.from === held.from &&
          tr.selection.to === held.to
          ? held
          : null;
      },
    },
  });
}

/**
 * Writes `rest` in after the caret, selected. History never records it:
 * undo goes back over what the person typed.
 */
export function writeAhead(state: EditorState, rest: string): Transaction {
  const at = state.selection.to;
  const tr = state.tr.insertText(rest, at);
  tr.setSelection(TextSelection.create(tr.doc, at, at + rest.length));
  return tr
    .setMeta("addToHistory", false)
    .setMeta(aheadKey, { from: at, to: at + rest.length });
}

function takeOut(tr: Transaction, { from, to }: Ahead) {
  return tr
    .delete(from, to)
    .setMeta("addToHistory", false)
    .setMeta(aheadKey, null);
}

/** Takes the letters written in ahead out, outside history, when there are any. */
export function dropAhead(state: EditorState): Transaction | undefined {
  const ahead = aheadKey.getState(state);
  return ahead == null ? undefined : takeOut(state.tr, ahead);
}

/**
 * An undo or a redo that takes the letters written in ahead out first, since
 * history knows the box only as the person left it.
 */
export function pastAhead(command: Command): Command {
  return (state, dispatch, view) => {
    const dropped = dropAhead(state);
    if (dropped === undefined || dispatch === undefined || view === undefined) {
      return command(state, dispatch, view);
    }
    dispatch(dropped);
    command(view.state, dispatch, view);
    return true;
  };
}

// What history and the view read off a transaction, carried onto the edit
// that stands in for it.
const CARRIED_META = [
  "addToHistory",
  "composition",
  "paste",
  "pointer",
  "uiEvent",
] as const;

/**
 * Applies `tr` to `state`, keeping letters written in ahead out of every undo
 * step. With letters written in, an edit made over them (a letter typed in
 * their place, Backspace, a paste) would have its undo put them back, and an
 * undo of the typing before them would leave them behind on their own. So
 * they are taken out first, outside history, and what `tr` made of the box is
 * written over that as the edit. The caret moved off them keeps them, as an
 * edit of their own.
 */
export function applyAroundAhead(
  state: EditorState,
  tr: Transaction,
): EditorState {
  const ahead = aheadKey.getState(state);
  if (
    ahead == null ||
    tr.getMeta(aheadKey) !== undefined ||
    (!tr.docChanged &&
      tr.selection.from === ahead.from &&
      tr.selection.to === ahead.to)
  ) {
    return state.apply(tr);
  }
  const taken = state.apply(takeOut(state.tr, ahead));
  const target = tr.doc;
  const edit = taken.tr;
  const start = taken.doc.content.findDiffStart(target.content);
  const ends = taken.doc.content.findDiffEnd(target.content);
  if (start !== null && ends !== null) {
    let { a: endTaken, b: endTarget } = ends;
    // Repeated letters can make the two ends cross the start.
    const overlap = start - Math.min(endTaken, endTarget);
    if (overlap > 0) {
      endTaken += overlap;
      endTarget += overlap;
    }
    edit.replace(start, endTaken, target.slice(start, endTarget));
  }
  if (!edit.doc.eq(target)) {
    return state.apply(tr);
  }
  edit.setSelection(Selection.fromJSON(edit.doc, tr.selection.toJSON()));
  for (const name of CARRIED_META) {
    const value: unknown = tr.getMeta(name);
    if (value !== undefined) {
      edit.setMeta(name, value);
    }
  }
  if (tr.scrolledIntoView) {
    edit.scrollIntoView();
  }
  return taken.apply(edit);
}
