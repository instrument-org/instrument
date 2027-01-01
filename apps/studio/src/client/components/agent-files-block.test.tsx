import { type ViewerFile } from "@/client/atoms/viewer-file";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AgentFilesBlock } from "./agent-files-block";
import { MarkdownChatContext } from "./markdown-chat-context";

// The grid is a router-bound tree of preview cards; what this component decides
// is which files reach it and in what order, so it stands in for the real one.
vi.mock("./files-grid", async (importOriginal) => ({
  reservesRoom: (await importOriginal<typeof import("./files-grid")>())
    .reservesRoom,
  FilesGrid: ({
    files,
    pendingFilePaths = [],
    preserveOrder,
  }: {
    files: ViewerFile[];
    pendingFilePaths?: readonly string[];
    preserveOrder?: boolean;
  }) => (
    <ul
      data-pending={pendingFilePaths.join(" ")}
      data-preserve-order={String(preserveOrder)}
    >
      {files.map((file) => (
        <li key={file.hostPath}>
          {`${file.chatFile?.filePath ?? "?"} @ ${file.hostPath} @ ${file.url}`}
        </li>
      ))}
    </ul>
  ),
  ROW_CARD_GRID: "row-card-grid",
}));

// A fence asks the task's layout where its files are and nothing else, so the
// one thing it may reach is the resolver, answered here from the task's
// folder and the user's shared folders. Every other call is the failure.
vi.mock("@/client/rpc/client", () => ({
  rpcClient: new Proxy(
    {},
    {
      get() {
        throw new Error("a rendering fence reached the server");
      },
    },
  ),
}));
// A folder card answers a middle click as a link does, whose opener is bound
// as it renders; nothing here clicks it.
vi.mock("@/client/hooks/use-open-external-link", () => ({
  useOpenExternalLink: () => () => undefined,
}));
const places = vi.hoisted(() => ({ areAnswered: true }));
vi.mock("@/client/hooks/use-computers-holding", () => ({
  useComputersHolding: () => ({}),
}));
vi.mock("@/client/hooks/use-host-paths", () => ({
  useHostPaths: (_chatId: unknown, filePaths: readonly string[]) =>
    !places.areAnswered
      ? {}
      : Object.fromEntries(
          filePaths.map((filePath) => [
            filePath,
            filePath.startsWith("/")
              ? filePath
              : `/Users/casey/tasks/a-task/${filePath}`,
          ]),
        ),
}));
vi.mock("@/client/hooks/use-shown-since", () => ({ useShownSince: () => 1 }));
vi.mock(import("@/client/lib/computer-file-url"), async (importOriginal) => ({
  ...(await importOriginal()),
  getComputerFileUrl: ({
    hostPath,
    version,
  }: {
    hostPath: string;
    version: number | string;
  }) => `instrument://computer-test${hostPath}?version=${version}`,
}));

const TASK_ID = ChatIdSchema.parse("a-task");

function renderBlock(
  content: string,
  {
    assetVersion,
    inTask = true,
    isArriving = false,
  }: {
    assetVersion?: string;
    inTask?: boolean;
    isArriving?: boolean;
  } = {},
) {
  return renderWithProviders(
    <MarkdownChatContext
      value={
        inTask
          ? {
              assetVersion,
              chatId: TASK_ID,
            }
          : {}
      }
    >
      <AgentFilesBlock content={content} isArriving={isArriving} />
    </MarkdownChatContext>,
  );
}

const shownFiles = () =>
  screen.getAllByRole("listitem").map((item) => item.textContent);

