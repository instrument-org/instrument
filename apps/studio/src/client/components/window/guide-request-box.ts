import { type PromptEditorRef } from "@/client/components/prompt-editor";

/** The request a guide last wrote into each box, by the box's key: words there that are not it are the person's own. */
const written = new Map<string, string>();

/**
 * Writes a guide's request into a box in place of what the box has, with
 * the keyboard in it after, shown from its first word. A request the box
 * already has (`isAgain`) is left as the person has it, and the box lit
 * again. Answers the words of
 * the person's own the request took the place of, to offer back: none for
 * an empty box, or for one that had the last request written there
 * unchanged.
 */
export function writeRequest(
  editor: Pick<
    PromptEditorRef,
    "flash" | "focus" | "getValue" | "handOver" | "scrollToStart"
  >,
  box: string,
  { isAgain, words }: { isAgain: boolean; words: string },
): string | undefined {
  if (isAgain) {
    editor.flash();
    editor.focus();
    editor.scrollToStart();
    return undefined;
  }
  const previous = editor.getValue();
  editor.handOver(words);
  editor.focus();
  const wasTheirs = previous.trim() !== "" && previous !== written.get(box);
  // As the editor has it: it writes some words back its own way.
  written.set(box, editor.getValue());
  return wasTheirs ? previous : undefined;
}

/**
 * Calls `onBack` once the words a request took the place of are the box's
 * again, as an undo in the box leaves them, so an offer to put them back
 * can go. Answers a way to stop watching.
 */
export function whenPutBack(
  words: { read: () => string; watch: (listener: () => void) => () => void },
  replaced: string,
  onBack: () => void,
): () => void {
  // `watch` may call the listener before it answers its stop.
  const watching: { isOver: boolean; stop?: () => void } = { isOver: false };
  const end = () => {
    watching.isOver = true;
    watching.stop?.();
  };
  const stop = words.watch(() => {
    if (!watching.isOver && words.read() === replaced) {
      end();
      onBack();
    }
  });
  watching.stop = stop;
  if (watching.isOver) {
    stop();
  }
  return end;
}
