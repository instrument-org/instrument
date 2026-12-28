import { createCodeSession } from "@/client/components/code-editor/code-session";
import {
  closeMarkdownEditors,
  openMarkdownEditor,
  openMarkdownSession,
} from "@/tests/markdown-editor";
import { partedPictures } from "@/tests/parted-pictures";
import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, describe, expect, it, vi } from "vitest";

import "./code-editor/code-editor.css";

import { SessionMarkdown } from "./session-markdown";

// Small pictures in a line of words (icons, swatches, keys, numbered badges),
// everywhere but the message box, whose own are in prompt-editor-layout.

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: { missing: { call: () => Promise.resolve({ missing: [] }) } },
  }),
}));

afterEach(closeMarkdownEditors);

const LEAD = "Look at what it says there in full";
const LONG_LABEL = "Privacy and Security settings for every microphone on it";
const CHIP = "[Memory](instrument://settings/memory)";

describe("a reply", () => {
  const renderReply = async (markdown: string, isStreaming = false) => {
    await renderInBrowser(
      <div data-testid="reply">
        <SessionMarkdown isStreaming={isStreaming} markdown={markdown} />
      </div>,
    );
    const reply = document.querySelector<HTMLElement>("[data-testid=reply]");
    if (!reply) {
      throw new Error("expected a reply");
    }
    return reply;
  };

  it.each([
    ["a chip", `(${CHIP}), then`],
    ["a chip, still arriving", `(${CHIP}), then`, true],
    ["a bold chip", `(**${CHIP}**), then`],
    ["a color", "(`#ff8800`), then"],
    ["a shortcut", "(`Cmd+Shift+K`), then"],
    [
      "a long chip that leaves the app",
      `([${LONG_LABEL}](x-apple.systempreferences:com.apple.preference.security)), then`,
    ],
  ])(
    "keeps %s on the line of what touches it",
    async (_, words, arriving?: boolean) => {
      const reply = await renderReply(`${LEAD} ${words}`, arriving);
      const pictures = "svg, kbd, code button";

      expect(reply.querySelector(pictures)).not.toBeNull();
      expect(partedPictures(reply, pictures)).toEqual([]);
    },
  );

  it("breaks a long file name rather than running out of the column", async () => {
    const reply = await renderReply(
      "([quarterly-planning-notes-for-the-whole-team-2026.md](/work/notes.md))",
    );
    reply.style.width = "240px";

    // A chip's end padding hangs past the line by a few pixels.
    expect(reply.scrollWidth).toBeLessThan(250);
  });
});

describe("the Markdown editor", () => {
  it.each([
    ["a chip", CHIP],
    ["a web link", "[the plan page](https://example.com/a)"],
    ["a link that starts with code", "[`plan.md` page](https://example.com/a)"],
  ])("keeps the icon of %s on the line of what touches it", async (_, link) => {
    const view = await openMarkdownEditor(`${LEAD} (${link}), then\n`);
    // Shown as if it had loaded.
    for (const icon of view.dom.querySelectorAll<HTMLImageElement>("img")) {
      icon.hidden = false;
    }
    const pictures = ".md-app-chip-icon, .md-site-icon";

    expect(view.dom.querySelector(pictures)).not.toBeNull();
    expect(partedPictures(view.dom, pictures)).toEqual([]);
  });

  it("keeps an ask's number beside the words it marks", async () => {
    const session = await openMarkdownSession(`${LEAD}\n`);
    session.addAskMark("ask", 10, LEAD.length + 1);
    session.setAskNumbers([{ id: "ask", n: 1 }]);
    const { dom } = session.view();

    expect(dom.querySelector(".md-ask-badge")).not.toBeNull();
    expect(partedPictures(dom, ".md-ask-badge")).toEqual([]);
  });
});

it("keeps an ask's number beside the words it marks in a wrapped text file", async () => {
  const parent = document.createElement("div");
  parent.className = "code-editor";
  document.body.append(parent);
  const session = createCodeSession({
    filename: "notes.txt",
    findHost: document.createElement("div"),
    hostPath: "/notes.txt",
    initial: { content: LEAD, version: "1" },
    onAsk: vi.fn(),
    onExternalChange: vi.fn(),
    onFind: vi.fn(),
    onStatus: vi.fn(),
    onUnsaveable: vi.fn(),
    parent,
    readOnly: false,
    variant: "text",
    wrapLines: true,
  });
  session.addAskMark("ask", 10, LEAD.length);
  session.setAskNumbers([{ id: "ask", n: 1 }]);
  const line = parent.querySelector<HTMLElement>(".cm-line");

  expect(line?.querySelector(".cm-ask-badge")).not.toBeNull();
  expect(line && partedPictures(line, ".cm-ask-badge")).toEqual([]);
  await session.destroy();
  parent.remove();
});
