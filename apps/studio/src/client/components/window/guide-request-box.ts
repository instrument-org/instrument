import { type PromptEditorRef } from "@/client/components/prompt-editor";

/** The request a guide last wrote into each box, by the box's key: words there that are not it are the person's own. */
const written = new Map<string, string>();

/**
 * Writes a guide's request into a box in place of what the box has, with
 * the keyboard in it after. A request the box already has (`isAgain`) is
 * left as the person has it, and the box lit again. Answers the words of
 * the person's own the request took the place of, to offer back: none for
 * an empty box, or for one that had the last request written there
 * unchanged.
 */
export function writeRequest(
  editor: Pick<PromptEditorRef, "flash" | "focus" | "getValue" | "handOver">,
  box: string,
  { isAgain, words }: { isAgain: boolean; words: string },
): string | undefined {
  if (isAgain) {
    editor.flash();
    editor.focus();
    return undefined;
  }
  const previous = editor.getValue();
  editor.handOver(words);
  editor.focus();
  const wasTheirs = previous.trim() !== "" && previous !== written.get(box);
  written.set(box, words);
  return wasTheirs ? previous : undefined;
}
