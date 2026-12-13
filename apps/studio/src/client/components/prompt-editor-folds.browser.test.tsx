import { renderInBrowser } from "@/tests/render-browser";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { PromptEditor } from "./prompt-editor";

// Every site's icon, an image the page can load, so a test can tell whether
// a token's icon is showing.
const siteIcon = vi.hoisted(() => ({ url: "" }));
vi.mock("@/client/lib/favicon-url", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/favicon-url")>()),
  getFaviconUrl: () => siteIcon.url,
}));

// A long address or path in the box drawn as one token: what only a real
// caret and real layout show, the token on one line, the caret crossing it
// in one press, and Backspace taking it whole, while the box's value keeps
// every character.

const noop = () => {
  // These tests read the box's value, not what it sends.
};

async function renderEditor(defaultValue = "", width = 480) {
  const onChange = vi.fn();
  await renderInBrowser(
    <div
      style={{ display: "flex", flexDirection: "column", height: 200, width }}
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

  // At the app's line height the token is taller than its words; aligned by
  // its bottom it pushed the line down and set its label below theirs.
  it("sets a token's label on the line with the words around it", async () => {
    await renderInBrowser(
      <div
        // The composer's line height (`composer-frame.tsx`).
        className="flex w-150 flex-col [&_.prompt-editor]:leading-6"
      >
        <PromptEditor
          apps={[]}
          bounds={null}
          defaultValue={`Compare ${PAGE} today`}
          disabled={false}
          onChange={vi.fn()}
          onPaste={() => false}
          onSubmit={noop}
          skills={[]}
        />
      </div>,
    );
    const bottomOf = (node: Node | undefined) => {
      const range = document.createRange();
      range.selectNodeContents(node ?? document.body);
      return range.getBoundingClientRect().bottom;
    };
    const line = document.querySelector(".prompt-editor p");
    const words = [...(line?.childNodes ?? [])].find(
      (n) => n.nodeType === Node.TEXT_NODE,
    );
    const label = [...(token()?.childNodes ?? [])].find(
      (n) => n.nodeType === Node.TEXT_NODE,
    );
    expect(bottomOf(label)).toBe(bottomOf(words));
    // The address's hidden characters add no height under the line.
    expect(line?.getBoundingClientRect().height).toBe(24);
  });

  // The editor draws a token again whenever the words beside it change; an
  // icon hidden until its load event blinks out and shifts the line each time.
  it("keeps a token's site icon showing while words are typed after it", async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 16;
    canvas.getContext("2d")?.fillRect(0, 0, 16, 16);
    const png = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve);
    });
    siteIcon.url = URL.createObjectURL(png ?? new Blob());
    await renderEditor();
    await userEvent.click(editor());
    paste(PAGE);
    await userEvent.keyboard(" ");
    await expect.poll(() => token()?.querySelector("img")?.hidden).toBe(false);
    const drawnHidden: boolean[] = [];
    const observer = new MutationObserver((mutations) => {
      for (const node of mutations.flatMap((m) => [...m.addedNodes])) {
        if (node instanceof HTMLElement && "addressToken" in node.dataset) {
          drawnHidden.push(node.querySelector("img")?.hidden ?? true);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    await userEvent.keyboard("now");
    observer.disconnect();
    expect(drawnHidden).not.toContain(true);
  });

  it("shows a typed address whole until the caret moves past it", async () => {
    await renderEditor();
    await userEvent.click(editor());
    await userEvent.keyboard(`See ${PAGE}`);
    expect(token()).toBeNull();
    await userEvent.keyboard(" now");
    expect(token()).not.toBeNull();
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
