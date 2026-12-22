import { colorCode, loadGrammars } from "@/client/lib/message-code-colors";
import { type CodeLine, codeLinesOf } from "@/shared/code-lines";
import { type LanguageDescription } from "@codemirror/language";
import { type Node as ProseMirrorNode } from "prosemirror-model";
import { type EditorState, Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

// Code in the reply box, set off the way the sent message sets it off. Only
// drawn: the backticks and every character between them stay the text they are.

// What a chip stands as in its line, so none reads as backticks.
const CHIP_STAND_IN = "\uFFFC";

/** A line's words, each chip in it one character, as it is in the document. */
const lineWords = (line: ProseMirrorNode) =>
  line.textBetween(0, line.content.size, undefined, CHIP_STAND_IN);

const codeLinesByDoc = new WeakMap<ProseMirrorNode, (CodeLine | undefined)[]>();

/**
 * For each child of the document, its place in a block of code. A quote's
 * card ends one, as it does in the sent message.
 */
export function codeLinesIn(doc: ProseMirrorNode): (CodeLine | undefined)[] {
  const known = codeLinesByDoc.get(doc);
  if (known) {
    return known;
  }
  const found: (CodeLine | undefined)[] = [];
  let run: string[] = [];
  const endRun = () => {
    found.push(...codeLinesOf(run));
    run = [];
  };
  doc.forEach((child) => {
    if (child.type.name === "paragraph") {
      run.push(lineWords(child));
    } else {
      endRun();
      found.push(undefined);
    }
  });
  endRun();
  codeLinesByDoc.set(doc, found);
  return found;
}

/** Whether the selection starts among code, past the backticks that open it. */
export function isInCode(state: EditorState): boolean {
  const { $from } = state.selection;
  const line = codeLinesIn(state.doc)[$from.index(0)];
  return line !== undefined && !line.isFence;
}

interface CodeState {
  drawn: DecorationSet;
  /** The grammars its code is plain for want of. */
  toLoad: LanguageDescription[];
}

const codeKey = new PluginKey<CodeState>("prompt-code");

export const promptCodePlugin = () =>
  new Plugin<CodeState>({
    key: codeKey,
    props: {
      decorations: (state) => codeKey.getState(state)?.drawn,
    },
    state: {
      apply: (tr, previous) =>
        tr.docChanged || tr.getMeta(codeKey) === "loaded"
          ? drawCode(tr.doc)
          : previous,
      init: (_config, state) => drawCode(state.doc),
    },
    view: (view) => {
      const asked = new Set<string>();
      const load = () => {
        const grammars = (codeKey.getState(view.state)?.toLoad ?? []).filter(
          ({ name }) => !asked.has(name),
        );
        if (grammars.length === 0) {
          return;
        }
        for (const { name } of grammars) {
          asked.add(name);
        }
        loadGrammars(grammars, () => {
          if (!view.isDestroyed) {
            view.dispatch(view.state.tr.setMeta(codeKey, "loaded"));
          }
        });
      };
      load();
      return {
        update: (_view, previous) => {
          if (previous.doc !== view.state.doc) {
            load();
          }
        },
      };
    },
  });

function drawCode(doc: ProseMirrorNode): CodeState {
  const lines = codeLinesIn(doc);
  if (!lines.some(Boolean)) {
    return { drawn: DecorationSet.empty, toLoad: [] };
  }
  const words: string[] = [];
  doc.forEach((child) => {
    words.push(lineWords(child));
  });
  const { colored, toLoad } = colorCode(words, lines);
  const decorations: Decoration[] = [];
  doc.forEach((child, offset, index) => {
    const line = lines[index];
    if (!line) {
      return;
    }
    const colors = colored[index];
    decorations.push(
      Decoration.node(offset, offset + child.nodeSize, {
        class: line.isFence
          ? "message-code message-code-fence"
          : "message-code",
        ...(line.isFirst && { "data-code-first": "" }),
        ...(line.isLast && { "data-code-last": "" }),
        ...(colors && { "data-language": colors.language }),
        spellcheck: "false",
      }),
      // A line's words start inside its paragraph, past its opening.
      ...(colors?.tokens ?? []).map(({ classes, from, to }) =>
        Decoration.inline(offset + 1 + from, offset + 1 + to, {
          class: classes,
        }),
      ),
    );
  });
  return { drawn: DecorationSet.create(doc, decorations), toLoad };
}
