import { tidyLink } from "@/client/lib/tidy-link";
import { keymap } from "prosemirror-keymap";
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
} from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";

import { foldedLinks, siteIcon } from "./prompt-editor-links";
import { caretOnPage, foldedPaths, glyphOf } from "./prompt-editor-paths";

// A long address or path in the reply box, drawn as one token: the site's or
// the file's icon and a short label, where a whole address would wrap across
// lines. Only drawn: its characters stay in the document, hidden, so the
// message, a copy, an undo and the draft all carry the whole address. The
// caret steps over a token and Backspace takes it whole, since its words
// can't be seen to be edited; the link bar edits an address.

/** A token in the document and what it reads. */
interface AddressFold {
  from: number;
  /** A file's name, for its icon; undefined for a folder. */
  fileName?: string;
  /** The page it goes to, for its site's icon; undefined for a path. */
  href?: string;
  label: string;
  /** What Backspace takes with it: a path's quotes as well as the path. */
  removeFrom: number;
  removeTo: number;
  /** The whole address or path, as its tooltip. */
  title: string;
  to: number;
}

/**
 * The address's own characters, still there for the caret and a copy but
 * taking no room, the line's height included.
 */
const HIDDEN_CLASS_NAME = "text-[0px] leading-0";

// On the line's baseline with the words around it. Clipped rather than
// hidden: an inline-block that hides its overflow takes its baseline from
// its bottom edge, which would set its label above the line.
const TOKEN_CLASS_NAME =
  "prompt-address-token inline-block max-w-full overflow-clip text-ellipsis whitespace-nowrap rounded-md bg-muted px-1 align-baseline select-none";

const foldsCache = new WeakMap<EditorState, AddressFold[]>();

/** Every token in the document, in order. */
function addressFolds(state: EditorState, platform: string): AddressFold[] {
  const cached = foldsCache.get(state);
  if (cached) {
    return cached;
  }
  const links = foldedLinks(state).flatMap(({ from, href, to }) => {
    const tidy = tidyLink(href, state.doc.textBetween(from, to));
    return tidy
      ? [
          {
            from,
            href,
            label: tidy.cut ? `${tidy.shown}…` : tidy.shown,
            removeFrom: from,
            removeTo: to,
            title: href,
            to,
          },
        ]
      : [];
  });
  const paths = foldedPaths(state, platform)
    .filter(({ from, to }) =>
      links.every((link) => to <= link.from || link.to <= from),
    )
    .map(({ fileName, from, path, quoted, to }) => ({
      fileName,
      from,
      label: path.shown.split(/[\\/]/u).findLast(Boolean) ?? path.shown,
      removeFrom: quoted ? from - 1 : from,
      removeTo: quoted ? to + 1 : to,
      title: path.shown,
      to,
    }));
  const folds = [...links, ...paths].sort((a, b) => a.from - b.from);
  foldsCache.set(state, folds);
  return folds;
}

const foldsKey = new PluginKey("address-folds");

/**
 * Draws each token over its hidden address, and keeps the caret and a
 * selection's ends out of one: a caret that lands inside goes to the end it
 * was moving toward, and a selection grows to take a token whole.
 */
