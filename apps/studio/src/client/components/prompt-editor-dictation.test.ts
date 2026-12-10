import { EditorState, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";

import { dictationKey, dictationPlugin } from "./prompt-editor-dictation";
import { promptDocFromText, promptSchema } from "./prompt-editor-model";

const plugin = dictationPlugin();

const caretHidden = (state: EditorState) =>
  typeof plugin.props.attributes === "function" &&
  plugin.props.attributes(state).class === "dictation-caret-hidden";

const meta = (
  state: EditorState,
  value: { dictating: boolean; words?: { interim: string; settled: string } },
) => state.apply(state.tr.setMeta(dictationKey, value));

describe("the caret while dictating", () => {
  it("hides until the person moves it, and again on the next take", () => {
    const doc = promptDocFromText("Draft this");
    let state = EditorState.create({
      doc,
      plugins: [plugin],
      schema: promptSchema,
    });
    expect(caretHidden(state)).toBe(false);

    state = meta(state, { dictating: true });
    expect(caretHidden(state)).toBe(true);

    // Words heard so far come as the take's own meta.
    state = meta(state, {
      dictating: true,
      words: { interim: "more", settled: "" },
    });
    expect(caretHidden(state)).toBe(true);

    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 3)),
    );
    expect(caretHidden(state)).toBe(false);

    state = meta(state, { dictating: false });
    state = meta(state, { dictating: true });
    expect(caretHidden(state)).toBe(true);
  });
});
