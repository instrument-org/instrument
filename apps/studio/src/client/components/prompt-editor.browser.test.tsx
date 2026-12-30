import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
// The scroll fade is a real stylesheet rule driven by a real scroll timeline,
// so this file needs the app's CSS rather than bare markup.
import { pastedTextToken } from "@instrument-org/shared/pasted-text";
import { PaperclipIcon } from "@phosphor-icons/react/Paperclip";
import {
  type ComponentProps,
  createRef,
  type RefObject,
  useState,
} from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-react";
import { page, userEvent } from "vitest/browser";

import { WindowContext } from "@/client/components/window/context";
import { TooltipProvider } from "@/client/components/ui/tooltip";
import { renderInBrowser } from "@/tests/render-browser";

import { PromptEditor, type PromptEditorRef } from "./prompt-editor";

vi.mock("@/client/components/window/projects-by-id", () => ({
  useProjectsById: () => new Map(),
}));

vi.mock("@/client/components/skill-mention", () => ({
  SkillMentionByName: ({ name }: { name: string }) => <span>/{name}</span>,
}));

// What jsdom cannot observe: a real caret, a real selection, and text that
// arrives by being typed rather than by being handed in as a prop. Everything
// here needs a browser to mean anything; anything that does not belongs in
// `prompt-editor.test.tsx`, which is far cheaper to run.

const noop = () => {
  // Nothing to do: these tests assert on the document, not on submit or paste.
};

const editorProps = {
  commands: [] as NonNullable<ComponentProps<typeof PromptEditor>["commands"]>,
  disabled: false,
  onPaste: () => false,
  onSubmit: noop,
  skills: [] as ComponentProps<typeof PromptEditor>["skills"],
};

// The editor fills the column it is given, so the height it has to work within
// belongs to the host -- here a stand-in for the composer's box, which is also
// the box a typed slash opens its menu against. The box is state rather than a
// ref because the editor measures it from a layout effect, which runs before a
// ref on it would have been attached.
function EditorHost({
  commands,
  defaultValue,
  disabled = false,
  editorRef,
  onChange,
  skills,
}: {
  commands: NonNullable<ComponentProps<typeof PromptEditor>["commands"]>;
  defaultValue: string;
  disabled?: boolean;
  editorRef: RefObject<null | PromptEditorRef>;
  onChange: () => void;
  skills: ComponentProps<typeof PromptEditor>["skills"];
}) {
  const [bounds, setBounds] = useState<HTMLDivElement | null>(null);

  return (
    <div
      data-composer=""
      ref={setBounds}
      style={{ display: "flex", flexDirection: "column", height: 200 }}
    >
      <PromptEditor
        apps={[]}
        {...editorProps}
        autoFocus
        bounds={bounds}
        commands={commands}
        defaultValue={defaultValue}
        disabled={disabled}
        onChange={onChange}
        ref={editorRef}
        skills={skills}
      />
    </div>
  );
}

const command = (name: string, onSelect = noop) =>
  ({
    aliases: [name],
    description: `Run ${name}`,
    icon: PaperclipIcon,
    id: name,
    onSelect,
  }) satisfies NonNullable<
    ComponentProps<typeof PromptEditor>["commands"]
  >[number];

const ffmpegSkill = {
  aliases: ["instrument:ffmpeg"],
  description: "Edit video and audio with FFmpeg",
  id: "instrument:ffmpeg",
  name: "ffmpeg",
  path: "/skills/ffmpeg",
  qualifiedName: "ffmpeg",
  source: "instrument",
  title: "FFmpeg",
} satisfies ComponentProps<typeof PromptEditor>["skills"][number];

function renderEditor(
  defaultValue = "",
  skills = editorProps.skills,
  commands = editorProps.commands,
) {
  const onChange = vi.fn();
  const ref = createRef<PromptEditorRef>();
  // `render` reports a thenable so it can be awaited; nothing here needs to.
  // A query client for the link opener an address in the box brings up.
  void render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <EditorHost
          commands={commands}
          defaultValue={defaultValue}
          editorRef={ref}
          onChange={onChange}
          skills={skills}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return { onChange, ref };
}

