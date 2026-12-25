import { z } from "zod";

/** How much of what is selected goes with a message. */
const SELECTION_MAX = 2000;

/**
 * Runs in a frame of the page: what is selected and where the cursor is. The
 * focused text field is described by what any page says about itself (its role
 * or tag, its label or placeholder, and the words around the caret when it
 * holds text), never by knowing the site. A focused element that takes no
 * typing describes nothing, and neither does a field of type password or one
 * whose `autocomplete` names a password, as a site's Show password leaves it.
 * A frame whose cursor is in a frame below it describes nothing, since that
 * frame describes its own.
 */
export const READ_PAGE_WORDS = `(() => {
  const fold = (words) => String(words ?? "").replace(/\\s+/g, " ").trim();
  const describeFocus = () => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return "";
    if (el.tagName === "IFRAME" || el.tagName === "FRAME") return "";
    // A control inside an editor is editable content too, and keeps its own type.
    const isEditor =
      el.isContentEditable && !el.matches("button, input, select, textarea");
    const isTextField =
      isEditor || /^(email|number|search|tel|text|textarea|url)$/.test(el.type);
    const isPassword = /(current|new)-password/i.test(el.getAttribute("autocomplete"));
    if (!isTextField || isPassword) return "";
    const kind =
      el.getAttribute("role") ||
      (isEditor ? "editor" : el.tagName.toLowerCase());
    const label = fold(
      el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        el.getAttribute("title") ||
        el.getAttribute("name") ||
        (el.labels && el.labels[0] && el.labels[0].innerText) ||
        "",
    );
    let around = "";
    const selection = window.getSelection();
    if (isEditor && selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const block = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
      around = fold(block && block.innerText).slice(0, 160);
    } else if ("value" in el && typeof el.value === "string") {
      around = fold(el.value).slice(0, 160);
    }
    return (
      "the " + kind + (label ? ' "' + label.slice(0, 80) + '"' : "") +
      (around
        ? ", at the line \u201C" + around + "\u201D"
        : isEditor && fold(el.innerText) ? "" : ", which is empty")
    );
  };
  return {
    focus: describeFocus(),
    selection: String(window.getSelection() ?? ""),
  };
})()`;

const PageWordsSchema = z.object({
  focus: z.string(),
  selection: z.string(),
});

/** What a script read in one frame of a page (`READ_PAGE_WORDS` here), and which frame that is. */
export interface FrameRead {
  /** The frame the keyboard is in, of the page's frames. */
  focused: boolean;
  /** The page's own frame, not one embedded in it. */
  main: boolean;
  origin: string;
  raw: unknown;
}

/** What a message can refer to on the page: the selection and the text field the cursor is in. */
export interface PageWords {
  focus?: string;
  selection?: string;
}

/**
 * The selection and the cursor's text field of a page from what each of its
 * frames read: the frame with the keyboard first, then the page's own, then
 * the rest in order. A field in a frame below the main one says which
 * site's frame it is in.
 */
export function pageWordsOfFrames(frames: readonly FrameRead[]): PageWords {
  const read = [
    ...frames.filter((frame) => frame.focused),
    ...frames.filter((frame) => !frame.focused && frame.main),
    ...frames.filter((frame) => !frame.focused && !frame.main),
  ].flatMap((frame) => {
    const parsed = PageWordsSchema.safeParse(frame.raw);
    return parsed.success ? [{ ...frame, ...parsed.data }] : [];
  });
  const selection = read
    .map((frame) => frame.selection.trim())
    .find(Boolean)
    ?.slice(0, SELECTION_MAX);
  const focused = read.find((frame) => frame.focus);
  const focus =
    focused && !focused.main
      ? `${focused.focus} in a frame from ${hostOf(focused.origin)}`
      : focused?.focus;
  return {
    ...(focus ? { focus } : {}),
    ...(selection ? { selection } : {}),
  };
}

/** An origin's host, or the origin itself when it has none. */
function hostOf(origin: string): string {
  return URL.parse(origin)?.host || origin;
}
