import { type Node } from "prosemirror-model";
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "prosemirror-state";

/**
 * Where the rest of an address the box wrote in after the caret is, while it
 * is still selected; or, for words written over the box's own (`writeOver`),
 * where the caret stands after them and the box as it was before, its
 * history included.
 */
type Ahead = { before?: EditorState; from: number; to: number };

const aheadKey = new PluginKey<Ahead | null>("ahead");

// Set on a transaction that keeps what was written in as the person's own.
const keepKey = new PluginKey("keepAhead");
// Set on a transaction that puts back the box as it was before words were
// written over it: `"over"` as it was, `"all"` without letters written in
// ahead too.
const takeBackKey = new PluginKey<"all" | "over">("takeBackOver");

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

/**
 * Writes `doc` over the box's words with the caret after it, the way an
 * address field shows the row the arrows are on. The box as it was is kept
 * whole, history included, for `takeBackOver` to put back however many times
 * it was written over since.
 */
export function writeOver(state: EditorState, doc: Node): Transaction {
  const before = aheadKey.getState(state)?.before ?? state;
  const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content);
  const end = TextSelection.atEnd(tr.doc);
  tr.setSelection(end);
  return tr
    .setMeta("addToHistory", false)
    .setMeta(aheadKey, { before, from: end.from, to: end.to });
}

/** Puts back the box as `writeOver` found it, when words are written over it. */
export function takeBackOver(state: EditorState): Transaction | undefined {
  const before = aheadKey.getState(state)?.before;
  return before === undefined ? undefined : backTo(state, before, "over");
}

/** Keeps what was written in, ahead or over, as an edit of the person's own. */
export function keepAhead(state: EditorState): Transaction | undefined {
  return aheadKey.getState(state) == null
    ? undefined
    : state.tr.setMeta(keepKey, true);
}

/**
 * A transaction that stands for going back to `before`, as an edit of the
 * document so the box reports its words; `applyAroundAhead` puts `before`
 * itself in place of applying it.
 */
function backTo(state: EditorState, before: EditorState, as: "all" | "over") {
  return state.tr
    .replaceWith(0, state.doc.content.size, before.doc.content)
    .setMeta("addToHistory", false)
    .setMeta(takeBackKey, as);
}

function takeOut(tr: Transaction, { from, to }: Ahead) {
  return tr
    .delete(from, to)
    .setMeta("addToHistory", false)
    .setMeta(aheadKey, null);
}

/** The box without anything written in, ahead or over: what the person left it as. */
function withoutAhead(state: EditorState): EditorState {
  const held = aheadKey.getState(state);
  if (held == null) {
    return state;
  }
  return held.before
    ? withoutAhead(held.before)
    : state.apply(takeOut(state.tr, held));
}

/**
 * Takes the letters written in ahead out, outside history, when there are
 * any. An address written over the words stays, for what is pasted to go on
 * from it.
 */
export function dropAhead(state: EditorState): Transaction | undefined {
  const ahead = aheadKey.getState(state);
  return ahead == null || ahead.before ? undefined : takeOut(state.tr, ahead);
}

/** Takes out everything written in, ahead or over, when there is anything. */
export function takeOutAhead(state: EditorState): Transaction | undefined {
  return aheadKey.getState(state)?.before
    ? backTo(state, withoutAhead(state), "all")
    : dropAhead(state);
}

/**
 * An undo or a redo that takes the letters written in ahead or over out first, since
 * history knows the box only as the person left it.
 */
export function pastAhead(command: Command): Command {
  return (state, dispatch, view) => {
    const dropped = takeOutAhead(state);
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
 * written over that as the edit. The caret moved off them, or `keepAhead`,
 * keeps them, as an edit of their own. Words written over the box come out
 * the same way, back to the box as it was before them.
 */
export function applyAroundAhead(
  state: EditorState,
  tr: Transaction,
): EditorState {
  const ahead = aheadKey.getState(state);
  const takeBack = tr.getMeta(takeBackKey) as "all" | "over" | undefined;
  if (ahead?.before && takeBack !== undefined) {
    return takeBack === "all" ? withoutAhead(state) : ahead.before;
  }
  if (
    ahead == null ||
    tr.getMeta(aheadKey) !== undefined ||
    (tr.getMeta(keepKey) === undefined &&
      !tr.docChanged &&
      tr.selection.from === ahead.from &&
      tr.selection.to === ahead.to)
  ) {
    return state.apply(tr);
  }
  const taken = withoutAhead(state);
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
