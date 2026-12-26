import { fireEvent } from "@testing-library/react";
import {
  act,
  Activity,
  type ComponentProps,
  createRef,
  type ReactElement,
  type RefObject,
} from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Relative, not `@/tests/render`: oxlint's type-aware pass does not resolve the
// alias to this module and every access downstream then reads as an error type.
import { renderWithProviders } from "../../tests/render";
import { PromptEditor, type PromptEditorRef } from "./prompt-editor";
import { promptDocFromText } from "./prompt-editor-model";
import { pathDecorations } from "./prompt-editor-paths";
import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { WRITE_IN_MS } from "./prompt-editor-write-in";

// The window's apps by slug, which a chip draws its icon and name from.
const appsBySlug = vi.hoisted(() => ({
  current: new Map<string, { icon?: string; name: string; site?: string }>(),
}));
vi.mock("./window/apps-by-slug", () => ({
  namesService: () => false,
  useAppsBySlug: () => appsBySlug.current,
}));

const noop = () => {
  // Nothing to do: these tests assert on onChange, not on submit or paste.
};

const editorProps = {
  // The box the editor's menu is placed against. Nothing here opens it, and
  // jsdom has no layout to measure against anyway.
  bounds: null,
  disabled: false,
  onPaste: () => false,
  onSubmit: noop,
  skills: [] as ComponentProps<typeof PromptEditor>["skills"],
};

interface RenderedEditor {
  onChange: ReturnType<typeof vi.fn>;
  ref: RefObject<null | PromptEditorRef>;
  rerender: (ui: ReactElement) => void;
  text: () => null | string;
}

function renderEditor({
  autoFocus = false,
  defaultValue = "",
}: { autoFocus?: boolean; defaultValue?: string } = {}): RenderedEditor {
  const onChange = vi.fn();
  const ref = createRef<PromptEditorRef>();
  const { container, rerender } = renderWithProviders(
    <PromptEditor
      apps={[]}
      {...editorProps}
      autoFocus={autoFocus}
      defaultValue={defaultValue}
      onChange={onChange}
      ref={ref}
    />,
  );

  return {
    onChange,
    ref,
    rerender,
    text: () => container.querySelector(".prompt-editor")?.textContent ?? null,
  };
}

