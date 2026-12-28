import { type ViewerFile } from "@/client/atoms/viewer-file";
import {
  type PromptDraftKey,
  storedWordsAtom,
} from "@/client/atoms/prompt-value";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { type ComponentProps, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { CardVersionContext } from "./card-version";
import { ComposerDraftContext } from "./composer-draft-context";
import { FileOpenContext } from "./file-open-context";
import { FilePreviewCard } from "./file-preview-card";
import { FilePreviewListItem } from "./file-preview-list-item";
import { Markdown } from "./markdown";
import { MiddleOrOptionClickOpens } from "./middle-or-option-click-opens";
import { WindowContext } from "./window/context";

const { bookmarkOf } = vi.hoisted(() => ({
  bookmarkOf: vi.fn<() => object | undefined>(),
}));
vi.mock("@/client/bookmarks/actions", async (importOriginal) => ({
  ...(await importOriginal()),
  useBookmarkActions: () => ({ bookmarkOf }),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("./theme-provider", async (importOriginal) => ({
  ...(await importOriginal()),
  useTheme: () => ({ resolvedTheme: "light" }),
}));
vi.mock("@/client/components/transcript/transcript-data", async (original) => ({
  ...(await original()),
  useTranscriptHostPaths: (paths: readonly string[]) =>
    Object.fromEntries(paths.map((path) => [path, `/Users/mac-user/${path}`])),
}));
vi.mock("@/client/lib/computer-file-url", async (importOriginal) => ({
  ...(await importOriginal()),
  getComputerFileAddress: (hostPath: string) =>
    `instrument://computer-test${hostPath}`,
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) =>
    `instrument://computer-test${hostPath}?version=1`,
  getComputerThumbnailUrl: () => "",
}));

const chatId = ChatIdSchema.parse("2026-12-10-file-menu");
const draftKey: PromptDraftKey = { chatId, scope: "chat" };

const fileNamed = (filename: string): ViewerFile => ({
  chatFile: { chatId, filePath: `work/${filename}` },
  filename,
  hostPath: `/Users/mac-user/work/${filename}`,
  url: `instrument://computer-test/Users/mac-user/work/${filename}?version=1`,
});

const openFile = vi.fn();
// `as`: only that there is a window is read here.
const appWindow = {} as ComponentProps<typeof WindowContext>["value"];
const inChat = (children: ReactNode) =>
  renderWithProviders(
    <WindowContext value={appWindow}>
      <FileOpenContext value={openFile}>
        <ComposerDraftContext value={draftKey}>{children}</ComposerDraftContext>
      </FileOpenContext>
    </WindowContext>,
  );

/** The menu's rows, a line for each group. */
const rowsUp = async () => {
  const menu = await screen.findByRole("menu");
  const groups: string[][] = [[]];
  for (const row of menu.querySelectorAll(
    '[role="menuitem"],[role="separator"]',
  )) {
    if (row.getAttribute("role") === "separator") {
      groups.push([]);
    } else {
      groups.at(-1)?.push(row.textContent);
    }
  }
  return groups.map((group) => group.join(", "));
};
const rightClick = (name: string) => {
  fireEvent.contextMenu(screen.getByRole("button", { name }));
  return rowsUp();
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", () => Promise.resolve(new Response("")));
});

// Each is drawn by a component of its own, which hands the menu its file.
it.each<[string, string, ReactNode]>([
  [
    "a picture",
    "Open roof.png",
    <FilePreviewCard file={fileNamed("roof.png")} key="" onClick={vi.fn()} />,
  ],
  [
    "a video",
    "Open roof.mp4",
    <FilePreviewCard file={fileNamed("roof.mp4")} key="" onClick={vi.fn()} />,
  ],
  [
    "a drawing",
    "Open roof.excalidraw",
    <FilePreviewCard
      file={fileNamed("roof.excalidraw")}
      key=""
      onClick={vi.fn()}
    />,
  ],
  [
    "a file's card",
    "Open roof.pdf",
    <FilePreviewCard file={fileNamed("roof.pdf")} key="" onClick={vi.fn()} />,
  ],
  [
    "a file in a list",
    "roof.pdf",
    <FilePreviewListItem
      file={fileNamed("roof.pdf")}
      key=""
      onClick={vi.fn()}
    />,
  ],
])("offers over %s what a reply's link offers", async (_what, name, card) => {
  const link = inChat(
    <Markdown chatId={chatId} markdown="Wrote [the plan](work/roof.pdf)." />,
  );
  const overLink = await rightClick("the plan");
  expect(overLink[0]).toContain("Open in New Tab");
  link.unmount();

  // As the grid draws each, which says what an Option-click does.
  inChat(
    <MiddleOrOptionClickOpens
      target={{ chatId, kind: "path", path: "work/roof.pdf" }}
    >
      {card}
    </MiddleOrOptionClickOpens>,
  );
  await expect(rightClick(name)).resolves.toEqual(overLink);
});

it("offers the same from a card's ⋮, and opens the file by the path the agent wrote", async () => {
  inChat(<FilePreviewCard file={fileNamed("roof.pdf")} onClick={vi.fn()} />);
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Actions for roof.pdf" }),
    { key: "Enter" },
  );
  const [opening] = await rowsUp();
  expect(opening).toContain("Open in New Tab");
  fireEvent.click(screen.getByRole("menuitem", { name: "Open in Split" }));
  expect(openFile).toHaveBeenCalledWith(
    "work/roof.pdf",
    expect.objectContaining({ gesture: "split" }),
  );
});

it("puts a card's file in the reply box under the transcript", async () => {
  const { store } = inChat(
    <FilePreviewCard file={fileNamed("roof.pdf")} onClick={vi.fn()} />,
  );
  await rightClick("Open roof.pdf");
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to Chat" }));
  expect(store.get(storedWordsAtom(draftKey))).toContain("work/roof.pdf");
});

it("removes the bookmark of a file one keeps", async () => {
  bookmarkOf.mockReturnValue({ id: "b" });
  inChat(<FilePreviewCard file={fileNamed("roof.pdf")} onClick={vi.fn()} />);
  expect((await rightClick("Open roof.pdf")).at(-1)).toMatch(
    /^Remove from Bookmarks/,
  );
});

it("opens and restores an older version from the top, with no places or bookmark for its copy", async () => {
  inChat(
    <CardVersionContext value={{ number: 1, open: vi.fn(), restore: vi.fn() }}>
      <FilePreviewCard file={fileNamed("roof.pdf")} onClick={vi.fn()} />
    </CardVersionContext>,
  );
  const rows = await rightClick("Open roof.pdf");
  expect(rows[0]).toBe("Open v1, Restore v1");
  expect(rows.join()).toContain("Preview");
  expect(rows.join()).not.toMatch(/New Tab|Bookmarks/);
});
