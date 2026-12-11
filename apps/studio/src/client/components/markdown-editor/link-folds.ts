import { rpcClient } from "@/client/rpc/client";
import { tidyLink, titleLabel } from "@/client/lib/tidy-link";
import { keydownHandler } from "@milkdown/kit/prose/keymap";
import { type Node as PMNode } from "@milkdown/kit/prose/model";
import {
  type Command,
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
} from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

// A link in the Markdown editor written as its own address, drawn short: the
// page's title when the app's browser has opened the page, and the address
// cut to a reading length otherwise, as a reply in a chat draws one. Only
// drawn: the address stays in the file, its characters hidden, so a save, a
// copy and an undo carry it whole. The caret steps over a folded link and
// Backspace takes it whole, as the reply box's tokens do; the link tooltip
// shows the whole address and edits it. Nothing here asks a page for
// anything: a title is one this computer already has in its history.

/** A folded link in the document and what it reads. */
interface LinkFold {
  from: number;
  href: string;
  label: string;
  to: number;
}

const foldsKey = new PluginKey("link-folds");

export function linkFoldsPlugin() {
  // Each address's title in history, null for a page no tab has opened.
  const titles = new Map<string, null | string>();
  const watching = new Map<string, AbortController>();
  const foldsCache = new WeakMap<EditorState, LinkFold[]>();

  /** Every folded link in the document, in order. */
  const linkFolds = (state: EditorState) => {
    const cached = foldsCache.get(state);
    if (cached) {
      return cached;
    }
    const folds = bareLinks(state.doc).flatMap(({ from, href, to }) => {
      const tidy = tidyLink(href, state.doc.textBetween(from, to));
      if (!tidy) {
        return [];
      }
      const title = titles.get(href);
      const label =
        (title ? titleLabel(title, href) : undefined) ??
        (tidy.cut ? `${tidy.shown}…` : tidy.shown);
      return [{ from, href, label, to }];
    });
    foldsCache.set(state, folds);
    return folds;
  };

  const foldAt = (state: EditorState, end: "from" | "to") => {
    const { $cursor } = state.selection as TextSelection;
    return $cursor
      ? linkFolds(state).find((fold) => fold[end] === $cursor.pos)
      : undefined;
  };

  const stepOver =
    (direction: -1 | 1): Command =>
    (state, dispatch) => {
      const fold = foldAt(state, direction < 0 ? "to" : "from");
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
    (direction: -1 | 1): Command =>
    (state, dispatch) => {
      const fold = foldAt(state, direction < 0 ? "to" : "from");
      if (!fold) {
        return false;
      }
      dispatch?.(state.tr.delete(fold.from, fold.to).scrollIntoView());
      return true;
    };

  // An arrow key crosses a folded link in one press, and Backspace or Delete
  // beside one takes it whole, by the word as well (Option on a Mac, Control
  // elsewhere).
  const onKeyDown = keydownHandler({
    ArrowLeft: stepOver(-1),
    ArrowRight: stepOver(1),
    Backspace: remove(-1),
    Delete: remove(1),
    "Alt-Backspace": remove(-1),
    "Alt-Delete": remove(1),
    "Ctrl-Backspace": remove(-1),
    "Ctrl-Delete": remove(1),
  });

  return $prose(
    () =>
      new Plugin({
        key: foldsKey,
        // A caret that lands inside a folded link goes to the end it was
        // moving toward, and a selection grows to take one whole.
        appendTransaction: (transactions, previous, state) => {
          if (
            !(state.selection instanceof TextSelection) ||
            !transactions.some((tr) => tr.selectionSet || tr.docChanged)
          ) {
            return null;
          }
          const folds = linkFolds(state);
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
        props: {
          decorations: (state) => {
            const folds = linkFolds(state);
            if (folds.length === 0) {
              return null;
            }
            const marks = (pos: number) => state.doc.resolve(pos + 1).marks();
            return DecorationSet.create(
              state.doc,
              folds.flatMap((fold) => [
                Decoration.inline(fold.from, fold.to, {
                  class: "md-link-folded",
                }),
                // At the link's start and inside its mark, so the link's
                // tooltip and its Cmd-click find the link under the label.
                Decoration.widget(fold.from, () => labelOf(fold.label), {
                  ignoreSelection: true,
                  key: `link-fold:${fold.href}:${fold.label}`,
                  marks: marks(fold.from),
                  side: 1,
                }),
              ]),
            );
          },
          // Ahead of every plugin's keys, the virtual cursor's among them,
          // which would otherwise take an arrow at a link's edge.
          handleDOMEvents: {
            keydown: (view, event) => {
              if (!onKeyDown(view, event)) {
                return false;
              }
              event.preventDefault();
              return true;
            },
          },
        },
        view(view) {
          /** Follows the history title of each address the document folds. */
          const watch = () => {
            for (const { href } of bareLinks(view.state.doc)) {
              if (watching.has(href)) {
                continue;
              }
              const controller = new AbortController();
              watching.set(href, controller);
              void (async () => {
                try {
                  const events = await rpcClient.history.live.title.call(
                    { url: href },
                    { signal: controller.signal },
                  );
                  for await (const title of events) {
                    titles.set(href, title);
                    if (!view.isDestroyed) {
                      view.dispatch(view.state.tr.setMeta(foldsKey, href));
                    }
                  }
                } catch {
                  // No title leaves the shortened address.
                }
              })();
            }
          };
          watch();
          return {
            destroy() {
              for (const controller of watching.values()) {
                controller.abort();
              }
              watching.clear();
            },
            update(next, prev) {
              if (next.state.doc !== prev.doc) {
                watch();
              }
            },
          };
        },
      }),
  );
}

/** Every link whose words are its own address, by where it is and where it goes. */
function bareLinks(doc: PMNode) {
  const out: { from: number; href: string; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) {
      return;
    }
    const mark = node.marks.find((m) => m.type.name === "link");
    if (!mark) {
      return;
    }
    const href = String(mark.attrs.href ?? "");
    const last = out.at(-1);
    if (last?.to === pos && last.href === href) {
      last.to = pos + node.nodeSize;
      return;
    }
    out.push({ from: pos, href, to: pos + node.nodeSize });
  });
  return out.filter(
    ({ from, href, to }) =>
      tidyLink(href, doc.textBetween(from, to)) !== undefined,
  );
}

function labelOf(label: string) {
  const span = document.createElement("span");
  span.className = "md-link-fold";
  span.textContent = label;
  return span;
}
