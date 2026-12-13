import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { PromptEditor } from "./prompt-editor";

// A long address or path in the box drawn as one token: what only a real
// caret and real layout show, the token on one line, the caret crossing it
// in one press, and Backspace taking it whole, while the box's value keeps
// every character.

const noop = () => {
  // These tests read the box's value, not what it sends.
};

/** The reply box's own line height, which its words inherit (`ComposerFrame`). */
const COMPOSER_TYPE =
  "[&_.prompt-editor]:text-[14px] [&_.prompt-editor]:leading-6";

async function renderEditor(defaultValue = "", className?: string) {
  const onChange = vi.fn();
  await renderInBrowser(
    <div
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        height: 200,
        width: 480,
      }}
    >
      <PromptEditor
        apps={[]}
        autoFocus
        bounds={null}
        defaultValue={defaultValue}
        disabled={false}
        onChange={onChange}
        onPaste={() => false}
        onSubmit={noop}
        skills={[]}
      />
    </div>,
  );
  return { onChange };
}

const editor = () => page.getByLabelText("Prompt");

function paste(text: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  document
    .querySelector<HTMLElement>('[aria-label="Prompt"]')
    ?.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, clipboardData }),
    );
}

const token = () => document.querySelector<HTMLElement>("[data-address-token]");

const PAGE =
  "https://www.freshworks.com/freshdesk/pricing/compare-plans/?tab=annual&currency=USD";
const FILE =
  "file:///Users/mac-user/Library/Mobile%20Documents/com~apple~CloudDocs/HTML%20Pages/Wireframes/2026-12-10-chat-page-beside-chip.html";

describe("long addresses in the reply box", () => {
  it("draws a pasted file address alone as its file's name on one line", async () => {
    const { onChange } = await renderEditor();
    await userEvent.click(editor());
    paste(FILE);
    expect(onChange).toHaveBeenLastCalledWith(FILE);
    await expect
      .poll(() => token()?.textContent)
      .toBe("2026-12-10-chat-page-beside-chip.html");
    const box = document.querySelector<HTMLElement>(".prompt-editor p");
    const lineHeight = Number.parseFloat(
      getComputedStyle(box ?? document.body).lineHeight,
    );
    expect(box?.getBoundingClientRect().height).toBeLessThan(lineHeight * 1.5);
  });

  it("draws a pasted page address in a sentence as its site and the ends of its path", async () => {
    const { onChange } = await renderEditor();
    await userEvent.click(editor());
    await userEvent.keyboard("Compare ");
    paste(PAGE);
    await userEvent.keyboard(" today");
    expect(onChange).toHaveBeenLastCalledWith(`Compare ${PAGE} today`);
    expect(token()?.textContent).toBe(
      "freshworks.com/freshdesk/…/compare-plans…",
    );
    expect(token()?.title).toBe(PAGE);
  });

  it("sets a token's words on the line beside it", async () => {
    await renderEditor(`Or any legitimacy ${PAGE}`, COMPOSER_TYPE);
    const label = token()?.lastChild;
    const words = document.querySelector(".prompt-editor p")?.firstChild;
    if (!label || !words) {
      throw new Error("expected the token and the words before it");
    }
    const middleOf = (node: Node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const { bottom, top } = range.getBoundingClientRect();
      return (top + bottom) / 2;
    };
    expect(Math.abs(middleOf(label) - middleOf(words))).toBeLessThan(1);
  });

  it("keeps an address typed by hand written out", async () => {
    const { onChange } = await renderEditor();
    await userEvent.click(editor());
    await userEvent.keyboard(`See ${PAGE} now`);
    expect(onChange).toHaveBeenLastCalledWith(`See ${PAGE} now`);
    expect(token()).toBeNull();
  });

  it("crosses a token in one arrow press and takes it whole on Backspace", async () => {
    const { onChange } = await renderEditor();
    await userEvent.click(editor());
    await userEvent.keyboard("See ");
    paste(PAGE);
    await userEvent.keyboard(" now");
    // Past " now" and the space, then over the token in one press.
    await userEvent.keyboard(
      "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}x",
    );
    expect(onChange).toHaveBeenLastCalledWith(`See x${PAGE} now`);
    await userEvent.keyboard("{Backspace}{ArrowRight}{Backspace}");
    expect(onChange).toHaveBeenLastCalledWith("See  now");
  });

  it("takes a quoted path's quotes with it on Backspace", async () => {
    const { onChange } = await renderEditor(
      'Open "/Users/mac-user/Library/Mobile Documents/HTML Pages/chat page.html" please',
    );
    expect(token()?.textContent).toBe("chat page.html");
    await userEvent.click(editor());
    await userEvent.keyboard("{End}");
    await userEvent.keyboard(
      "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Backspace}",
    );
    expect(onChange).toHaveBeenLastCalledWith("Open  please");
  });

  it("edits a token's address from the link bar", async () => {
    const { onChange } = await renderEditor(`Compare ${PAGE} today`);
    await userEvent.click(editor());
    await userEvent.keyboard("{End}");
    await userEvent.keyboard(
      "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}",
    );
    await userEvent.click(page.getByRole("button", { name: "Edit link" }));
    await userEvent.fill(
      page.getByLabelText("Link address"),
      "https://zendesk.com/pricing",
    );
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(
      "Compare https://zendesk.com/pricing today",
    );
  });
});
