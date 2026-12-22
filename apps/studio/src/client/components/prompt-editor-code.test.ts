import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { EditorState, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";

import { withAddresses } from "./prompt-editor-addresses";
import { codeLinesIn } from "./prompt-editor-code";
import { linkAtCaret, promptLinksPlugin } from "./prompt-editor-links";
import { continueList, indentListItem } from "./prompt-editor-lists";
import {
  promptDocFromPastedText,
  promptDocFromText,
  promptSchema,
  promptTextFromDoc,
} from "./prompt-editor-model";
import { slashMenuOf, slashMenuPlugin } from "./slash-menu";

const inCode = (line: string) => `Run this:\n\`\`\`\n${line}\n\`\`\``;

/** The box with the caret at the end of its third line, the one in the code. */
function caretInCode(line: string) {
  const doc = promptDocFromText(inCode(line));
  const end =
    doc.child(0).nodeSize + doc.child(1).nodeSize + doc.child(2).nodeSize - 1;
  return EditorState.create({
    doc,
    plugins: [promptLinksPlugin(), slashMenuPlugin()],
    schema: promptSchema,
    selection: TextSelection.create(doc, end),
  });
}

const typed = (state: EditorState, text: string) =>
  state.apply(state.tr.insertText(text));

describe("code in the box", () => {
  it.each([
    ["a quoted path", 'CDLL("/usr/lib/libproc.dylib")'],
    ["an address", "curl https://example.com/a"],
    ["a Markdown link", "[docs](https://example.com)"],
    ["an app's link", "[Gmail](instrument://app/gmail)"],
    ["a skill's name", "/release now"],
  ])("leaves %s as the characters it is", (_case, line) => {
    const value = inCode(line);
    const skills = [{ aliases: [], id: "release", qualifiedName: "release" }];
    for (const words of [
      promptDocFromText(value),
      promptDocFromPastedText(value, skills),
    ]) {
      const doc = withAddresses(words, "darwin");
      expect(doc.child(2).childCount).toBe(1);
      expect(doc.child(2).textContent).toBe(line);
      expect(doc.child(2).firstChild?.marks).toEqual([]);
      expect(promptTextFromDoc(doc)).toBe(value);
    }
  });

  it("keeps a quote's mark and the blank line above it", () => {
    const value = "```\na\n\n> b\n\nc\n```";
    const doc = promptDocFromText(value);
    expect(doc.childCount).toBe(7);
    expect(promptTextFromDoc(doc)).toBe(value);
  });

  it("does not continue or indent a line that starts like a list", () => {
    const state = caretInCode("- name: build");
    expect(continueList(state)).toBe(false);
    expect(indentListItem(1)(state)).toBe(false);
  });

  it("draws no link", () => {
    const state = caretInCode("https://example.com");
    expect(linkAtCaret(state)).toBeUndefined();
  });

  it.each(["/", "@"])("opens no menu for a typed %s", (key) => {
    expect(slashMenuOf(typed(caretInCode("ls "), key)).menu).toBeNull();
  });

  it("does not let a paste's own backticks open or close it", () => {
    const paste = pastedTextToken("```\nodd");
    const doc = promptDocFromText(`\`\`\`\n${paste}\nls\n\`\`\`\nafter`);
    expect(codeLinesIn(doc).map((line) => line !== undefined)).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it("does not start at a paste's backticks", () => {
    const doc = promptDocFromText(
      `${pastedTextToken("```\nodd")}\n[docs](https://example.com)`,
    );
    expect(codeLinesIn(doc)).toEqual([undefined, undefined]);
    expect(doc.child(1).textContent).toBe("docs");
  });
});
