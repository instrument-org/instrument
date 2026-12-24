import "@milkdown/crepe/theme/common/style.css";

import "@/client/components/markdown-editor/markdown-editor.css";

import {
  createEditorSession,
  type EditorSession,
  type EditorSessionOptions,
} from "@/client/components/markdown-editor/editor-session";
import { vi } from "vitest";

const open: EditorSession[] = [];

/**
 * Open the Markdown editor on a document in the browser project, styled and
 * laid out as the app draws it: a column of text with a gutter on its left,
 * where the block handle stands.
 *
 * The session reads and writes its file through the main process, so the file
 * using this mocks `@/client/rpc/client` (a mock belongs to the file that
 * declares it) and answers `files.write` where its edits save. Pair it with
 * `afterEach(closeMarkdownEditors)`.
 */
export async function openMarkdownEditor(
  ...args: Parameters<typeof openMarkdownSession>
) {
  return (await openMarkdownSession(...args)).view();
}

/** The same, for a test that works the session around the view. */
export async function openMarkdownSession(
  markdown: string,
  {
    hostPath = "/notes.md",
    onOpenLink = vi.fn(),
    resolveSrc = (src) => src,
    findImageSrc = resolveSrc,
    readOnly = false,
  }: Partial<
    Pick<
      EditorSessionOptions,
      "findImageSrc" | "hostPath" | "onOpenLink" | "readOnly" | "resolveSrc"
    >
  > = {},
) {
  const frame = document.createElement("div");
  frame.className = "md-editor";
  frame.style.width = "640px";
  frame.style.marginLeft = "80px";
  const root = document.createElement("div");
  frame.append(root);
  document.body.append(frame);
  const session = await createEditorSession({
    hostPath,
    initial: { content: markdown, version: "1" },
    onAsk: vi.fn(),
    onExternalChange: vi.fn(),
    onFrontMatter: vi.fn(),
    onOpenLink,
    onStatus: vi.fn(),
    onUnsaveable: vi.fn(),
    findImageSrc,
    readOnly,
    renderFence: () => null,
    resolveSrc,
    root,
  });
  open.push(session);
  return session;
}

/** Tear down every editor a test opened, and what they drew. */
export async function closeMarkdownEditors() {
  for (const session of open.splice(0)) {
    await session.destroy();
  }
  document.body.replaceChildren();
}
