import { type CodeLine, codeLinesOf } from "@/shared/code-lines";
import { type Node as ProseMirrorNode } from "prosemirror-model";
import { type EditorState, Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

// Code in the reply box, set off the way the sent message sets it off. Only
// drawn: the backticks and every character between them stay the text they are.

// What a chip stands as in its line, so none reads as backticks.
const CHIP_STAND_IN = "\uFFFC";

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
      run.push(
        child.textBetween(0, child.content.size, undefined, CHIP_STAND_IN),
      );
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

const codeKey = new PluginKey<DecorationSet>("prompt-code");

export const promptCodePlugin = () =>
  new Plugin<DecorationSet>({
    key: codeKey,
    props: {
      decorations: (state) => codeKey.getState(state),
    },
    state: {
      apply: (tr, previous) =>
        tr.docChanged ? codeDecorations(tr.doc) : previous,
      init: (_config, state) => codeDecorations(state.doc),
    },
  });

function codeDecorations(doc: ProseMirrorNode) {
  const lines = codeLinesIn(doc);
  const decorations: Decoration[] = [];
  doc.forEach((child, offset, index) => {
    const line = lines[index];
    if (line) {
      decorations.push(
        Decoration.node(offset, offset + child.nodeSize, {
          class: line.isFence
            ? "message-code message-code-fence"
            : "message-code",
          ...(line.isFirst && { "data-code-first": "" }),
          ...(line.isLast && { "data-code-last": "" }),
          spellcheck: "false",
        }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}
