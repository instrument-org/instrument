import {
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
} from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

import { dictationKey } from "./prompt-editor-dictation";

/** Whether the box shows its resting caret (`restingCaretPlugin`). */
export const restingCaretKey = new PluginKey<boolean>("resting-caret");

/**
 * Where a letter typed outside the box goes in: after any words left
 * selected, which are not the letter's to replace.
 */
export const typedSelection = ({ selection }: EditorState) =>
  selection.empty ? selection : TextSelection.near(selection.$to, -1);

/**
 * A still caret where the next letter goes in, while the box does not have
 * the keyboard and a letter typed would go to it (`type-to-compose.ts`). It
 * does not blink, since Space and the arrow keys still belong to the
 * transcript. The box's own caret takes over once it has the keyboard.
 */
export const restingCaretPlugin = () =>
  new Plugin<boolean>({
    key: restingCaretKey,
    props: {
      decorations: (state) => {
        if (
          !restingCaretKey.getState(state) ||
          // The mark where dictated words land stands for the caret.
          dictationKey.getState(state)?.dictating
        ) {
          return DecorationSet.empty;
        }
        // An empty box still shows its placeholder (`globals.css`).
        const isEmpty = state.doc.content.size <= 2;
        return DecorationSet.create(state.doc, [
          Decoration.widget(typedSelection(state).to, () => caretOf(isEmpty), {
            ignoreSelection: true,
            key: `resting-caret:${isEmpty ? "empty" : "words"}`,
          }),
        ]);
      },
    },
    state: {
      apply: (tr, shown) =>
        (tr.getMeta(restingCaretKey) as boolean | undefined) ?? shown,
      init: () => false,
    },
  });

function caretOf(isEmpty: boolean) {
  const caret = document.createElement("span");
  caret.className = "resting-caret";
  caret.setAttribute("aria-hidden", "true");
  caret.toggleAttribute("data-empty", isEmpty);
  return caret;
}