describe("PromptEditor", () => {
  it("renders the value it starts with", () => {
    expect(renderEditor({ defaultValue: "a draft" }).text()).toBe("a draft");
  });

  // The document is ProseMirror's, and a prop cannot take it back: a re-render
  // carrying different text is the mirror catching up with an edit, not an
  // instruction to replace what the user is typing.
  it("ignores a changed defaultValue", () => {
    const { rerender, text } = renderEditor({ defaultValue: "first" });
    expect(text()).toBe("first");

    rerender(
      <PromptEditor
        apps={[]}
        {...editorProps}
        autoFocus={false}
        defaultValue="second"
        onChange={noop}
      />,
    );
    expect(text()).toBe("first");
  });

  it("takes an external write through the handle", () => {
    const { onChange, ref, text } = renderEditor({ defaultValue: "first" });

    act(() => {
      ref.current?.setValue("second");
    });

    expect(text()).toBe("second");
    // Anything mirroring the text hears about a write it did not make.
    expect(onChange).toHaveBeenLastCalledWith("second");
  });

  it("clears through the handle", () => {
    const { onChange, ref, text } = renderEditor({ defaultValue: "a draft" });

    act(() => {
      ref.current?.clear();
    });

    expect(text()).toBe("");
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  // The task page keeps the composer inside a hidden `<Activity>` while the
  // file list is showing, and hiding one runs every effect's cleanup: the
  // ProseMirror view is destroyed and built again on the way back. What it is
  // built from has to be the text as it stands, not the text this component
  // first mounted with, because "add to chat" can land in the draft while the
  // file list is the thing on screen.
  it("comes back from being hidden with the current value", () => {
    const Host = ({
      mode,
      value,
    }: {
      mode: "hidden" | "visible";
      value: string;
    }) => (
      <Activity mode={mode}>
        <PromptEditor
          apps={[]}
          {...editorProps}
          autoFocus={false}
          defaultValue={value}
          onChange={noop}
        />
      </Activity>
    );
    const { container, rerender } = renderWithProviders(
      <Host mode="visible" value="first" />,
    );
    const text = () =>
      container.querySelector(".prompt-editor")?.textContent ?? null;
    expect(text()).toBe("first");

    rerender(<Host mode="hidden" value="first" />);
    rerender(<Host mode="hidden" value="second" />);
    rerender(<Host mode="visible" value="second" />);

    expect(text()).toBe("second");
  });

  it("reads its document back", () => {
    const { ref } = renderEditor({ defaultValue: "a draft" });

    expect(ref.current?.getValue()).toBe("a draft");
  });

  // The composer starts empty while the stored draft is still loading in, so
  // anything that reports the document before the user has touched it announces
  // that empty document as the draft and overwrites what was saved. Caret
  // movement dispatches a transaction like an edit does, which is how this got
  // out once already.
  //
  // In the app the caret is moved by focus, not by this method. jsdom does not
  // deliver `selectionchange`, so ProseMirror never sees a focus-driven
  // selection here and a test written that way would pass with or without the
  // guard. This drives the same transaction directly instead.
  it("does not report a change when only the caret moves", () => {
    const { onChange, ref } = renderEditor({ defaultValue: "kept" });

    act(() => {
      ref.current?.moveCaretToEnd();
    });

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("words handed over to the box", () => {
  const REQUEST = "> Compare pricing · Step 2\n\nMake the table for ten";

  function renderInBox(defaultValue: string) {
    const onChange = vi.fn();
    const ref = createRef<PromptEditorRef>();
    const { container } = renderWithProviders(
      <div data-slot="composer-frame">
        <PromptEditor
          apps={[]}
          {...editorProps}
          autoFocus={false}
          defaultValue={defaultValue}
          onChange={onChange}
          ref={ref}
        />
      </div>,
    );
    const editor = container.querySelector<HTMLElement>(".prompt-editor");
    const box = container.querySelector<HTMLElement>(
      '[data-slot="composer-frame"]',
    );
    if (!editor || !box) {
      throw new Error("The editor was not drawn in its box");
    }
    return {
      box,
      editor,
      onChange,
      ref,
      writingIn: () => container.querySelectorAll(".write-in-word").length,
    };
  }

  it("take the place of what was written, write in a word at a time, and light the box", () => {
    vi.useFakeTimers();
    try {
      const { box, editor, onChange, ref, writingIn } =
        renderInBox("my own words");
      act(() => {
        ref.current?.handOver(REQUEST);
      });

      expect(onChange).toHaveBeenLastCalledWith(REQUEST);
      // The quote, then each of the five words under it.
      expect(writingIn()).toBe(6);
      expect(editor.classList.contains("write-in")).toBe(true);
      expect(box.hasAttribute("data-box-flash")).toBe(true);

      act(() => {
        vi.advanceTimersByTime(WRITE_IN_MS);
      });
      expect(writingIn()).toBe(0);
      expect(editor.classList.contains("write-in")).toBe(false);
      expect(ref.current?.getValue()).toBe(REQUEST);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stand as they are from the person's first edit", () => {
    const { ref, writingIn } = renderInBox("");
    act(() => {
      ref.current?.handOver(REQUEST);
    });
    act(() => {
      ref.current?.insertText("please");
    });
    expect(writingIn()).toBe(0);
  });

  it("are one edit, which undo takes back to what the person had", () => {
    const { editor, onChange, ref } = renderInBox("");
    act(() => {
      ref.current?.insertText("my own words");
    });
    act(() => {
      ref.current?.handOver(REQUEST);
    });
    act(() => {
      fireEvent.keyDown(editor, { ctrlKey: true, key: "z" });
    });
    expect(onChange).toHaveBeenLastCalledWith("my own words ");
  });

  it("the box already has write in with no edit for undo to take back", () => {
    const { editor, ref, writingIn } = renderInBox("");
    act(() => {
      ref.current?.insertText("my own words");
    });
    act(() => {
      ref.current?.handOver("my own words ");
    });
    expect(writingIn()).toBe(3);
    act(() => {
      fireEvent.keyDown(editor, { ctrlKey: true, key: "z" });
    });
    expect(ref.current?.getValue()).toBe("");
  });

  it("are left alone when only the light is asked for", () => {
    const { box, onChange, ref, writingIn } = renderInBox(REQUEST);
    act(() => {
      ref.current?.flash();
    });
    expect(box.hasAttribute("data-box-flash")).toBe(true);
    expect(writingIn()).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("PromptEditor app chips", () => {
  const paper = { name: "Paper", site: "https://paper.design" };
  const draft = "What can you do with [Paper](instrument://app/paper) for me?";
  const chipIcon = (container: HTMLElement) =>
    container.querySelector(
      '[data-app="paper"] [role="img"], [data-app="paper"] img',
    );
  const renderDraft = (defaultValue: string) =>
    renderWithProviders(
      <PromptEditor
        // The slash menu's apps: what a chip draws comes from the window's
        // lookup instead, so a directory app not yet connected has its face.
        apps={[]}
        {...editorProps}
        autoFocus={false}
        defaultValue={defaultValue}
        onChange={noop}
      />,
    );

  it("draws the icon of an app the menu does not offer", () => {
    appsBySlug.current = new Map([["paper", paper]]);
    expect(chipIcon(renderDraft(draft).container)).not.toBeNull();
  });

  it("draws a local app's initial rather than the generic mark", () => {
    appsBySlug.current = new Map([["drafts", { name: "Drafts" }]]);
    const { container } = renderDraft("Ask [Drafts](instrument://app/drafts)");
    expect(
      container.querySelector('[data-app="drafts"] [role="img"]'),
    ).not.toBeNull();
  });
});

describe("the placeholder after chips", () => {
  const APP_CHIP = "[Paper](instrument://app/paper)";
  const placeholderAt = (defaultValue: string, prefilled?: string[]) =>
    renderWithProviders(
      <PromptEditor
        apps={[]}
        {...editorProps}
        autoFocus={false}
        defaultValue={defaultValue}
        onChange={noop}
        placeholder="Talk to Instrument"
        prefilled={prefilled}
      />,
    )
      .container.querySelector(".prompt-editor")
      ?.getAttribute("data-placeholder-at");

  it("follows a chip the app put in the box", () => {
    expect(placeholderAt(`${APP_CHIP} `, [APP_CHIP])).toBe("after-chips");
  });

  it("is gone after a chip the person put in, alone or beside the app's", () => {
    expect(placeholderAt(`${APP_CHIP} `)).toBeNull();
    expect(
      placeholderAt(`${APP_CHIP} [Notes](instrument://app/notes) `, [APP_CHIP]),
    ).toBeNull();
  });

  it("is gone once a long paste is in the box", () => {
    expect(
      placeholderAt(pastedTextToken("a long paste\n".repeat(40))),
    ).toBeNull();
  });
});

describe("dictating into the box", () => {
  beforeAll(() => {
    // jsdom has none, and the box follows the words heard with it.
    Element.prototype.scrollIntoView = noop;
  });

  function dictatedBox(defaultValue: string) {
    const ref = createRef<PromptEditorRef>();
    const onChange = vi.fn();
    const box = (dictating: boolean, settled = "") => (
      <PromptEditor
        apps={[]}
        {...editorProps}
        autoFocus={false}
        defaultValue={defaultValue}
        dictating={dictating}
        dictatingWords={dictating ? { interim: "", settled } : undefined}
        onChange={onChange}
        placeholder="Talk to Instrument"
        prefilled={["[Paper](instrument://app/paper)"]}
        ref={ref}
      />
    );
    const { container, rerender } = renderWithProviders(box(false));
    const element = container.querySelector(".prompt-editor");
    if (!element || !ref.current) {
      throw new Error("no editor");
    }
    return {
      editor: ref.current,
      element,
      onChange,
      show: (dictating: boolean, settled?: string) => {
        rerender(box(dictating, settled));
      },
    };
  }

  it.each([
    { at: "start", value: "" },
    { at: "after-chips", value: "[Paper](instrument://app/paper) " },
  ])("puts the placeholder at $at away for the take", ({ at, value }) => {
    const { element, show } = dictatedBox(value);
    expect(element.getAttribute("data-placeholder-at")).toBe(at);
    show(true);
    expect(element.getAttribute("data-placeholder-at")).toBeNull();
    show(false);
    expect(element.getAttribute("data-placeholder-at")).toBe(at);
  });

  it("swaps the words heard for the ones landed, never showing both", () => {
    const { editor, element, show } = dictatedBox("");
    show(true, "Book a table");
    // The box still says it is dictating as the words land.
    editor.appendDictation("Book a table");
    expect(element.textContent).toBe("Book a table");
  });

  it("starts from the person's words, without the rest of an address", () => {
    const { editor, onChange, show } = dictatedBox("git");
    expect(editor.completeAhead("hub.com")).toBe(true);
    show(true);
    expect(onChange).toHaveBeenLastCalledWith("git");
  });
});

describe("pathDecorations", () => {
  it("tints the words of each path, on every line and past a skill", () => {
    const doc = promptDocFromText(
      "Use [$release](skill:release) on /Users/casey/app.ts\nand ~/Projects/site/ too",
    );
    const tinted = pathDecorations(doc, "darwin")
      .find()
      .filter((decoration) => decoration.from !== decoration.to)
      .map((decoration) =>
        doc.textBetween(decoration.from, decoration.to, "\n", "#"),
      );
    expect(tinted).toMatchInlineSnapshot(`
      [
        "/Users/casey/app.ts",
        "~/Projects/site/",
      ]
    `);
  });
});