export const addressFoldsPlugin = (platform: string) =>
  new Plugin({
    appendTransaction: (transactions, previous, state) => {
      if (
        !(state.selection instanceof TextSelection) ||
        !transactions.some((tr) => tr.selectionSet || tr.docChanged)
      ) {
        return null;
      }
      const folds = addressFolds(state, platform);
      const inside = (pos: number) =>
        folds.find((fold) => fold.from < pos && pos < fold.to);
      const { anchor, empty, head } = state.selection;
      let nextAnchor = anchor;
      let nextHead = head;
      if (empty) {
        const fold = inside(head);
        if (!fold) {
          return null;
        }
        const forward =
          transactions.some((tr) => tr.docChanged) ||
          head >= previous.selection.head;
        nextAnchor = nextHead = forward ? fold.to : fold.from;
      } else {
        const forward = head > anchor;
        const anchorFold = inside(anchor);
        const headFold = inside(head);
        if (!anchorFold && !headFold) {
          return null;
        }
        if (anchorFold) {
          nextAnchor = forward ? anchorFold.from : anchorFold.to;
        }
        if (headFold) {
          nextHead = forward ? headFold.to : headFold.from;
        }
      }
      return state.tr.setSelection(
        TextSelection.create(state.doc, nextAnchor, nextHead),
      );
    },
    key: foldsKey,
    props: {
      decorations: (state) => {
        const folds = addressFolds(state, platform);
        if (folds.length === 0) {
          return null;
        }
        return DecorationSet.create(
          state.doc,
          folds.flatMap((fold) => [
            Decoration.inline(fold.from, fold.to, {
              class: HIDDEN_CLASS_NAME,
              "data-folded": "",
            }),
            // After the hidden characters, so a caret at the token's end is
            // drawn after it and one at its start before it.
            Decoration.widget(fold.to, () => tokenOf(fold), {
              ignoreSelection: true,
              key: `address-token:${fold.title}`,
              side: -1,
            }),
          ]),
        );
      },
    },
  });

/**
 * The token a caret stands at one end of, the `end` it names. The caret as
 * the page has it, which can be ahead of the editor's own selection when the
 * key before moved it.
 */
const foldAt = (
  state: EditorState,
  platform: string,
  end: "from" | "to",
  view: EditorView | undefined,
): AddressFold | undefined => {
  const caret = view
    ? caretOnPage(view)
    : (state.selection as TextSelection).$cursor?.pos;
  return caret === undefined
    ? undefined
    : addressFolds(state, platform).find((fold) => fold[end] === caret);
};

const stepOver =
  (platform: string, direction: -1 | 1): Command =>
  (state, dispatch, view) => {
    const fold = foldAt(state, platform, direction < 0 ? "to" : "from", view);
    if (!fold) {
      return false;
    }
    dispatch?.(
      state.tr.setSelection(
        TextSelection.create(state.doc, direction < 0 ? fold.from : fold.to),
      ),
    );
    return true;
  };

const remove =
  (platform: string, direction: -1 | 1): Command =>
  (state, dispatch, view) => {
    const fold = foldAt(state, platform, direction < 0 ? "to" : "from", view);
    if (!fold) {
      return false;
    }
    dispatch?.(
      state.tr.delete(fold.removeFrom, fold.removeTo).scrollIntoView(),
    );
    return true;
  };

/**
 * An arrow key crosses a token in one press, and Backspace or Delete beside
 * one takes it whole. After the path quotes' keys, which step the caret past
 * a quote first, so a quoted path goes with its quotes.
 */
export const addressFoldKeys = (platform: string) =>
  keymap({
    ArrowLeft: stepOver(platform, -1),
    ArrowRight: stepOver(platform, 1),
    Backspace: remove(platform, -1),
    Delete: remove(platform, 1),
    // Deleting a word: Option on a Mac, Control elsewhere.
    "Alt-Backspace": remove(platform, -1),
    "Alt-Delete": remove(platform, 1),
    "Ctrl-Backspace": remove(platform, -1),
    "Ctrl-Delete": remove(platform, 1),
  });

function tokenOf(fold: AddressFold) {
  const token = document.createElement("span");
  token.className = TOKEN_CLASS_NAME;
  token.dataset.addressToken = "";
  token.title = fold.title;
  token.append(
    fold.href === undefined ? pathIconOf(fold.fileName) : siteIcon(fold.href),
    fold.label,
  );
  return token;
}

function pathIconOf(fileName: string | undefined) {
  const slot = document.createElement("span");
  slot.className = "mr-1 inline-block";
  slot.append(glyphOf(fileName));
  return slot;
}