// The editor is a contenteditable div, which carries no implicit role, so it is
// found by the label ProseMirror puts on it rather than by role.
const editor = () => page.getByLabelText("Prompt");

async function pasteText(text: string) {
  await userEvent.click(editor());
  const target = document.querySelector<HTMLElement>('[aria-label="Prompt"]');
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  clipboardData.setData("text/html", `<p>${text}</p>`);
  target?.dispatchEvent(
    new ClipboardEvent("paste", { bubbles: true, clipboardData }),
  );
}

// Undo takes back one step at a time, and ProseMirror's history starts a new
// step after a 500 ms pause by `Date.now()`. A busy runner can hold one key
// back that long, splitting a typed word in two, so a test that undoes typing
// stops the clock: its keys land as a quick typist's do.
function typeWithoutPauses() {
  vi.useFakeTimers({ toFake: ["Date"] });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("PromptEditor in a browser", () => {
  it("reports what was typed", async () => {
    const { onChange } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("hello");

    await expect.element(editor()).toHaveTextContent("hello");
    expect(onChange).toHaveBeenLastCalledWith("hello");
  });

  // The regression that emptied stored drafts: the composer mounts empty while
  // the saved draft is still loading, and anything reporting the document
  // before the user touches it overwrites what was saved. Focus is what moved
  // the caret in the app, and it is exactly the step jsdom cannot reproduce,
  // because it never delivers `selectionchange`.
  it("reports nothing when focus alone places the caret", async () => {
    const { onChange } = renderEditor("a stored draft");

    await userEvent.click(editor());

    await expect.element(editor()).toHaveTextContent("a stored draft");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps typing where the caret is rather than at the end", async () => {
    const { onChange } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("ac");
    await userEvent.keyboard("{ArrowLeft}b");

    expect(onChange).toHaveBeenLastCalledWith("abc");
  });

  // "Add this file to the chat" while the user is mid-sentence. The text has to
  // land where they are looking, which is only observable against a real caret:
  // an editor that appends would report "one two src/app.ts " and pass every
  // assertion jsdom can make about the document.
  it("inserts external text at the caret rather than at the end", async () => {
    const { onChange, ref } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("one two");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    ref.current?.insertText("src/app.ts");

    expect(onChange).toHaveBeenLastCalledWith("one src/app.ts two");
  });

  it("leaves the caret after inserted text, ready to keep typing", async () => {
    const { onChange, ref } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("one two");
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    ref.current?.insertText("src/app.ts");
    await userEvent.keyboard("!");

    expect(onChange).toHaveBeenLastCalledWith("one src/app.ts !two");
  });

  // A send locks the box until the message is taken, and ProseMirror's
  // `contenteditable="false"` blurs it. Typing on afterwards, without a click,
  // has to land where the caret was.
  it("takes typing at the caret again once a send unlocks it", async () => {
    const onChange = vi.fn();
    const ref = createRef<PromptEditorRef>();
    const host = (disabled: boolean) => (
      <QueryClientProvider client={new QueryClient()}>
        <TooltipProvider>
          <EditorHost
            commands={[]}
            defaultValue=""
            disabled={disabled}
            editorRef={ref}
            onChange={onChange}
            skills={[]}
          />
        </TooltipProvider>
      </QueryClientProvider>
    );
    const screen = await render(host(false));

    await userEvent.click(editor());
    await userEvent.keyboard("one two{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    await screen.rerender(host(true));
    await expect.element(editor()).toHaveAttribute("contenteditable", "false");
    await screen.rerender(host(false));
    await expect.element(editor()).toHaveAttribute("contenteditable", "true");
    await userEvent.keyboard("!");

    expect(onChange).toHaveBeenLastCalledWith("one !two");
  });

  // Plain Enter sends, so Shift-Enter is the only way to write a second line.
  // The schema has no hard-break node, which makes the break a paragraph split
  // and the key binding the only thing that produces one.
  it("breaks the line on shift+enter", async () => {
    const { onChange } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("one{Shift>}{Enter}{/Shift}two");

    expect(onChange).toHaveBeenLastCalledWith("one\ntwo");
  });

  // Chromium holds a scroll-driven animation at its last committed value once
  // its scroller stops being scrollable, so a draft cleared from a scrolled
  // position left the top fade painted over an empty composer. Only a real
  // browser runs the scroll timeline at all.
  it("drops the scroll fade once the draft no longer overflows", async () => {
    const { ref } = renderEditor();
    const scroller = () => {
      const found = document.querySelector(
        '[aria-label="Prompt"]',
      )?.parentElement;
      if (!found) {
        throw new Error("editor is not mounted");
      }
      return found;
    };
    await userEvent.click(editor());

    ref.current?.setValue(
      Array.from({ length: 40 }, (_, line) => `line ${line}`).join("\n"),
    );
    scroller().scrollTo(0, scroller().scrollHeight);

    await vi.waitFor(() => {
      expect(
        getComputedStyle(scroller()).getPropertyValue("--scroll-fade-top"),
      ).toBe("24px");
    });

    ref.current?.clear();

    await vi.waitFor(() => {
      expect(getComputedStyle(scroller()).maskImage).toBe("none");
    });
  });

  // The menu a slash opens belongs to the composer rather than to the line the
  // caret is on: it spans the composer and hangs off its edge, the way the plus
  // button's does, so the draft it is being added to stays in view beside it.
  // A command rather than a skill, because a skill row carries a tooltip and
  // this file mounts no provider for one.
  it("opens the slash menu against the composer rather than over it", async () => {
    renderEditor("", [], [command("feedback")]);
    const box = (selector: string) => {
      const found = document.querySelector<HTMLElement>(selector);
      if (!found) {
        throw new Error(`${selector} is not mounted`);
      }
      return found.getBoundingClientRect();
    };

    await userEvent.click(editor());
    await userEvent.keyboard("/");

    await vi.waitFor(() => {
      const composer = box("[data-composer]");
      const menu = box('[data-slot="popover-content"]');
      expect(menu.width).toBeCloseTo(composer.width, 0);
      expect(menu.left).toBeCloseTo(composer.left, 0);
      // Below it here: this harness sits at the top of the window, so that is
      // the side with the room.
      expect(menu.top - composer.bottom).toBeCloseTo(8, 0);
    });
  });

  it("moves through the slash menu with the arrows, wrapping, and runs the marked row on Enter", async () => {
    const chosen: string[] = [];
    const { ref } = renderEditor(
      "",
      [],
      ["first", "second"].map((name) =>
        command(name, () => {
          chosen.push(name);
        }),
      ),
    );
    const marked = () =>
      document.querySelector('[data-slot="popover-content"] [data-highlighted]')
        ?.textContent;

    await userEvent.click(editor());
    await userEvent.keyboard("/");
    await vi.waitFor(() => {
      expect(marked()).toContain("/first");
    });
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");
    expect(marked()).toContain("/second");

    await userEvent.keyboard("{Enter}");
    expect(chosen).toEqual(["second"]);
    expect(ref.current?.getValue()).toBe("");
  });

  it("names a project from @, ahead of the apps, and says when nothing matches", async () => {
    const named: string[] = [];
    const onChange = vi.fn();
    const onMenuOpenChange = vi.fn();
    function Host() {
      const [bounds, setBounds] = useState<HTMLDivElement | null>(null);
      return (
        <div
          ref={setBounds}
          style={{ display: "flex", flexDirection: "column", height: 200 }}
        >
          <PromptEditor
            {...editorProps}
            apps={[{ name: "Readwise", slug: "readwise" }]}
            autoFocus
            bounds={bounds}
            defaultValue=""
            onChange={onChange}
            onMenuOpenChange={onMenuOpenChange}
            onNameProject={(project) => {
              named.push(project.id);
            }}
            projects={[
              { id: "prj_daily", name: "Daily" },
              { id: "prj_read", name: "Reading" },
            ]}
          />
        </div>
      );
    }
    void renderInBrowser(<Host />);
    const rows = () =>
      [
        ...document.querySelectorAll(
          '[data-slot="popover-content"] button, [data-slot="popover-content"] > div > div',
        ),
      ].map((row) => row.textContent);

    await userEvent.click(editor());
    await userEvent.keyboard("log it @rea");
    await vi.waitFor(() => {
      // Each mark is the name's first letter here, with no emoji or icon.
      expect(rows()).toEqual(["Projects", "RReading", "Apps", "RReadwise"]);
    });
    expect(onMenuOpenChange).toHaveBeenLastCalledWith(true);
    await userEvent.keyboard("{Enter}");
    expect(named).toEqual(["prj_read"]);
    await vi.waitFor(() => {
      expect(onMenuOpenChange).toHaveBeenLastCalledWith(false);
    });
    expect(onChange).toHaveBeenLastCalledWith(
      "log it [Reading](instrument://project/prj_read) ",
    );

    await userEvent.keyboard("@groceries");
    await vi.waitFor(() => {
      expect(rows()).toEqual(["No projects or apps match"]);
    });
    // Return sends the words as typed rather than going to the menu.
    await userEvent.keyboard("{Escape}/");
    await vi.waitFor(() => {
      expect(rows()).toEqual([]);
    });
  });

  it("carries on after the words landed, unless the person moved the caret", async () => {
    const onChange = vi.fn();
    const ref = createRef<PromptEditorRef>();
    const box = (dictating: boolean) => (
      <PromptEditor
        {...editorProps}
        apps={[]}
        autoFocus
        bounds={null}
        defaultValue="Hello"
        dictating={dictating}
        onChange={onChange}
        placeholder="Ask anything"
        ref={ref}
      />
    );
    const { rerender } = await render(box(false));
    // The caret is before the last letter as each take starts by its chord.
    await userEvent.keyboard("{ArrowLeft}");
    await rerender(box(true));
    ref.current?.appendDictation("there");
    await rerender(box(false));
    await userEvent.keyboard("!");
    expect(ref.current?.getValue()).toMatch(/there\S*!$/);

    await rerender(box(true));
    await userEvent.keyboard("{ArrowLeft}");
    ref.current?.appendDictation("friend");
    await rerender(box(false));
    await userEvent.keyboard("?");
    expect(ref.current?.getValue()).toMatch(/\?\S*!.*friend\S*$/);
  });

  it.each([
    ["app", "[Gmail](instrument://app/gmail)", "Gmail", "/apps/gmail"],
    [
      "project",
      "[Reading](instrument://project/p1)",
      "Reading",
      "/projects/p1",
    ],
  ])(
    "opens the page of the %s a chip names, leaving the words",
    async (_kind, value, name, href) => {
      const openScreen = vi.fn();
      const onChange = vi.fn();
      const ref = createRef<PromptEditorRef>();
      await renderInBrowser(
        <WindowContext
          value={{
            ask: vi.fn(),
            browser: null,
            openPage: vi.fn(),
            openPath: vi.fn(),
            openScreen,
          }}
        >
          <PromptEditor
            apps={[]}
            {...editorProps}
            autoFocus
            bounds={null}
            defaultValue={`Look in ${value} for it`}
            onChange={onChange}
            placeholder="Ask anything"
            ref={ref}
          />
        </WindowContext>,
      );
      await page.getByRole("button", { name }).click();
      expect(openScreen.mock.calls[0]?.[0]).toBe(href);
      expect(ref.current?.getValue()).toBe(`Look in ${value} for it`);
      expect(onChange).not.toHaveBeenCalled();
    },
  );

  // ProseMirror ends a line whose last node is a chip with a `<br>`, and the
  // placeholder drawn after the chips would follow it onto a second line.
  it("keeps the placeholder on the line after the app's own chip on Backspace", async () => {
    const value = "[Gmail](instrument://app/gmail)";
    const prefilled = [value];
    const onChange = vi.fn();
    function Host() {
      const [bounds, setBounds] = useState<HTMLDivElement | null>(null);
      return (
        <div
          ref={setBounds}
          style={{
            display: "flex",
            flexDirection: "column",
            height: 200,
            width: 400,
          }}
        >
          <PromptEditor
            {...editorProps}
            apps={[{ name: "Gmail", slug: "gmail" }]}
            autoFocus
            bounds={bounds}
            defaultValue={`${value} `}
            onChange={onChange}
            placeholder="Ask anything"
            prefilled={prefilled}
          />
        </div>
      );
    }
    // An app chip looks its app up, which takes a query client.
    await renderInBrowser(<Host />);
    const box = () => page.getByLabelText("Ask anything");
    const line = () => box().element().querySelector("p");
    await vi.waitFor(() => {
      expect(box().element().getAttribute("data-placeholder-at")).toBe(
        "after-chips",
      );
    });
    const oneLine = line()?.getBoundingClientRect().height ?? 0;
    await userEvent.keyboard("{Backspace}");
    expect(box().element().getAttribute("data-placeholder-at")).toBe(
      "after-chips",
    );
    expect(
      line()?.querySelector("[data-href], [contenteditable=false]"),
    ).not.toBeNull();
    expect(line()?.getBoundingClientRect().height).toBe(oneLine);
    expect(onChange).toHaveBeenLastCalledWith(value);
    // The caret is still just after the chip.
    await userEvent.keyboard("x");
    expect(onChange).toHaveBeenLastCalledWith(`${value}x`);
    expect(line()?.getBoundingClientRect().height).toBe(oneLine);
  });

  it("closes the slash menu on Escape until the next edit", async () => {
    renderEditor("", [], [command("feedback")]);
    const menu = () => document.querySelector('[data-slot="popover-content"]');

    await userEvent.click(editor());
    await userEvent.keyboard("/");
    await vi.waitFor(() => {
      expect(menu()).not.toBeNull();
    });
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => {
      expect(menu()).toBeNull();
    });
    // The next edit reads the slash before the caret again.
    await userEvent.keyboard("f");
    await vi.waitFor(() => {
      expect(menu()).not.toBeNull();
    });
  });

  it.each(["/ffmpeg is cool", "/instrument:ffmpeg is cool"])(
    "tokenizes a recognized pasted skill command: %s",
    async (text) => {
      const { onChange, ref } = renderEditor("", [ffmpegSkill]);

      await pasteText(text);

      expect(ref.current?.getValue()).toBe(
        "[$instrument:ffmpeg](skill:instrument:ffmpeg) is cool",
      );
      expect(
        document.querySelector('[data-skill="instrument:ffmpeg"]'),
      ).not.toBeNull();
      expect(onChange).toHaveBeenLastCalledWith(ref.current?.getValue());
    },
  );

  it("puts the clipboard's words in at the caret on Cmd+Shift+V", async () => {
    const long = "word ".repeat(2000).trim();
    vi.spyOn(navigator.clipboard, "readText").mockResolvedValue(long);
    const { ref } = renderEditor("before ");

    await userEvent.click(editor());
    ref.current?.moveCaretToEnd();
    await userEvent.keyboard("{Meta>}{Shift>}v{/Shift}{/Meta}");

    await vi.waitFor(() => {
      expect(ref.current?.getValue()).toBe(`before ${long}`);
    });
  });

  it("keeps an address, a path and a skill's name as text on Cmd+Shift+V", async () => {
    const text =
      '/ffmpeg https://example.com/reports/2026/quarterly/summary "/tmp/my docs"';
    vi.spyOn(navigator.clipboard, "readText").mockResolvedValue(text);
    const { ref } = renderEditor("", [ffmpegSkill]);

    await userEvent.click(editor());
    await userEvent.keyboard("{Meta>}{Shift>}v{/Shift}{/Meta}");

    await vi.waitFor(() => {
      expect(ref.current?.getValue()).toBe(text);
    });
    expect(
      document.querySelector("[data-skill], [data-address-token]"),
    ).toBeNull();
  });

  describe("a long paste", () => {
    const log = Array.from(
      { length: 30 },
      (_, index) => `row ${index},échoué`,
    ).join("\n");
    const token = () =>
      page.getByRole("button", { name: /^Pasted text: “row 0/u });

    it("folds into one token at the caret, its words never drawn", async () => {
      typeWithoutPauses();
      const { ref } = renderEditor();

      await userEvent.click(editor());
      await userEvent.keyboard("Why ");
      await pasteText(log);
      await userEvent.keyboard(" again?");

      expect(ref.current?.getValue()).toBe(
        `Why ${pastedTextToken(log)} again?`,
      );
      await expect
        .element(editor())
        .toMatchTextContent("“row 0,échoué row 1,échoué row…” · 30 lines");
      await expect.element(editor()).not.toMatchTextContent("row 12");
      expect(ref.current?.pastedBytes()).toBe(log.length + 60);
    });

    it("goes whole on one Backspace", async () => {
      const { ref } = renderEditor();

      await pasteText(log);
      await userEvent.keyboard("{Backspace}");

      expect(ref.current?.getValue()).toBe("");
    });

    it("comes back from a draft as its token", async () => {
      const { ref } = renderEditor(`Why ${pastedTextToken(log)}`);

      await expect.element(token()).toBeInTheDocument();
      expect(ref.current?.getValue()).toBe(`Why ${pastedTextToken(log)}`);
    });

    it("goes in as words on Insert, and folds back on undo", async () => {
      const { ref } = renderEditor(`Why ${pastedTextToken(log)} again?`);

      await userEvent.click(token());
      await userEvent.click(page.getByRole("button", { name: "Insert" }));

      expect(ref.current?.getValue()).toBe(`Why ${log} again?`);
      await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
      expect(ref.current?.getValue()).toBe(
        `Why ${pastedTextToken(log)} again?`,
      );
    });
  });

  // An address finished ahead of the caret, as an address field finishes
  // one: real words, selected, so the keys treat them as a selection.
  it("writes the rest of a word in after the caret, selected", async () => {
    const { onChange, ref } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    expect(ref.current?.completeAhead("hub.com")).toBe(true);

    await expect.element(editor()).toHaveTextContent("github.com");
    expect(onChange).toHaveBeenLastCalledWith("github.com");
    expect(getSelection()?.toString()).toBe("hub.com");
  });

  it("replaces what it wrote in with the next letter, and loses it to Backspace", async () => {
    const { ref } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.completeAhead("hub.com");
    await userEvent.keyboard("l");
    await expect.element(editor()).toHaveTextContent("gitl");

    ref.current?.completeAhead("ab.com");
    await userEvent.keyboard("{Backspace}");
    await expect.element(editor()).toHaveTextContent("gitl");
    expect(ref.current?.getValue()).toBe("gitl");
  });

  // The letters written in are no one's typing, so an undo neither puts them
  // back nor leaves them behind once the typing before them is undone.
  it("undoes and redoes only the letters typed around what it wrote in", async () => {
    typeWithoutPauses();
    const { ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("g");
    ref.current?.completeAhead("ithub.com");
    await userEvent.keyboard("i");
    ref.current?.completeAhead("thub.com");
    expect(ref.current?.getValue()).toBe("github.com");

    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("");
    await userEvent.keyboard(`{${undoKey}>}{Shift>}z{/Shift}{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("gi");
  });

  it("keeps what it wrote in once the caret moves past it, as an edit that undoes", async () => {
    typeWithoutPauses();
    const { ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.completeAhead("hub.com");
    await userEvent.keyboard("{ArrowRight}/");
    expect(ref.current?.getValue()).toBe("github.com/");

    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("");
  });

  it("pastes in place of what it wrote in, and an undo leaves none of it behind", async () => {
    typeWithoutPauses();
    const { ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.completeAhead("hub.com");
    // Into the box as it is: a click first would move the caret past them.
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", " and more");
    document
      .querySelector('[aria-label="Prompt"]')
      ?.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, clipboardData }),
      );
    expect(ref.current?.getValue()).toBe("git and more");

    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("");
  });

  // Words loaded in (another draft, another window's typing) are where undo
  // starts again: it never goes back to words typed for something else.
  it("undoes nothing past words loaded in, and takes back a clear", async () => {
    typeWithoutPauses();
    const { ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("for the first draft");
    ref.current?.setValue("the second draft");
    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("the second draft");

    await userEvent.keyboard(" goes on");
    ref.current?.clear();
    // The clear and the typing just before it undo as one.
    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("the second draft");
  });

  it("writes a row's address over the words and puts them back as they were", async () => {
    typeWithoutPauses();
    const { onChange, ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.completeAhead("hub.com");
    ref.current?.writeOver("https://github.com/issues");
    ref.current?.writeOver("https://gitlab.com/");
    await expect.element(editor()).toHaveTextContent("https://gitlab.com/");

    ref.current?.takeBackOver();
    expect(onChange).toHaveBeenLastCalledWith("github.com");
    // The rest written in ahead comes back as it was: selected, and no one's
    // typing, so Backspace and an undo leave none of it behind.
    expect(getSelection()?.toString()).toBe("hub.com");
    await userEvent.keyboard("{Backspace}");
    expect(ref.current?.getValue()).toBe("git");
    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("");
  });

  it("keeps an address written over the words as an edit that undoes to them", async () => {
    typeWithoutPauses();
    const { ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.writeOver("https://github.com/");
    ref.current?.keepWritten();
    ref.current?.takeBackOver();
    await userEvent.keyboard("issues");
    expect(ref.current?.getValue()).toBe("https://github.com/issues");

    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("");
  });

  it("goes on from an address written over the words as a letter is typed", async () => {
    typeWithoutPauses();
    const { ref } = renderEditor();
    const undoKey = /Mac/u.test(navigator.platform) ? "Meta" : "Control";

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.completeAhead("hub.com");
    ref.current?.writeOver("https://github.com/");
    await userEvent.keyboard("x");
    expect(ref.current?.getValue()).toBe("https://github.com/x");

    await userEvent.keyboard(`{${undoKey}>}z{/${undoKey}}`);
    expect(ref.current?.getValue()).toBe("");
  });

  it("pastes after an address written over the words", async () => {
    const { ref } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("git");
    ref.current?.completeAhead("hub.com");
    ref.current?.writeOver("https://github.com/");
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "issues");
    document
      .querySelector('[aria-label="Prompt"]')
      ?.dispatchEvent(
        new ClipboardEvent("paste", { bubbles: true, clipboardData }),
      );
    expect(ref.current?.getValue()).toBe("https://github.com/issues");
  });

  it("says whether the caret is at the end and the words are on one line", async () => {
    const { ref } = renderEditor();
    const says = () => [ref.current?.isCaretAtEnd(), ref.current?.isOneLine()];

    await userEvent.click(editor());
    expect(says()).toEqual([true, true]);
    await userEvent.keyboard("git hub");
    expect(says()).toEqual([true, true]);
    await userEvent.keyboard("{ArrowLeft}");
    expect(says()).toEqual([false, true]);
    ref.current?.setValue("words enough to wrap ".repeat(60).trim());
    expect(says()).toEqual([true, false]);
    ref.current?.setValue("two\nlines");
    expect(says()).toEqual([true, false]);
  });

  it("writes nothing in with the caret short of the end, or with words selected", async () => {
    const { ref } = renderEditor();

    await userEvent.click(editor());
    await userEvent.keyboard("git{ArrowLeft}");
    expect(ref.current?.completeAhead("hub.com")).toBe(false);

    await userEvent.keyboard("{ArrowRight}{Shift>}{ArrowLeft}{/Shift}");
    expect(ref.current?.completeAhead("hub.com")).toBe(false);
    expect(ref.current?.getValue()).toBe("git");
  });
});