describe("AgentFilesBlock", () => {
  it("shows the files in the order the fence listed them", () => {
    renderBlock("output/notes.md\noutput/chart.png");

    expect(shownFiles()).toMatchInlineSnapshot(`
      [
        "output/notes.md @ /Users/casey/tasks/a-task/output/notes.md @ instrument://computer-test/Users/casey/tasks/a-task/output/notes.md?version=1",
        "output/chart.png @ /Users/casey/tasks/a-task/output/chart.png @ instrument://computer-test/Users/casey/tasks/a-task/output/chart.png?version=1",
      ]
    `);
  });

  // Two replies naming one path that was rewritten between them. Sharing a URL
  // is what lets the renderer hand the second fence the picture it decoded for
  // the first, so the reply reporting the change draws the file as it was
  // before it. The ids differ, so the URLs have to.
  it("asks for a different url than an earlier reply naming the same file", () => {
    renderBlock("output/chart.png", { assetVersion: "prt_first" });
    const first = shownFiles();
    renderBlock("output/chart.png", { assetVersion: "prt_second" });
    const both = shownFiles();

    expect(both.filter((file) => !first.includes(file))).toMatchInlineSnapshot(`
      [
        "output/chart.png @ /Users/casey/tasks/a-task/output/chart.png @ instrument://computer-test/Users/casey/tasks/a-task/output/chart.png?version=prt_second",
      ]
    `);
  });

  // A chat-file index covers the chat's folder only, so this path is one no
  // index could have answered for -- and now nothing has to.
  it("shows a file in a folder the user shared", () => {
    renderBlock("/Users/casey/Photos/cat.png");

    expect(shownFiles()).toMatchInlineSnapshot(`
      [
        "/Users/casey/Photos/cat.png @ /Users/casey/Photos/cat.png @ instrument://computer-test/Users/casey/Photos/cat.png?version=1",
      ]
    `);
  });

  // A trailing slash names a folder, and a folder is not a file the grid can
  // draw a preview of: asked for one, the channel answers 404, which is a
  // card reading "Missing" over a folder sitting where the reply said it was.
  it("keeps a folder out of the grid and names it beside", () => {
    renderBlock(
      "/Users/casey/Instrument/backups/\n/Users/casey/Instrument/report.html",
    );

    expect(shownFiles()).toMatchInlineSnapshot(`
      [
        "/Users/casey/Instrument/report.html @ /Users/casey/Instrument/report.html @ instrument://computer-test/Users/casey/Instrument/report.html?version=1",
      ]
    `);
    expect(screen.getByRole("button", { name: "Open backups" })).toBeTruthy();
  });

  it("takes the grid's folder bucketing off, which drops anything outside the chat's folder", () => {
    renderBlock("output/chart.png");

    expect(screen.getByRole("list").dataset.preserveOrder).toBe("true");
  });

  // Whether the bytes are there is a question with a different answer every
  // minute, so the card is drawn either way and the click is what finds out.
  // An image answers it on its own: the thumbnail 404s onto the fallback card.
  it("draws a card for a path with nothing behind it", () => {
    renderBlock("output/gone.png");

    expect(shownFiles()).toMatchInlineSnapshot(`
      [
        "output/gone.png @ /Users/casey/tasks/a-task/output/gone.png @ instrument://computer-test/Users/casey/tasks/a-task/output/gone.png?version=1",
      ]
    `);
  });

  // A person writes a Windows file by its drive, and a reply may hand that
  // back: it is the same file as the shell's spelling of it.
  it.each([
    String.raw`C:\Users\sam\Documents\sp ace\notes.txt`,
    "c:/Users/sam/Documents/sp ace/notes.txt",
  ])("shows a Windows file named by its drive: %s", (path) => {
    renderBlock(path);

    expect(shownFiles()).toEqual([
      "/c/Users/sam/Documents/sp ace/notes.txt @ /c/Users/sam/Documents/sp ace/notes.txt @ instrument://computer-test/c/Users/sam/Documents/sp ace/notes.txt?version=1",
    ]);
  });

  // The paths come from model output, so a traversal or a stray backslash can
  // turn up among them. Nothing this app can do with one, so it draws no card
  // claiming otherwise.
  it.each([
    "../../etc/passwd",
    String.raw`work\keys.txt`,
    String.raw`C:\Users\..\keys.txt`,
  ])("refuses %s, which is not a path it can address", (path) => {
    const { container } = renderBlock(path);

    expect(container.innerHTML).toBe("");
  });

  // Mid-stream the last line is a path the model is still typing, and drawing
  // it would put up a card for `output/ch` and replace it on every keystroke.
  it("draws only the lines a streaming fence has finished", () => {
    renderBlock("output/chart.png\noutput/gon", { isArriving: true });

    expect(shownFiles()).toMatchInlineSnapshot(`
      [
        "output/chart.png @ /Users/casey/tasks/a-task/output/chart.png @ instrument://computer-test/Users/casey/tasks/a-task/output/chart.png?version=1",
      ]
    `);
  });

  // Not drawn, but not ignored either: the grid holds the room the card will
  // need, so the finished line lands into space that is already there rather
  // than pushing the reply down as the turn ends.
  it.each(["output/second.png", "output/notes.md"])(
    "hands over the line being typed once it names something to reserve: %s",
    (line) => {
      renderBlock(`output/chart.png\n${line}`, { isArriving: true });

      expect(screen.getByRole("list").dataset.pending).toBe(line);
    },
  );

  // A card is reserved by its kind, and until an extension arrives there is no
  // kind to reserve -- nor any way to tell a path from a sentence. A folder
  // takes a grid of its own, which holds no room.
  it.each(["output/ch", "output/drafts/"])(
    "reserves nothing for %s, which names no card",
    (line) => {
      renderBlock(`output/chart.png\n${line}`, { isArriving: true });

      expect(screen.getByRole("list").dataset.pending).toBe("");
    },
  );

  it("renders nothing while a fence with no finished line streams in", () => {
    const { container } = renderBlock("output/ch", { isArriving: true });

    expect(container.innerHTML).toBe("");
  });

  // The first line of a fence is the whole of it for a moment, and a fence
  // that opens with an image should hold its room from that moment.
  it("reserves for the first line of a fence that has finished none", () => {
    renderBlock("output/chart.png", { isArriving: true });

    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("list").dataset.pending).toBe("output/chart.png");
  });

  it("holds the room of every file until where they are is known", () => {
    places.areAnswered = false;
    renderBlock("output/chart.png\noutput/notes.md");
    places.areAnswered = true;

    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("list").dataset.pending).toBe(
      "output/chart.png output/notes.md",
    );
  });

  it("ignores a stray line that was never meant as a path", () => {
    renderBlock("Here are your files\noutput/chart.png");

    expect(shownFiles()).toMatchInlineSnapshot(`
      [
        "output/chart.png @ /Users/casey/tasks/a-task/output/chart.png @ instrument://computer-test/Users/casey/tasks/a-task/output/chart.png?version=1",
      ]
    `);
    expect(screen.queryByText(/Here are your files/u)).toBeNull();
  });

  it("renders nothing outside a task, which is what an asset URL needs", () => {
    const { container } = renderBlock("output/chart.png", { inTask: false });

    expect(container.innerHTML).toBe("");
  });
});
