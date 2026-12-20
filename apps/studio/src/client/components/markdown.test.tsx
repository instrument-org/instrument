import {
  type PromptDraftKey,
  storedWordsAtom,
} from "@/client/atoms/prompt-value";
import {
  type ImageSourceKind,
  MARKDOWN_IMAGE_KINDS,
  UNTRUSTED_FILE_IMAGE_KINDS,
  UNTRUSTED_TASK_FILE_IMAGE_KINDS,
} from "@/client/lib/image-policy";
import { renderWithProviders } from "@/tests/render";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { Profiler } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { ComposerDraftContext } from "./composer-draft-context";
import { FileOpenContext } from "./file-open-context";
import { Markdown } from "./markdown";
import { WindowContext, type WindowContextValue } from "./window/context";

// The chip navigates on click and the file grid reads the task it is drawn in
// from the route; the route tree itself is not what these tests are about.
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));

// The grid a ```files fence resolves to is a router-bound tree of preview cards
// with its own tests. All that is being asked here is which component the fence
// reached.
vi.mock(import("./files-grid"), async (importOriginal) => ({
  ...(await importOriginal()),
  FilesGrid: ({
    files,
  }: {
    files: { hostPath: string; chatFile?: { filePath: string } }[];
  }) => (
    <ul>
      {files.map((file) => (
        <li key={file.hostPath}>{file.chatFile?.filePath}</li>
      ))}
    </ul>
  ),
}));

// The file actions under a chip's right-click menu ask the main process what
// opens the file, which is their own tests' business. All that is asked here is
// where "Add to chat" sends the file, so the item is drawn only when offered.
vi.mock("./file-actions-menu", () => ({
  FileActionsMenuItems: ({ onAddToChat }: { onAddToChat?: () => void }) =>
    onAddToChat ? (
      <button onClick={onAddToChat} type="button">
        Add to chat
      </button>
    ) : null,
}));

// What opens a picture card's file asks the main process, which is the card's
// own tests' business.
vi.mock("@/client/hooks/use-file-open-control", () => ({
  useFileOpenControl: () => ({ open: vi.fn(), showOpen: false }),
}));

// A chip is drawn from its path, so nothing under `workspace` may be reached
// while rendering one. `utils` stays real enough for the external-link path,
// which is a different question and still needs the main process.
// A diagram asks which theme to draw in, and the real provider answers
// through `matchMedia`, which is not here.
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

// What links to other apps were opened, and the schemes the person chose to
// always open, hoisted for the mock below.
const APP_LINKS = vi.hoisted(() => ({
  always: new Set<string>(),
  opened: [] as string[],
}));

vi.mock("@/client/rpc/client", async () => {
  const { skipToken } = await import("@tanstack/react-query");
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      // No tab has opened any page here, so a bare address is never a title.
      history: {
        live: {
          title: {
            experimental_liveOptions: ({ input }: { input: unknown }) => ({
              queryFn: skipToken,
              queryKey: ["history", "title", input],
            }),
          },
        },
      },
      utils: {
        // Only Visual Studio Code is installed, and it has no icon to show.
        appForLink: {
          queryOptions: ({ input }: { input: { url: string } }) => ({
            queryFn: () =>
              input.url.startsWith("vscode:")
                ? { iconUrl: null, name: "Visual Studio Code" }
                : null,
            queryKey: ["appForLink", input],
          }),
        },
        // Answers as the main process does: unasked, a link opens only when
        // its scheme was always opened before.
        openAppLink: {
          call: ({ answer, url }: { answer?: string; url: string }) => {
            const scheme = new URL(url).protocol;
            if (answer === "always") {
              APP_LINKS.always.add(scheme);
            }
            if (!answer && !APP_LINKS.always.has(scheme)) {
              return Promise.resolve({ opened: false });
            }
            APP_LINKS.opened.push(url);
            return Promise.resolve({ opened: true });
          },
        },
        openExternalLink: { mutationOptions: () => ({ mutationFn: vi.fn() }) },
      },
      get workspace(): never {
        throw new Error(
          "a rendering file link resolved a file over the network",
        );
      },
    }),
  };
});

// The channel a person's viewers read a file through, hoisted for the mock
// below it: a `vi.mock` factory runs before the module's own bindings exist.
const FILE_BASE = vi.hoisted(() => "instrument://computer-test");

// Where the chat's files are, answered without a chat: every path under the
// chat's own folder, which is what a message's image needs to be drawn at all.
vi.mock("@/client/hooks/use-host-paths", () => ({
  useHostPaths: (chatId: unknown, filePaths: readonly string[]) =>
    chatId === undefined
      ? {}
      : Object.fromEntries(
          filePaths.map((filePath) => [
            filePath,
            `/Users/casey/tasks/a-task/${filePath}`,
          ]),
        ),
}));
// No folder listing is cached here, which is all a document's picture asks
// of the workspace before its file's watch answers.
vi.mock("@/client/lib/live-computer-folder", () => ({
  listedModifiedAt: () => undefined,
}));
vi.mock("@/client/lib/computer-file-url", () => ({
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) =>
    `${FILE_BASE}${hostPath}`,
  hostPathOfComputerFileUrl: (url: string) =>
    url.startsWith(`${FILE_BASE}/`) ? url.slice(FILE_BASE.length) : undefined,
}));

// The first document in a run that carries HTML pays to load the parser behind
// `rehype-raw`, which is the largest thing this component fetches. Under a full
// suite that outlasts `waitFor`'s default, and the test reads the render from
// before the plugins arrived.
const RAW_HTML_TIMEOUT = 10_000;

const TASK_ID = ChatIdSchema.parse("a-task");

function renderMarkdown(markdown: string) {
  return renderWithProviders(<Markdown markdown={markdown} chatId={TASK_ID} />);
}

/**
 * The preload bridge carrying the drag channel, which the shared stub leaves
 * off because it is optional and absent outside Electron. Without it the hook
 * correctly reports a surface as undraggable, which is what the sibling case
 * below asserts.
 */
function withFileDragBridge() {
  const api = window.api;
  Object.defineProperty(window, "api", {
    configurable: true,
    value: { ...api, startFileDrag: vi.fn() },
  });
  onTestFinished(() => {
    Object.defineProperty(window, "api", { configurable: true, value: api });
  });
}

describe("Markdown links", () => {
  it("opens a file: link to a shared folder, which the chat file index never holds", () => {
    renderMarkdown(
      "Created [`August.md`](file:///Users/sam/Documents-Test%202/August.md) in Test 2.",
    );

    expect(
      screen.getByRole("button", { name: "August.md" }).dataset.filePath,
    ).toBe("/Users/sam/Documents-Test 2/August.md");
  });

  // A reply taught to link a task as `instrument://task/<id>` links a file the
  // same way, and the path in it is the file it meant.
  it("opens an app link to a file as that file", () => {
    renderMarkdown(
      "Added them to [2026-09-23.md](instrument://file//Users/sam/Journal/2026-09-23.md).",
    );

    expect(
      screen.getByRole("button", { name: "2026-09-23.md" }).dataset.filePath,
    ).toBe("/Users/sam/Journal/2026-09-23.md");
  });

  // The address's own query and fragment are the place in the page, which
  // comes with the file to whatever opens it, from the app's own address and
  // from a `file:` URL alike.
  it.each([
    "instrument://file/Users/sam/wireframes/x.html?frame=2#notes",
    "file:///Users/sam/wireframes/x.html?frame=2#notes",
  ])(
    "opens a link to a place in a page's file as that file, at the place: %s",
    (href) => {
      const openFile = vi.fn();
      renderWithProviders(
        <FileOpenContext value={openFile}>
          <Markdown markdown={`See [frame 2](${href}).`} chatId={TASK_ID} />
        </FileOpenContext>,
      );

      const chip = screen.getByRole("button", { name: "frame 2" });
      expect(chip.dataset.filePath).toBe("/Users/sam/wireframes/x.html");
      fireEvent.click(chip);
      expect(openFile).toHaveBeenCalledWith("/Users/sam/wireframes/x.html", {
        place: "?frame=2#notes",
      });
    },
  );

  // A Windows file URL keeps its drive as the path's first segment
  // (`/C:/Users/...`), which names nothing; the conversation's folders are
  // reached by the shell's spelling of a drive, `/c/Users/...`.
  it.each([
    "file:///C:/Users/sam/show/2024",
    "instrument://file/C:/Users/sam/show/2024",
  ])("opens a link to a Windows file by its shell path: %s", (href) => {
    renderMarkdown(`[Open the file](${href})`);

    expect(
      screen.getByRole("button", { name: "Open the file" }).dataset.filePath,
    ).toBe("/c/Users/sam/show/2024");
  });

  // A person writes a Windows file by its drive, and a reply may link one
  // that way: it is the same file as the shell's spelling of it.
  it.each([
    "C:/Users/sam/Documents/sp%20ace/notes.txt",
    "c:/Users/sam/Documents/sp%20ace/notes.txt",
    "<C:\\Users\\sam\\Documents\\sp ace\\notes.txt>",
  ])("opens a link to a Windows file by its drive: %s", (href) => {
    renderMarkdown(`[notes.txt](${href})`);

    expect(
      screen.getByRole("button", { name: "notes.txt" }).dataset.filePath,
    ).toBe("/c/Users/sam/Documents/sp ace/notes.txt");
  });

  // A model links a file in a folder with spaces by its bare path, which
  // Markdown alone would end at the first space and leave as text.
  it.each([
    String.raw`C:\Users\sam\Documents\My Chats\handoff-notes.md`,
    "C:/Users/sam/Documents/My Chats/handoff-notes.md",
    "/c/Users/sam/Documents/My Chats/handoff-notes.md",
  ])("opens a link to a file path with spaces: %s", (href) => {
    renderMarkdown(`The notes are updated: [handoff-notes.md](${href}).`);

    expect(
      screen.getByRole("button", { name: "handoff-notes.md" }).dataset.filePath,
    ).toBe("/c/Users/sam/Documents/My Chats/handoff-notes.md");
  });

  // Markdown reads `\\` in a link as one backslash, so a share reaches the
  // link only with its backslashes doubled.
  it("opens a link to a file on a network share by its shell path", () => {
    renderMarkdown(String.raw`[shot.png](<\\\\nas\\photos\\shot.png>)`);

    expect(
      screen.getByRole("button", { name: "shot.png" }).dataset.filePath,
    ).toBe("//nas/photos/shot.png");
  });

  it("opens a task-relative link", () => {
    renderMarkdown("Wrote [`notes.md`](output/notes.md).");

    expect(
      screen.getByRole("button", { name: "notes.md" }).dataset.filePath,
    ).toBe("output/notes.md");
  });

  // The chip names a file on disk, so it is a handle for dragging that file out
  // to the desktop, the same as the file grid's cards and the pane's header.
  it("makes a chip for a chat file draggable", () => {
    withFileDragBridge();
    renderMarkdown("Wrote [`notes.md`](output/notes.md).");

    expect(
      screen
        .getByRole("button", { name: "notes.md" })
        .getAttribute("draggable"),
    ).toBe("true");
  });

  // Reasoning and a previewed markdown file render without the ambient chat, so
  // the same chip names a path belonging to nothing anyone could be handed.
  it("leaves a chip drawn outside a chat undraggable", () => {
    renderWithProviders(
      <Markdown markdown="Wrote [`notes.md`](output/notes.md)." />,
    );

    expect(
      screen
        .getByRole("button", { name: "notes.md" })
        .getAttribute("draggable"),
    ).toBe("false");
  });

  // Nothing checks whether the file is there, so this is a chip like any other
  // and the click is what reports the miss. Worth its own case because the
  // behavior it replaced was the opposite: a path matching no file rendered as
  // prose, which hid the fact that the reply had claimed a file at all.
  it("opens a link to a file that is not there", () => {
    renderMarkdown("Wrote [`gone.md`](output/gone.md).");

    expect(screen.getByRole("button", { name: "gone.md" })).toBeDefined();
  });

  // Asserted as the absence of an anchor rather than of a link role, which an
  // `<a>` carrying the empty href the default transform leaves behind does not
  // have either: the dead anchor is the whole bug, so a test that cannot see
  // one passes whether the href reaches the shell or not.
  it("leaves a link to a traversal as plain text", () => {
    const { container } = renderMarkdown("Saved [your key](../../etc/passwd).");

    expect(container.querySelector("a")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).toContain("your key");
  });

  it("leaves a file: URL that does not parse as plain text", () => {
    const { container } = renderMarkdown("See [the doc](file://host|bad/x).");

    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("the doc");
  });

  it("still hands an http link to the browser", () => {
    renderMarkdown("See [the docs](https://example.com/a).");

    expect(screen.getByRole("link", { name: "the docs" })).toHaveProperty(
      "href",
      "https://example.com/a",
    );
  });

  it("keeps a link that opens several tabs as one tab group", () => {
    const href =
      "instrument://files?group=Compare&left=%2FUsers%2Fsam%2Fa.md&right=https%3A%2F%2Fexample.com";
    renderMarkdown(`[Compare](${href})`);

    expect(screen.getByRole("link", { name: "Compare" })).toHaveProperty(
      "href",
      href,
    );
  });

  // A change only an administrator can make is the person's, through a link
  // to the pane where they make it.
  it("keeps a link to a settings pane", () => {
    renderMarkdown(
      "[Open Date & Time settings](x-apple.systempreferences:com.apple.Date-Time-Settings.extension)",
    );

    expect(
      screen.getByRole("button", { name: "Open Date & Time settings" }).dataset
        .href,
    ).toBe("x-apple.systempreferences:com.apple.Date-Time-Settings.extension");
  });

  it("keeps a link to a settings page through the pass that sanitizes raw HTML", async () => {
    const { container } = renderMarkdown(
      "[Open Date & time settings](ms-settings:dateandtime)\n\n<details><summary>More</summary>x</details>",
    );

    await waitFor(
      () => {
        expect(container.querySelector("details")).not.toBeNull();
      },
      { timeout: RAW_HTML_TIMEOUT },
    );
    expect(
      screen.getByRole("button", { name: "Open Date & time settings" }).dataset
        .href,
    ).toBe("ms-settings:dateandtime");
  });

  it("draws a link to another app as a chip", async () => {
    renderMarkdown("Open [the project](vscode://file/Users/someone/project).");

    expect(
      (await screen.findByRole("button", { name: "the project" })).dataset.href,
    ).toBe("vscode://file/Users/someone/project");
  });

  it("asks before opening a link to another app, until told to always open it", async () => {
    APP_LINKS.always.clear();
    APP_LINKS.opened.length = 0;
    renderMarkdown("Open [the project](vscode://file/Users/someone/project).");
    const chip = () => screen.getByRole("button", { name: "the project" });
    await screen.findByRole("button", { name: "the project" });

    fireEvent.click(chip());
    await screen.findByRole("alertdialog", {
      name: "Open Visual Studio Code?",
    });
    expect(
      screen.getByText("vscode://file/Users/someone/project"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel/ }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(APP_LINKS.opened).toEqual([]);

    fireEvent.click(chip());
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", { name: /^Open Visual Studio Code/ }),
    );
    await waitFor(() => {
      expect(APP_LINKS.opened).toEqual(["vscode://file/Users/someone/project"]);
    });

    fireEvent.click(chip());
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "Always open Visual Studio Code links",
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /^Open Visual Studio Code/ }),
    );
    await waitFor(() => {
      expect(APP_LINKS.opened).toHaveLength(2);
    });
    expect(APP_LINKS.always).toEqual(new Set(["vscode:"]));

    fireEvent.click(chip());
    await waitFor(() => {
      expect(APP_LINKS.opened).toHaveLength(3);
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("leaves a link no app here opens as plain text", async () => {
    const { container } = renderMarkdown("Open [the board](nothere://board).");

    await waitFor(() => {
      expect(screen.queryByRole("button")).toBeNull();
    });
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("the board");
  });

  // Where it goes is in the tooltip and the site's icon, so the sentence reads
  // the way it was written.
  it("draws a link as its label alone", () => {
    const { container } = renderMarkdown(
      "See [the docs](https://example.com/a).",
    );

    expect(container.textContent).toBe("See the docs.");
  });

  it("draws an address as a chip", () => {
    renderMarkdown("Send it to [sam@example.com](mailto:sam@example.com).");

    expect(
      screen.getByRole("link", { name: "sam@example.com" }),
    ).toHaveProperty("href", "mailto:sam@example.com");
  });

  // A link into the app is a chip wherever it is drawn; where nothing can open
  // it, it is a mention rather than a link that goes nowhere.
  it("draws a link into the app as a chip with nothing to open outside the window", () => {
    const { container } = renderMarkdown(
      "Noted: [no stevia](instrument://memory/no-stevia).",
    );

    expect(container.textContent).toBe("Noted: no stevia.");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens a link into the app at its screen", () => {
    const openScreen = vi.fn();
    const context = {
      ask: vi.fn(),
      browser: null,
      openPage: vi.fn(),
      openPath: vi.fn(),
      openScreen,
    } satisfies WindowContextValue;
    renderWithProviders(
      <WindowContext value={context}>
        <Markdown
          markdown="I started [the hotel search](instrument://task/ses_01J9TASK)."
          chatId={TASK_ID}
        />
      </WindowContext>,
    );

    fireEvent.click(screen.getByRole("button", { name: "the hotel search" }));

    expect(openScreen).toHaveBeenCalledWith("/tasks/ses_01J9TASK");
  });

  it("opens a website open-page link to a screen at that screen", () => {
    const openScreen = vi.fn();
    const context = {
      ask: vi.fn(),
      browser: null,
      openPage: vi.fn(),
      openPath: vi.fn(),
      openScreen,
    } satisfies WindowContextValue;
    renderWithProviders(
      <WindowContext value={context}>
        <Markdown
          markdown="[Open Settings](https://tryinstrument.com/open#settings/skills)"
          chatId={TASK_ID}
        />
      </WindowContext>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));

    expect(openScreen).toHaveBeenCalledWith("/settings/skills");
  });
});

// A fence is reached through its `pre`, because that is the only element that
// knows it is one. Reached through `code`, a fence with no language was
// indistinguishable from inline code and rendered as it: one line of collapsed
// whitespace, wearing the backticks prose draws around an inline span.
describe("Markdown fences", () => {
  const fenceIn = (container: HTMLElement) => {
    const pre = container.querySelector("pre");
    if (!pre) {
      throw new Error("the fence did not render as a block");
    }
    return pre;
  };

  it.each([
    ["no language", "```\nfirst\n\nsecond\n```"],
    ["a language", "```ts\nfirst\n\nsecond\n```"],
    ["indentation instead of a fence", "    first\n\n    second"],
  ])("keeps the line structure of a block with %s", (_case, markdown) => {
    const { container } = renderMarkdown(markdown);

    expect(fenceIn(container).textContent).toBe("first\n\nsecond");
  });

  it("offers the same controls whether or not the fence names a language", () => {
    const { container } = renderMarkdown("```\ncat log.txt\n```");

    expect(
      [...container.querySelectorAll("button")].map((button) =>
        button.getAttribute("aria-label"),
      ),
    ).toEqual(["Wrap lines", "Copy code"]);
  });

  // A fence that has not closed holds part of its code, and a command copied
  // half written runs as something else once it is pasted. Only that fence
  // waits: one that closed above it in the same reply is whole.
  it.each([
    ["a fence still arriving", "Run this:\n\n```sh\nrm -rf build", true],
    ["a fence arriving inside a list", "- First:\n\n  ```sh\n  rm -rf", true],
    [
      "a longer fence holding a shorter one",
      "````md\n```sh\nrm -rf build\n```",
      true,
    ],
    ["a fence that just closed", "```sh\nrm -rf build\n```", false],
    [
      "a closed fence with prose arriving after it",
      "```sh\nrm -rf build\n```\n\nThen rebuild",
      false,
    ],
  ])("with %s, offers copying only once it closes", (_case, text, isOff) => {
    renderWithProviders(<Markdown isStreaming markdown={text} />);

    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Copy code" })
        .disabled,
    ).toBe(isOff);
  });

  // The info string says what a fence is, and it is only final once its line
  // ends: a pause after the backticks must not flash an empty code block, or
  // one labeled with half of `files`.
  it.each([
    ["only its backticks", "Here:\n\n```", false],
    ["half its language", "Here:\n\n```fi", false],
    ["its whole language", "Here:\n\n```files", false],
    ["its language inside a list", "- Here:\n\n  ```sh", false],
    ["its opening line ended", "Here:\n\n```sh\n", true],
  ])("draws a fence arriving with %s", (_case, text, isDrawn) => {
    const { container } = renderWithProviders(
      <Markdown isStreaming markdown={text} />,
    );

    expect(container.querySelector("pre") !== null).toBe(isDrawn);
    expect(container.textContent).not.toContain("fi");
  });

  it("draws a fence whose opening line never ended once the reply finished", () => {
    const { container } = renderWithProviders(<Markdown markdown={"```sh"} />);

    expect(container.querySelector("pre")).not.toBeNull();
  });

  // A finished reply that never closed its fence has nothing more coming, so
  // what the block holds is all of it.
  it("offers copying an unclosed fence once the reply has finished", () => {
    renderWithProviders(<Markdown markdown={"```sh\nrm -rf build"} />);

    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Copy code" })
        .disabled,
    ).toBe(false);
  });

  it("wraps by default, and remembers nothing once toggled off", () => {
    const { container, unmount } = renderMarkdown("```\ncat log.txt\n```");
    const toggle = screen.getByRole("button", { name: "Wrap lines" });

    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(fenceIn(container).className).toBe("");

    unmount();
    renderMarkdown("```\ncat log.txt\n```");
    expect(
      screen
        .getByRole("button", { name: "Wrap lines" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it.each([
    ["a bare path", "```ts src/foo.ts"],
    ["a title", '```ts title="src/foo.ts"'],
    ["the language slot", "```ts:src/foo.ts"],
  ])("labels a fence that names its file with %s", (_case, opening) => {
    renderMarkdown(`${opening}\nconst a = 1;\n\`\`\``);

    expect(screen.getByText("src/foo.ts")).toBeTruthy();
  });

  // The rest of an info string is a directive to some other renderer -- line
  // ranges, flags -- and naming no file it has no business labeling the block.
  it.each([
    ["a line range", "{1,3}"],
    ["a flag", "showLineNumbers"],
  ])("leaves a fence carrying %s labeled by its language", (_case, meta) => {
    renderMarkdown(`\`\`\`ts ${meta}\nconst a = 1;\n\`\`\``);

    expect(screen.getByText("TypeScript")).toBeTruthy();
  });

  // Whatever a model types in the info string is as likely to be an extension
  // or an alias as a language id, and none of the three is what a person calls
  // the language.
  it.each([
    ["ts", "TypeScript"],
    ["sh", "Shell"],
    ["yml", "YAML"],
    ["cpp", "C++"],
    ["rust", "Rust"],
  ])("writes out the language a ```%s fence names as %s", (fence, name) => {
    renderMarkdown(`\`\`\`${fence}\nx\n\`\`\``);

    expect(screen.getByText(name)).toBeTruthy();
  });

  it("labels a fence that names no language with nothing at all", () => {
    const { container } = renderMarkdown("```\ncat log.txt\n```");

    expect(container.textContent).toBe("cat log.txt");
  });

  // The fence every reply that names a file ends in, which is not code and is
  // not drawn as any of it.
  it("hands a ```files fence to the grid that draws a reply's files", () => {
    const { container } = renderMarkdown("```files\noutput/report.pdf\n```");

    expect(container.querySelector("pre")).toBeNull();
    expect(screen.getByText("output/report.pdf")).toBeTruthy();
  });

  // A files fence's last line may be a path still being typed, so it waits
  // for the fence to close, and only for that: prose arriving after a closed
  // fence leaves every card drawn.
  it.each([
    ["still open", "Here:\n\n```files\noutput/a.pdf\noutput/b.pdf", false],
    [
      "closed, with prose arriving after it",
      "Here:\n\n```files\noutput/a.pdf\noutput/b.pdf\n```\n\nThen",
      true,
    ],
  ])(
    "draws a files fence's last line once it is %s",
    (_case, text, isDrawn) => {
      renderWithProviders(
        <Markdown chatId={TASK_ID} isStreaming markdown={text} />,
      );

      expect(screen.getByText("output/a.pdf")).toBeTruthy();
      expect(screen.queryByText("output/b.pdf") !== null).toBe(isDrawn);
    },
  );

  // A mermaid fence *is* a code block until its diagram parses, and here it
  // never does. What says it was dispatched is the toolbar it came back with:
  // the diagram's, which has no wrapping to offer.
  it("hands a ```mermaid fence to the diagram it draws", () => {
    const { container } = renderMarkdown(
      "```mermaid\ngraph TD\n  A --> B\n```",
    );

    expect(
      [...container.querySelectorAll("button")].map((button) =>
        button.getAttribute("aria-label"),
      ),
    ).toEqual(["Copy code"]);
  });

  it("holds a block past the collapse threshold back until asked", () => {
    const lines = (count: number) =>
      `\`\`\`\n${Array.from({ length: count }, (_, index) => `line ${index}`).join("\n")}\n\`\`\``;

    renderMarkdown(lines(24));
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();

    renderMarkdown(lines(25));
    fireEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });
});

// What the transform does to a tree has its own tests; these are about the
// attribute surviving the trip through the rehype pipeline and out of
describe("Markdown images", () => {
  // jsdom loads no pictures, so this reads the room a web picture holds
  // before its bytes come and gives up once they have; the heights themselves
  // need a layout engine.
  it("holds a web picture's room in a chat until it loads, and not in a document", () => {
    const url = "https://raw.githubusercontent.com/o/r/main/harbor.png";
    renderMarkdown(`![Harbor](${url})`);
    const picture = screen.getByRole("img", { name: "Harbor" });

    expect(picture.classList.contains("aspect-3/2")).toBe(true);
    expect(picture.style.maxHeight).toBe("400px");

    fireEvent.load(picture);

    expect(picture.classList.contains("aspect-3/2")).toBe(false);
    expect(picture.style.maxHeight).toBe("400px");

    renderWithProviders(<Markdown markdown={`![Map](${url})`} />);
    expect(
      screen.getByRole("img", { name: "Map" }).classList.contains("aspect-3/2"),
    ).toBe(false);
  });

  it("names the picture of a chat file that could not be drawn, rather than breaking", () => {
    const { container } = renderMarkdown("![The chart](output/chart.png)");

    fireEvent.error(screen.getByRole("img"));

    // The card stays, by the file's name, with nothing drawn where the
    // picture would be.
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("chart.png")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open chart.png" })).toBeTruthy();
  });

  it("names an image from elsewhere that could not be drawn, rather than breaking", () => {
    const { container } = renderMarkdown(
      "![The chart](data:image/png;base64,AAAA)",
    );

    fireEvent.error(screen.getByRole("img"));

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("The chart")).toBeTruthy();
    // A failed image is a fact rather than an offer, so the chip is no button.
    expect(screen.queryByRole("button", { name: /The chart/ })).toBeNull();
  });

  // A person writes a Windows image by its drive, and it is the same file as
  // the shell's spelling the reply's other images use.
  it.each([String.raw`C:\Users\sam\shot.png`, "C:/Users/sam/shot.png"])(
    "draws an image named by its drive: %s",
    (src) => {
      const bySpelling = (markdown: string) =>
        renderMarkdown(markdown)
          .container.querySelector("img")
          ?.getAttribute("src");
      const shell = bySpelling("![shot](/c/Users/sam/shot.png)");
      cleanup();

      expect(shell).toBeTruthy();
      expect(bySpelling(`![shot](${src})`)).toBe(shell);
    },
  );

  it.each([
    ["in brackets", "![a](</Users/casey/My Photos/a (2).png>)"],
    ["as written", "![a](/Users/casey/My Photos/a (2).png)"],
    ["encoded", "![a](/Users/casey/My%20Photos/a%20(2).png)"],
  ])("draws an image at a path with spaces, %s", (_case, markdown) => {
    const { container } = renderMarkdown(markdown);

    expect(container.querySelector("img")?.getAttribute("src")).toContain(
      "/Users/casey/My Photos/a (2).png",
    );
  });

  it("draws an image whose name has a bare percent sign", () => {
    const { container } = renderMarkdown("![a](/Users/casey/100%.png)");

    expect(container.querySelector("img")?.getAttribute("src")).toContain(
      "/Users/casey/100%.png",
    );
  });

  // A reply routinely names the file it is still writing, so mid-turn a miss
  // says nothing about whether the image will be there.
  it("says nothing of an image the reply has not finished writing", () => {
    renderWithProviders(
      <Markdown
        isStreaming
        markdown="![The chart](output/chart.png)"
        chatId={TASK_ID}
      />,
    );

    fireEvent.error(screen.getByRole("img"));

    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByText("The chart")).toBeNull();
  });
});

/**
 * Closing a construct the text stops in the middle of is a reading of text that
 * has not all arrived, and it is only right while that is true. A file someone
 * opened has arrived in full, so a `**` in it is two asterisks the author wrote,
 * and repairing it would show them a document they do not have.
 *
 * The cost is the other half of it: the repair walks the whole string once per
 * construct it knows, and several of those walks are quadratic, so a large
 * document spends longer being mended than parsed.
 */
describe("Markdown half-written constructs", () => {
  const rendered = (markdown: string, isStreaming?: boolean) =>
    renderWithProviders(
      <Markdown isStreaming={isStreaming} markdown={markdown} />,
    ).container;

  it("closes an unterminated emphasis while the text is still arriving", () => {
    expect(
      rendered("A **half written", true).querySelector("strong")?.textContent,
    ).toBe("half written");
  });

  it("leaves a finished document as its author wrote it", () => {
    const container = rendered("A **half written");

    expect(container.querySelector("strong")).toBeNull();
    expect(container.textContent).toContain("**half written");
  });

  // Every prefix of the message, drawn as it arrives, shows no more of each
  // markup character than the finished message does: a marker shown for a
  // token as characters reads as the text stuttering.
  const MARKUP = "*_~[]`()<>!#".split("");
  const markupCounts = (text: string) =>
    MARKUP.map((mark) => text.split(mark).length - 1);

  it.each([
    "See **[Lisbon guide](https://example.com/lisbon)** for more.",
    "See *[Lisbon guide](https://example.com/lisbon)* for more.",
    "See _[Lisbon guide](https://example.com/lisbon)_ for more.",
    "See [**Lisbon guide**](https://example.com/lisbon) for more.",
    "See ***[Lisbon guide](https://example.com/lisbon)*** for more.",
    "See [the `pnpm fix` docs](https://example.com/fix) for more.",
    "**Bold with `code` inside** and *italic with **bold** inside*.",
    "- **Item one:** see [docs](https://example.com)\n- **Item two:** done",
    "1. **Step:** run `pnpm fix`\n2. Then **[open it](https://example.com)**",
    "## A **bold** heading with [a link](https://example.com)",
    "> **Note:** read [this](https://example.com) first.",
    "| Name | Link |\n| --- | --- |\n| **A** | [x](https://example.com) |",
    "Here is an image ![alt text](https://example.com/a.png) inline.",
    "Autolink <https://example.com> and https://example.com/bare too.",
  ])("streams %j without showing its markup", (markdown) => {
    const { container, rerender } = renderWithProviders(
      <Markdown markdown={markdown} />,
    );
    const finished = markupCounts(container.textContent ?? "");
    const leaks = [];
    for (let end = 1; end <= markdown.length; end++) {
      rerender(<Markdown isStreaming markdown={markdown.slice(0, end)} />);
      const shown = container.textContent ?? "";
      if (markupCounts(shown).some((count, at) => count > finished[at]!)) {
        leaks.push(shown);
      }
    }

    expect(leaks).toEqual([]);
  });

  it("bolds a link the writer bolded while its address arrives", () => {
    const strong = rendered(
      "See **[Lisbon guide](https://example.com/lis",
      true,
    ).querySelector("strong");

    expect(strong?.textContent).toBe("Lisbon guide");
  });
});

// react-markdown under the name the stylesheet looks for.
describe("Markdown streaming words", () => {
  const streamingWords = (markdown: string) => {
    const { container } = renderWithProviders(
      <Markdown isStreaming markdown={markdown} chatId={TASK_ID} />,
    );
    return [...container.querySelectorAll("[data-stream-word]")].map(
      (word) => word.textContent,
    );
  };

  it("hands every word of streaming prose to the stylesheet", () => {
    expect(streamingWords("Reading the config")).toEqual([
      "Reading",
      "the",
      "config",
    ]);
  });

  it("wraps the words of a code span and leaves a fence whole", () => {
    expect(
      streamingWords("Run `pnpm fix` first\n\n```ts\nconst x = 1;\n```\n"),
    ).toEqual(["Run", "pnpm", "fix", "first"]);
  });

  it("holds a code span's opening backtick back until its code arrives", () => {
    expect(streamingWords("Then run `")).toEqual(["Then", "run"]);
    expect(streamingWords("Then run `pnpm")).toEqual(["Then", "run", "pnpm"]);
  });

  it("holds a bold's opening marker back until its words arrive", () => {
    expect(streamingWords("Then a **")).toEqual(["Then", "a"]);
    expect(streamingWords("Then a **bold")).toEqual(["Then", "a", "bold"]);
  });

  // Each of these mounts the words before it afresh: a link's words leave the
  // paragraph for the link, and a list turning loose puts its items' words in
  // paragraphs.
  it.each([
    ["Open [the feed](https://example.com/a", ")"],
    ["1. First step\n", "\n2. Next"],
  ])(
    "leaves words already faded in shown when %j becomes %j",
    (before, after) => {
      let now = 0;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      const draw = (markdown: string) => (
        <Markdown assetVersion={before} isStreaming markdown={markdown} />
      );
      const { container, rerender } = renderWithProviders(draw(before));
      const first = [...container.querySelectorAll("[data-stream-word]")];
      now = 1000;
      rerender(draw(before + after));

      const fadingAgain = [
        ...container.querySelectorAll('[data-stream-word=""]'),
      ].filter(
        (word) =>
          !first.includes(word) &&
          first.some((old) => old.textContent === word.textContent),
      );
      expect(first.some((word) => !word.isConnected)).toBe(true);
      expect(fadingAgain).toEqual([]);
    },
  );

  // The live card draws a file's last lines, so blocks leave from the front.
  it("leaves words already faded in shown when the first block is cut away", () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    onTestFinished(() => {
      vi.restoreAllMocks();
    });
    const { container, rerender } = renderWithProviders(
      <Markdown isStreaming markdown={"# Alpha\n\nBeta two.\n\n- Gamma"} />,
    );
    const first = [...container.querySelectorAll("[data-stream-word]")];
    now = 1000;
    rerender(
      <Markdown isStreaming markdown={"Beta two.\n\n- Gamma three\n\nDelta"} />,
    );

    const fadingAgain = [
      ...container.querySelectorAll('[data-stream-word=""]'),
    ].filter(
      (word) =>
        !first.includes(word) &&
        first.some((old) => old.textContent === word.textContent),
    );
    expect(fadingAgain).toEqual([]);
  });

  it("holds a table's first row back until the row under it makes it a table", () => {
    const { container } = renderWithProviders(
      <Markdown isStreaming markdown={"One.\n\n| a | b |\n| - |"} />,
    );
    expect(container.textContent).toBe("One.");

    const table = renderWithProviders(
      <Markdown isStreaming markdown={"One.\n\n| a | b |\n| - | -"} />,
    );
    expect(table.container.querySelectorAll("th")).toHaveLength(2);
    expect(
      table.container.querySelectorAll("[data-stream-block]"),
    ).toHaveLength(1);
  });

  it("fills an options row in by cell and closes what its last cell stops in", () => {
    const { container } = renderWithProviders(
      <Markdown
        isStreaming
        markdown={"```options\n| Plan | Price |\n| - | - |\n| Basic | **fr"}
      />,
    );
    expect(
      [...container.querySelectorAll("td")].map((cell) => cell.textContent),
    ).toEqual(["Basic", "fr"]);
    expect(container.querySelector("td strong")?.textContent).toBe("fr");
  });

  it("draws a chart once its block has closed", () => {
    const chart = "```chart\n| Month | Sales |\n| - | - |\n| Jan | 4 |\n";
    const arriving = renderWithProviders(
      <Markdown isStreaming markdown={chart} />,
    );
    expect(arriving.container.querySelector("[data-slot=chart]")).toBeNull();

    const closed = renderWithProviders(
      <Markdown isStreaming markdown={`${chart}| Feb | 6 |\n\`\`\`\n\nNext`} />,
    );
    expect(
      closed.container.querySelector("[data-slot=chart][data-stream-block]"),
    ).not.toBeNull();
  });

  it("fades a code block in only while its message is arriving", () => {
    const fence = "One.\n\n```ts\nconst x = 1;\n";
    const arriving = renderWithProviders(
      <Markdown isStreaming markdown={fence} chatId={TASK_ID} />,
    );
    expect(
      arriving.container.querySelectorAll("[data-stream-block]"),
    ).toHaveLength(1);

    const settled = renderMarkdown(fence);
    expect(
      settled.container.querySelectorAll("[data-stream-block]"),
    ).toHaveLength(0);
  });

  it("wraps nothing once the text has settled", () => {
    const { container } = renderMarkdown("Reading the config");

    expect(container.querySelectorAll("[data-stream-word]")).toHaveLength(0);
  });
});

// A long document navigates by linking its own headings, which is the only
// intra-document navigation Markdown itself can express -- and the reason an
// author does not have to hand-write anchor targets to get one.
describe("Markdown heading anchors", () => {
  // jsdom has no scrolling, so what a click can be asked is which element the
  // hook resolved the fragment to. Which is the whole question: the lookup is
  // what a heading named `0700` breaks, an id selector being unable to start
  // with a digit.
  const clickThrough = (name: string) => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      scrolled.push(this);
    };
    fireEvent.click(screen.getByRole("link", { name }));
    return scrolled[0];
  };

  it("names a heading after its own text", () => {
    const { container } = renderMarkdown("## Slide map\n\nWhat follows.");

    expect(container.querySelector("h2")?.id).toBe("slide-map");
  });

  it("reaches a heading whose name is all digits", () => {
    const { container } = renderMarkdown(
      "[07:00](#0700)\n\n### 07:00\n\nWhat was said.",
    );

    expect(clickThrough("07:00")).toBe(container.querySelector("h3"));
  });

  it("reaches a target written as raw HTML under the name its author wrote", async () => {
    const { container } = renderMarkdown(
      '[jump](#t-420)\n\n<a id="t-420"></a>\n\n### 07:00',
    );

    // The sanitize pass rewrites the id, so the link and its target only meet
    // once that has happened.
    await waitFor(
      () => {
        expect(container.querySelector("#user-content-t-420")).not.toBeNull();
      },
      { timeout: RAW_HTML_TIMEOUT },
    );

    expect(clickThrough("jump")).toBe(
      container.querySelector("#user-content-t-420"),
    );
  });
});

describe("Markdown section labels", () => {
  it("marks a paragraph whose entire contents are bold", () => {
    const { container } = renderMarkdown("**Scope agreed**\n\nNext paragraph.");

    expect(container.querySelector("p")?.className).toBe(
      "markdown-section-label",
    );
  });

  it("does not mark a bold lead-in followed by ordinary text", () => {
    const { container } = renderMarkdown(
      "**Priority:** finish the renderer.\n\nNext paragraph.",
    );

    expect(container.querySelector("p")?.className).toBe("");
  });

  it("does not mark a bold sentence, which is an answer set apart", () => {
    const { container } = renderMarkdown(
      "**Lead with the kitchen table shot.**\n\n- One\n- Two",
    );

    expect(container.querySelector("p")?.className).toBe("");
  });

  it("marks a paragraph that opens with a bold line", () => {
    const { container } = renderMarkdown(
      "**Optional: Sintra**\nTake the train from Rossio.",
    );

    expect(container.querySelector("p")?.className).toBe(
      "markdown-labeled-paragraph",
    );
  });
});

describe("Markdown asides", () => {
  it("draws an alert with its type and title, and the rest under them", () => {
    const { container } = renderMarkdown(
      "> [!WARNING] Check the lease first\n> The deposit is due Friday.",
    );

    const aside = container.querySelector("aside");
    expect([
      aside?.getAttribute("data-alert"),
      aside?.firstElementChild?.textContent,
      aside?.lastElementChild?.textContent,
      container.querySelector("blockquote"),
    ]).toEqual([
      "warning",
      "Check the lease first",
      "The deposit is due Friday.",
      null,
    ]);
  });

  it("titles an alert with no words of its own by its type", () => {
    const { container } = renderMarkdown("> [!tip]\n> Pay by card.");

    expect(
      container.querySelector("aside")?.firstElementChild?.textContent,
    ).toBe("Tip");
  });

  it("keeps a quote's source line inside the quote", () => {
    const { container } = renderMarkdown(
      "> Rent is due on the first.\n> — [Lease 2026](</work/Lease 2026.pdf>)",
    );

    const source = container.querySelector("blockquote > p[data-quote-source]");
    expect(source?.textContent).toBe("Lease 2026");
    expect(container.querySelector("blockquote > p")?.textContent).toBe(
      "Rent is due on the first.",
    );
  });

  it.each([
    ["a quote that is only a link", "> [Lease](</work/Lease.pdf>)"],
    [
      "a last line with more words",
      "> Rent.\n> See [Lease](</work/Lease.pdf>) for more",
    ],
  ])("finds no source in %s", (_case, markdown) => {
    const { container } = renderMarkdown(markdown);

    expect(container.querySelector("[data-quote-source]")).toBeNull();
  });

  it("keeps an alert's marks through the pass that sanitizes raw HTML", async () => {
    const { container } = renderMarkdown(
      "> [!NOTE] Heads up\n> Words.\n\n<details><summary>More</summary>x</details>",
    );

    await waitFor(
      () => {
        expect(container.querySelector("details")).not.toBeNull();
      },
      { timeout: RAW_HTML_TIMEOUT },
    );
    expect(container.querySelector("aside")?.getAttribute("data-alert")).toBe(
      "note",
    );
  });
});

describe("an options block", () => {
  const QUOTES = [
    "| Insurer | Premium |",
    "|---|---|",
    "| Harbor Mutual | $1,842 |",
    "| 1. Pinecrest | $1,930 |",
  ].join("\n");

  it("marks the pick where it stands, from any wrapper", () => {
    const { container } = renderMarkdown(
      `:::compare pick=Pinecrest\n${QUOTES}\n:::`,
    );

    const rows = [...container.querySelectorAll("tbody tr")];
    expect(rows.map((row) => row.hasAttribute("data-picked"))).toEqual([
      false,
      true,
    ]);
    expect(container.querySelector("table")?.getAttribute("data-stack")).toBe(
      "options",
    );
  });

  it("reads a cell that starts like a list item as words", () => {
    const { container } = renderMarkdown(`\`\`\`options\n${QUOTES}\n\`\`\``);

    expect(container.querySelector("tbody tr:last-child td")?.textContent).toBe(
      "1. Pinecrest",
    );
    expect(container.querySelector("td ol")).toBeNull();
  });

  it("is the Markdown it holds when it has no table", () => {
    const { container } = renderMarkdown(
      "```options\n- Harbor\n- Pinecrest\n```",
    );

    expect(container.querySelectorAll("li")).toHaveLength(2);
  });
});

describe("a chart block", () => {
  it("draws its table as a chart with the table to copy", () => {
    const { container } = renderMarkdown(
      "```chart\n| Month | Bill |\n|---|---|\n| Jun | $182 |\n| Jul | $164 |\n| Aug | $228 |\n```",
    );

    expect(container.querySelector("[data-slot=chart]")).not.toBeNull();
    expect(container.querySelector("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Copy data" })).toBeTruthy();
  });

  it("is the table it holds when the values are words", () => {
    const { container } = renderMarkdown(
      "```chart\n| Plan | Cost |\n|---|---|\n| A | a third less |\n```",
    );

    expect(container.querySelector("[data-slot=chart]")).toBeNull();
    expect(container.querySelector("table")).not.toBeNull();
  });
});

describe("a numbers block", () => {
  it("sets each figure under its label with a true minus sign", () => {
    const { container } = renderMarkdown(
      "```figures\nRevenue: $48,200 (up 12%)\nChange: -$2,980\nA line that is no figure\n```",
    );

    expect(
      [...container.querySelectorAll("[data-slot=numbers] > div")].map(
        (figure) => [...figure.children].map((part) => part.textContent),
      ),
    ).toEqual([
      ["Revenue", "$48,200", "up 12%"],
      ["Change", "−$2,980"],
    ]);
    expect(screen.getByText("A line that is no figure").tagName).toBe("P");
  });
});

describe("Markdown math", () => {
  it.each([
    ["a single-dollar formula", "Solve $x + 1 = 3$ first.", ".katex"],
    ["a display line", "\\[ A = \\pi r^2 \\]", ".katex-display"],
  ])("draws %s in a message", async (_case, markdown, selector) => {
    const { container } = renderMarkdown(markdown);

    await waitFor(
      () => {
        expect(container.querySelector(selector)).not.toBeNull();
      },
      { timeout: RAW_HTML_TIMEOUT },
    );
  });

  it("draws a settled block's formula while the message streams", async () => {
    const { container } = renderWithProviders(
      <Markdown
        chatId={TASK_ID}
        isStreaming
        markdown={"Solve $x + 1 = 3$ first.\n\nThen the next"}
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector(".katex")).not.toBeNull();
      },
      { timeout: RAW_HTML_TIMEOUT },
    );
  });

  it.each([
    ["escaped brackets alone on a line", "\\[Insert name\\]", "[Insert name]"],
    ["single dollars", "Solve $x + 1 = 3$ first.", "Solve $x + 1 = 3$ first."],
  ])("leaves %s in a document as written", (_case, markdown, text) => {
    const { container } = renderWithProviders(
      <Markdown documentUrl={ROOT_DOCUMENT_URL} markdown={markdown} />,
    );

    expect(container.querySelector("p")?.textContent).toBe(text);
  });
});

describe("Markdown table shape", () => {
  it("marks a table with the width it fits and what it does under it", () => {
    const { container } = renderMarkdown(
      [
        "| Lender | Rate | Points | Monthly | 7-year cost with points |",
        "|---|---|---|---|---|",
        "| Lakeview Bank | 6.125% | 0.5 | $2,734 | $188,928 |",
        "| First Harbor | 6.190% | 0.25 | $2,752 | $190,418 |",
      ].join("\n"),
    );

    const frame = container.querySelector(".markdown-table-frame");
    expect([
      frame?.getAttribute("data-fit"),
      frame?.querySelector("table")?.getAttribute("data-narrow"),
      container.querySelector("td")?.getAttribute("data-label"),
    ]).toEqual(["24", "records", "Lender"]);
  });

  const MORTGAGE = [
    "| Lender | Rate | Points | Monthly | 7-year cost with points |",
    "|---|---|---|---|---|",
    "| Lakeview Bank | 6.125% | 0.5 | $2,734 | $188,928 |",
    "| First Harbor | 6.190% | 0.25 | $2,752 | $190,418 |",
  ].join("\n");
  const SPENDING = [
    "| Where | Amount |",
    "|---|---|",
    "| Rent | $1,850 |",
    "| Groceries | $612 |",
    "| Gas | $148 |",
  ].join("\n");

  it.each([
    ["still arriving", false, "", [null, null, null]],
    [
      "closed by the next block",
      true,
      "\n\nThen more",
      ["24", "records", "true"],
    ],
    ["in a settled message", false, "\n\nThen more", ["24", "records", "true"]],
  ])(
    "shapes a table only once it is whole: %s",
    (_case, isStreaming, after, expected) => {
      const { container } = renderWithProviders(
        <>
          <Markdown
            chatId={TASK_ID}
            isStreaming={isStreaming || after === ""}
            markdown={MORTGAGE + after}
          />
          <Markdown
            chatId={TASK_ID}
            isStreaming={isStreaming || after === ""}
            markdown={SPENDING + after}
          />
        </>,
      );

      const [first, second] = container.querySelectorAll(
        ".markdown-table-frame",
      );
      expect([
        first?.getAttribute("data-fit") ?? null,
        first?.querySelector("table")?.getAttribute("data-narrow") ?? null,
        second?.querySelector("table")?.getAttribute("data-bars") ?? null,
      ]).toEqual(expected);
    },
  );
});

describe("Markdown unbroken inline runs", () => {
  it("keeps a short code span whole and lets a long one wrap", () => {
    const { container } = renderMarkdown(
      "From `fern-street-bakery-2026-monthly.csv` or `a-name-far-too-long-to-keep-on-one-line.csv`.",
    );

    expect(
      [...container.querySelectorAll("code")].map((code) =>
        code.hasAttribute("data-unbroken"),
      ),
    ).toEqual([true, false]);
  });

  it("keeps an opening parenthesis on the line of the link it opens", () => {
    const { container } = renderMarkdown(
      "Section 12 of your lease ([Lease 2026](</work/Lease 2026.pdf>)) allows it.",
    );

    const kept = container.querySelector("span[data-unbroken]");
    expect(kept?.firstChild?.textContent).toBe("(");
    expect(kept?.textContent).toContain("Lease 2026");
    expect(container.querySelector("p")?.textContent).toBe(
      "Section 12 of your lease (Lease 2026) allows it.",
    );
  });
});

// HTML inside a Markdown document is drawn rather than printed, which is what a
// collapsible section, a README's sized screenshot, and GitHub's image
// attachments all depend on. None of that markup is ours -- a model wrote it,
// or it arrived in a download or a shared folder -- so what renders is an
// allow-list and everything outside it is dropped.
describe("Markdown raw HTML", () => {
  // The parser that draws it is fetched on demand, and until it lands the
  // document renders with its markup printed as text. Every case here is about
  // what the second render says, so each one waits for the source to stop
  // showing rather than asserting over whichever render it caught.
  const renderDrawn = async (markdown: string) => {
    const { container } = renderMarkdown(markdown);
    await waitFor(
      () => {
        expect(container.textContent).not.toContain("<");
      },
      { timeout: RAW_HTML_TIMEOUT },
    );
    return container;
  };

  it("draws a construct Markdown has no syntax for", async () => {
    const container = await renderDrawn(
      "<details><summary>More</summary>\n\nHidden.\n\n</details>",
    );

    expect(container.querySelector("details > summary")?.textContent).toBe(
      "More",
    );
  });

  it.each([
    ["a script", "<div><script>globalThis.owned = true</script></div>"],
    ["a frame", '<div><iframe src="https://example.com"></iframe></div>'],
    ["an inline style", '<p style="position:fixed;inset:0">text</p>'],
  ])("drops %s", async (_case, html) => {
    const container = await renderDrawn(html);

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector("[style]")).toBeNull();
  });

  // An `<a` quoted inside a script is a tag to the HTML5 parser, and one that
  // never closes: the recovery nests everything after it, to the end of the
  // document, inside the link. A transcript's whole tail was coming out as one
  // file chip -- a button that centers and clips what it holds.
  it("unwraps a link that the recovery of a stray tag wrapped around blocks", async () => {
    const { container } = renderMarkdown(
      [
        "<bash>",
        "<command>python3 - <<'PY'",
        "checks = {'has_matrix': '<table class=\"matrix\">' in p, 'links': p.count('<a href='), 'x': 1}",
        "PY</command>",
        "</bash>",
        "",
        "## Heading after",
        "",
        "A paragraph that should stand on its own.",
      ].join("\n"),
    );
    // The heredoc's `<<` is text either way, so the tag the parser unwraps is
    // what says the second render has landed.
    await waitFor(
      () => {
        expect(container.textContent).not.toContain("<bash>");
      },
      { timeout: RAW_HTML_TIMEOUT },
    );

    const paragraph = [...container.querySelectorAll("p")].find((p) =>
      p.textContent.includes("stand on its own"),
    );
    expect(paragraph).toBeDefined();
    expect(paragraph?.closest("a, button")).toBeNull();
    expect(container.querySelector("h2")?.closest("a, button")).toBeNull();
  });

  // A model spells a link to a file it just wrote as a `file:` URL, which the
  // allow-list a browser would apply does not know as a scheme.
  it("still opens a file: link in a document that holds HTML", async () => {
    await renderDrawn(
      "<p>Note.</p>\n\nWrote [`notes.md`](file:///Users/sam/Shared/notes.md).",
    );

    expect(
      screen.getByRole("button", { name: "notes.md" }).dataset.filePath,
    ).toBe("/Users/sam/Shared/notes.md");
  });

  // Turning the parser on for prose that merely holds angle brackets would cost
  // the word between them, an unknown tag being unwrapped rather than shown.
  it("leaves a type parameter in prose as the text it is", () => {
    const { container } = renderMarkdown("It returns Array<string> here.");

    expect(container.textContent).toContain("Array<string>");
  });

  // A model that ends a line with `<br>` has written the break the newline
  // after it already stands for, and honoring both leaves a blank line above
  // whatever comes next. The `kbd` is the gate: it is drawn only once the
  // parser has landed, which is also when the `br` this counts exists.
  it("reads a break written as HTML and the newline after it as one break", async () => {
    const { container } = renderMarkdown(
      "Press <kbd>K</kbd>:<br>\n![The chart](output/chart.png)",
    );

    await waitFor(
      () => {
        expect(container.querySelector("kbd")).toBeTruthy();
      },
      { timeout: RAW_HTML_TIMEOUT },
    );

    expect(container.querySelectorAll("br")).toHaveLength(1);
  });

  // The sanitize pass runs over the whole document rather than only the markup
  // it re-parsed, so a document that holds any HTML at all is one where the
  // pass decides what an ordinary `![](...)` may point at. A notebook markdown
  // cell is both at once: its attachments arrive as `data:` URIs, and a `<br>`
  // or a `<div align>` beside them is the ordinary way such a cell is written.
  it("keeps an embedded image in a document that also holds HTML", async () => {
    const container = await renderDrawn(
      "<details><summary>More</summary></details>\n\n![a](data:image/png;base64,QUJD)",
    );

    expect(
      [...container.querySelectorAll("img")].map((image) =>
        image.getAttribute("src"),
      ),
    ).toEqual(["data:image/png;base64,QUJD"]);
  });

  // A `<picture>` names an image a second way, and its `<source srcset>` is
  // fetched exactly as an `<img src>` is while being no `src` at all: the image
  // policy is asked about the `src` of an `<img>` and never sees it. So the tag
  // allow-list is where the second way closes, leaving the `<img>` that the
  // `<picture>` wrapped as the source that gets judged.
  it("drops a responsive source beside an image", async () => {
    const container = await renderDrawn(
      '<picture><source srcset="https://tracker.test/beacon.png"><img src="data:image/png;base64,QUJD"></picture>',
    );

    expect(container.querySelector("source")).toBeNull();
    expect(container.querySelector("[srcset]")).toBeNull();
    expect(
      [...container.querySelectorAll("img")].map((image) =>
        image.getAttribute("src"),
      ),
    ).toEqual(["data:image/png;base64,QUJD"]);
  });

  // The widened `src` reaches an image and stops there. Every element that
  // could execute what a `data:` URI carries is dropped whole by the tag
  // allow-list, so the two answers cannot drift apart.
  it("drops an embedded source on anything that is not an image", async () => {
    const container = await renderDrawn(
      '<p>Text.</p><iframe src="data:text/html,<b>hi</b>"></iframe>',
    );

    expect(container.querySelector("iframe")).toBeNull();
  });

  // A blank line is the one thing a doubled break is good for, so a document
  // that opens one on purpose keeps it.
  it("keeps a blank line written as two breaks", async () => {
    const { container } = renderMarkdown("Above.<br><br>Below.");

    await waitFor(
      () => {
        expect(container.querySelectorAll("br").length).toBeGreaterThan(0);
      },
      { timeout: RAW_HTML_TIMEOUT },
    );

    expect(container.querySelectorAll("br")).toHaveLength(2);
  });
});

/**
 * Which image sources reach the page.
 *
 * Markdown arrives from three places that are not the person reading it -- the
 * agent, a `.md` file in the chat's folder, and a cell of a notebook someone else
 * wrote -- and an `<img>` is fetched the moment it renders, with no click in
 * between. So what the allow-list admits is a question about the network, not
 * about layout, which is what makes it worth a test rather than an eye.
 */
function imageSources(
  markdown: string,
  imageKinds: readonly ImageSourceKind[] = MARKDOWN_IMAGE_KINDS,
): string[] {
  const { container } = renderWithProviders(
    <Markdown imageKinds={imageKinds} markdown={markdown} />,
  );
  return [...container.querySelectorAll("img")]
    .map((image) => image.getAttribute("src"))
    .filter((src) => src !== null);
}

describe("Markdown image sources", () => {
  it("renders an embedded image", () => {
    expect(imageSources("![a](data:image/png;base64,QUJD)")).toEqual([
      "data:image/png;base64,QUJD",
    ]);
  });

  // Drawn as its bytes arrive, a slow picture would fill in top to bottom.
  it("keeps an image invisible until all of it has loaded", () => {
    const { container } = renderWithProviders(
      <Markdown markdown="![a](data:image/png;base64,QUJE)" />,
    );
    const image = container.querySelector("img");
    if (!image) {
      throw new Error("no image");
    }
    expect(image.className).toContain("opacity-0");
    fireEvent.load(image);
    expect(image.className).not.toContain("opacity-0");
  });

  // A path in a task's terms names a file only through that task's layout, so
  // outside a task there is nowhere to read it from and nothing is drawn.
  it("draws nothing for a path relative to a task it is not in", () => {
    expect(imageSources("![a](./output/plot.png)")).toEqual([]);
  });

  it("renders an image from an allowed host", () => {
    expect(
      imageSources("![a](https://raw.githubusercontent.com/o/r/main/p.png)"),
    ).toEqual(["https://raw.githubusercontent.com/o/r/main/p.png"]);
  });

  it("drops an image from a host that is not on the list", () => {
    expect(imageSources("![a](https://tracker.test/pixel.png)")).toEqual([]);
  });

  // An allowed host is a host, not a string that appears somewhere in the URL.
  // Every case here names `githubusercontent.com` or `.localhost` somewhere a
  // reader's eye skips -- a path segment, a query, a fragment -- and each one
  // is a request to a host of the author's choosing.
  it.each([
    ["a path segment", "https://evil.test/x.githubusercontent.com/p.png"],
    ["a deeper path segment", "https://evil.test/a/b.github.com/p.png"],
    ["a query", "https://evil.test?a=.githubusercontent.com/p.png"],
    ["a fragment", "https://evil.test#.githubusercontent.com/p.png"],
    ["an http path segment", "http://evil.test/x.localhost/p.png"],
  ])("drops an allowed host named only in %s", (_case, src) => {
    expect(imageSources(`![a](${src})`)).toEqual([]);
  });

  // The suffix match is against the host's own end, so a domain that merely
  // opens with an allowed one is a different host and stays off.
  it("drops a host that only starts with an allowed one", () => {
    expect(
      imageSources("![a](https://x.githubusercontent.com.evil.test/p.png)"),
    ).toEqual([]);
  });

  // A notebook markdown cell is the case: a file someone else wrote, whose own
  // pictures arrive as attachments and so as bytes. Anything else there names
  // something to fetch, and opening the file is the fetch.
  describe("in a file someone else wrote", () => {
    it("still renders an embedded one", () => {
      expect(
        imageSources(
          "![a](data:image/png;base64,QUJD)",
          UNTRUSTED_FILE_IMAGE_KINDS,
        ),
      ).toEqual(["data:image/png;base64,QUJD"]);
    });

    it.each([
      [
        "a host the agent would be trusted with",
        "https://github.com/o/r/p.png",
      ],
      // Plain http on a `.localhost` host is every port on this machine as
      // far as the host tells, so what such a source reaches is whatever is
      // listening.
      ["a loopback service", "http://x.localhost:11434/api/pull?name=evil"],
      ["a path inside a task", "./output/plot.png"],
    ])("drops %s", (_case, src) => {
      expect(imageSources(`![a](${src})`, UNTRUSTED_FILE_IMAGE_KINDS)).toEqual(
        [],
      );
    });
  });

  // The allow-list names an image type rather than taking the `data:` scheme
  // whole, so the widest thing markdown from anywhere can put in an `<img>` is
  // bytes a decoder will either read as a picture or refuse.
  it("drops an embedded uri that is not an image", () => {
    expect(imageSources("![a](data:text/html;base64,PGI+aGk8L2I+)")).toEqual(
      [],
    );
  });

  // `data:` reaches an `<img>` only because `markdownUrlTransform` hands it
  // back, and it hands it back for `<img>` alone. A link is the case that
  // separates the two: clicking one passes the URI to the OS, so it stays on
  // the floor where react-markdown's own filter left it.
  it("does not let an embedded uri through as a link", () => {
    const { container } = renderWithProviders(
      <Markdown markdown="[a](data:text/html,<b>hi</b>)" />,
    );
    expect(container.querySelector('a[href^="data:"]')).toBeNull();
  });

  it.each([
    ["markdown written for this reader", MARKDOWN_IMAGE_KINDS],
    ["a file someone else wrote", UNTRUSTED_FILE_IMAGE_KINDS],
  ])("drops a protocol-relative source in %s", (_case, imageKinds) => {
    // The leading slash reads as a path on this machine, so without a check of
    // its own `//host/pixel.png` walks past every kind -- the one spelling of a
    // src that can name any host at all.
    expect(imageSources("![a](//tracker.test/pixel.png)", imageKinds)).toEqual(
      [],
    );
  });
});

/**
 * Where a relative image source in a `.md` file lands.
 *
 * A file sits in a directory, so its images mean what a browser would mean by
 * them: resolved against the document's own URL rather than joined from the
 * chat's folder. The exact URL is the assertion, because a chart beside a report in
 * `output/` is precisely the case a join from the root gets wrong while still
 * producing a URL that looks right.
 */
function chatFileImageSources(markdown: string, documentUrl: string): string[] {
  const { container } = renderWithProviders(
    <Markdown
      documentUrl={documentUrl}
      imageKinds={UNTRUSTED_TASK_FILE_IMAGE_KINDS}
      markdown={markdown}
    />,
  );
  return [...container.querySelectorAll("img")]
    .map((image) => image.getAttribute("src"))
    .filter((src) => src !== null);
}

// A report the agent wrote at the top of the task, and one it wrote in the
// folder it put its output in, each read from where it is on the computer.
// The second is what tells the two joins apart.
const TASK_ROOT = `${FILE_BASE}/Users/casey/tasks/a-task`;
const ROOT_DOCUMENT_URL = `${TASK_ROOT}/report.md`;
const NESTED_DOCUMENT_URL = `${TASK_ROOT}/output/report.md`;

describe("Markdown images in a chat's own file", () => {
  it.each([
    ["a bare name", "chart.png", `${TASK_ROOT}/chart.png`],
    ["an explicit ./", "./chart.png", `${TASK_ROOT}/chart.png`],
    ["a subfolder", "figures/chart.png", `${TASK_ROOT}/figures/chart.png`],
  ])(
    "resolves %s beside a file at the root of the chat's folder",
    (_case, src, resolved) => {
      expect(chatFileImageSources(`![a](${src})`, ROOT_DOCUMENT_URL)).toEqual([
        resolved,
      ]);
    },
  );

  it.each([
    ["a bare name", "chart.png", `${TASK_ROOT}/output/chart.png`],
    ["an explicit ./", "./chart.png", `${TASK_ROOT}/output/chart.png`],
    [
      "a bare subfolder",
      "charts/plot.png",
      `${TASK_ROOT}/output/charts/plot.png`,
    ],
    [
      "an explicit ./ subfolder",
      "./charts/plot.png",
      `${TASK_ROOT}/output/charts/plot.png`,
    ],
    [
      "a climb to a sibling",
      "../figures/chart.png",
      `${TASK_ROOT}/figures/chart.png`,
    ],
  ])("resolves %s beside a file in a subfolder", (_case, src, resolved) => {
    expect(chatFileImageSources(`![a](${src})`, NESTED_DOCUMENT_URL)).toEqual([
      resolved,
    ]);
  });

  // A climb runs out at the disk's own root rather than walking past it, and
  // however deep the `../` chain, what comes out is still a file on this
  // computer read through the same channel: a picture the reader is shown,
  // never bytes the document gets to read.
  it("cannot climb off the channel", () => {
    expect(
      chatFileImageSources(
        "![a](../../../../../../../etc/passwd.png)",
        NESTED_DOCUMENT_URL,
      ),
    ).toEqual([`${FILE_BASE}/etc/passwd.png`]);
  });

  it("draws an Obsidian image embed beside the file at its width, and a note embed as a link to the note", () => {
    const { container } = renderWithProviders(
      <Markdown
        documentUrl={NESTED_DOCUMENT_URL}
        imageKinds={UNTRUSTED_TASK_FILE_IMAGE_KINDS}
        markdown={"![[Pasted image 1.png|300]]\n\n![[Some Note]]\n"}
      />,
    );
    const images = [...container.querySelectorAll("img")];
    expect(
      images.map((image) => [image.getAttribute("src"), image.width]),
    ).toEqual([[`${TASK_ROOT}/output/Pasted%20image%201.png`, 300]]);
    expect(container.textContent).not.toContain("[[");
    expect(container.textContent).toContain("Some Note");
  });

  it("reads a file's wikilinks as links, its `==words==` as highlighted, and only `~~` as struck", () => {
    const { container } = renderWithProviders(
      <Markdown
        documentUrl={NESTED_DOCUMENT_URL}
        imageKinds={UNTRUSTED_TASK_FILE_IMAGE_KINDS}
        markdown={"See [[Posts|Launch notes]], ==this== and H~2~O, ~~gone~~.\n"}
      />,
    );
    expect(container.textContent).toBe(
      "See Launch notes, this and H~2~O, gone.",
    );
    expect(container.querySelector("mark")?.textContent).toBe("this");
    expect(
      [...container.querySelectorAll("del")].map((del) => del.textContent),
    ).toEqual(["gone"]);
  });

  // A source spelled with backslashes is the one that does not resolve to the
  // path it looks like: the URL parser reads a leading backslash as the start
  // of an authority, so `\evil.test/p.png` against an http base is that host.
  // Two things keep it on the file's own origin -- the pipeline percent-encodes
  // the backslash before it is resolved, and the resolved origin is compared
  // against the document's -- and the assertion is on the outcome, which is
  // what has to hold whichever of them is doing the work.
  it.each([
    [
      "a leading backslash",
      "\\evil.test/p.png",
      `${TASK_ROOT}/output/%5Cevil.test/p.png`,
    ],
    [
      "a backslash after a slash",
      "/\\evil.test/p.png",
      `${FILE_BASE}/%5Cevil.test/p.png`,
    ],
  ])("keeps %s on the file's own origin", (_case, src, resolved) => {
    expect(chatFileImageSources(`![a](${src})`, NESTED_DOCUMENT_URL)).toEqual([
      resolved,
    ]);
  });

  // The file is still prose someone else may have written, and an absolute
  // source in it is a host of that author's choosing. Over a loopback host
  // that is every port on this machine, which resolves to the
  // same shape a relative path does and is not the same question.
  it.each([
    ["a loopback service", "http://x.localhost:11434/probe", /x\.localhost/],
    [
      "a remote host",
      "https://raw.githubusercontent.com/o/r/main/p.png",
      /raw\.githubusercontent\.com/,
    ],
  ])("draws nothing for %s named in the file", (_case, src, host) => {
    expect(chatFileImageSources(`![a](${src})`, NESTED_DOCUMENT_URL)).toEqual(
      [],
    );
    // Offered as a click out to the system browser, and fetched by nothing
    // here: the chip names the host and opening it is the reader's own act.
    expect(screen.getByRole("button", { name: host })).toBeTruthy();
  });

  // A message sits in no directory, so its relative source is a path in the
  // task's terms, placed on the computer through the task's own layout.
  it("places a message's relative source through the task", () => {
    const { container } = renderMarkdown("![a](./output/chart.png)");

    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      `${TASK_ROOT}/output/chart.png`,
    );
  });
});

// react-markdown's sync component re-parses the whole document on every
// render, so a render is a parse. The plugin effect must therefore leave the
// state of a document that needs no optional bundle exactly where the mount
// put it: a fresh-but-identical array there defeats React's Object.is bailout,
// and every plain message in a transcript parses twice.
describe("Markdown plugin loading", () => {
  it("commits a document that needs no optional plugin exactly once", async () => {
    let commits = 0;
    renderWithProviders(
      <Profiler
        id="markdown"
        onRender={() => {
          commits += 1;
        }}
      >
        <Markdown markdown="Plain prose with **emphasis** and nothing else." />
      </Profiler>,
    );

    // Room for the re-render the effect would schedule, were it to schedule
    // one.
    await act(async () => {
      await Promise.resolve();
    });

    expect(commits).toBe(1);
  });
});

/**
 * A message still arriving is drawn a block at a time so the parser is not
 * handed the whole of it on every chunk; see `splitMarkdownBlocks`.
 *
 * The split is only allowed to change when the parsing happens, never what it
 * produces, and it stops the moment the text settles. So the test is the same
 * document read both ways: the words, the elements and their nesting have to
 * match, and the only licensed difference is the spans the word fade adds while
 * the text is moving.
 */
describe("Markdown while a message is still arriving", () => {
  const draw = (markdown: string, isStreaming?: boolean) =>
    renderWithProviders(
      <Markdown isStreaming={isStreaming} markdown={markdown} />,
    ).container;

  /**
   * The two things that have to match: which elements were built, in order, and
   * every character of text they hold.
   *
   * Read as two values rather than as serialized HTML, because the one
   * difference a split is allowed is whitespace at a block boundary -- a
   * document rendered whole puts a newline between siblings and one rendered a
   * block at a time has nowhere to put one -- and no amount of normalizing a
   * string distinguishes that from a space inside a sentence. Comparing the
   * element sequence catches anything lost, duplicated or renested, and
   * comparing text with the whitespace out catches anything dropped from a
   * word. What is left uncovered, a space lost between two words, is what
   * `splitMarkdownBlocks`' round-trip test rules out at the source.
   *
   * The word-fade spans are unwrapped first: they exist only while the text is
   * moving, so they are a difference between the two readings by design.
   */
  const reading = (container: HTMLElement) => {
    const copy = container.cloneNode(true) as HTMLElement;
    for (const span of copy.querySelectorAll("[data-stream-word]")) {
      span.replaceWith(...span.childNodes);
    }
    return {
      elements: [...copy.querySelectorAll("*")]
        .map((element) => element.tagName.toLowerCase())
        .join(" "),
      text: copy.textContent.replaceAll(/\s+/g, ""),
    };
  };

  // Deliberately not here: a document ending mid-construct. The two readings
  // differ on it by design -- one is repaired and one is shown as written --
  // which is what the case below asserts.
  const documents = {
    "a table after prose": "Before.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n",
    "html across a blank line":
      "<details>\n<summary>More</summary>\n\nInside.\n\n</details>\n\nAfter.\n",
    "prose, list, fence": "One.\n\n- a\n- b\n\n```ts\nconst x = 1;\n```\n",
    "several paragraphs": "One.\n\nTwo.\n\nThree.\n",
  };

  it.each(Object.entries(documents))(
    "reads %s the same split as whole",
    (_name, markdown) => {
      expect(reading(draw(markdown, true))).toEqual(reading(draw(markdown)));
    },
  );

  // The repair belongs to the block that is still growing and to no other, so
  // it has to still reach it once the document is in pieces.
  it("still closes what the last block stops in the middle of", () => {
    const { container } = renderWithProviders(
      <Markdown isStreaming markdown={"One.\n\nTwo is **half writ"} />,
    );

    expect(container.querySelector("strong")?.textContent).toBe("half writ");
  });

  it("leaves a settled message with no word spans at all", () => {
    expect(
      draw(documents["several paragraphs"]).querySelector("[data-stream-word]"),
    ).toBeNull();
  });
});

/**
 * A file's YAML front matter, which without a parser for it reads as markdown:
 * the closing `---` underlines every line above it into one heading.
 */
describe("Markdown front matter in a chat's own file", () => {
  const FRONT_MATTER = [
    "---",
    "title: Field notes",
    "tags: [a, b]",
    "draft: false",
    "---",
    "",
    "# Notes",
  ].join("\n");

  const panelOf = (container: HTMLElement) => {
    const panel = container.querySelector<HTMLDetailsElement>(
      "details[data-slot=front-matter]",
    );
    return {
      open: panel?.open,
      rows: [...(panel?.querySelectorAll("dt") ?? [])].map((key) => [
        key.textContent,
        key.nextElementSibling?.textContent,
      ]),
      summary: panel?.querySelector("summary")?.textContent,
    };
  };

  // Closed, named by its title, and counted: a transcript's two dozen keys
  // are one line until asked for.
  it("folds a file's front matter into a panel of its properties", () => {
    const { container } = renderWithProviders(
      <Markdown documentUrl={ROOT_DOCUMENT_URL} markdown={FRONT_MATTER} />,
    );

    expect(panelOf(container)).toEqual({
      open: false,
      rows: [
        ["title", "Field notes"],
        ["tags", '["a","b"]'],
        ["draft", "false"],
      ],
      summary: "Field notes3 properties",
    });
    expect(
      [...container.querySelectorAll("h1, h2")].map((h) => h.textContent),
    ).toEqual(["Notes"]);
  });

  it("heads the panel with a count when nothing names the file", () => {
    const { container } = renderWithProviders(
      <Markdown
        documentUrl={ROOT_DOCUMENT_URL}
        markdown={"---\nsessionId: ses_1\n---\n\nBody."}
      />,
    );

    expect(panelOf(container).summary).toBe("Properties1 property");
  });

  // A document holding raw HTML goes through the sanitize pass, which prefixes
  // the panel's id like any other; the panel has to come out the other side.
  it("survives the sanitize pass a document with raw HTML goes through", async () => {
    const { container } = renderWithProviders(
      <Markdown
        documentUrl={ROOT_DOCUMENT_URL}
        markdown={`${FRONT_MATTER}\n\n<div>raw</div>`}
      />,
    );

    await waitFor(
      () => {
        expect(container.querySelector("div > div")?.textContent).toBe("raw");
      },
      { timeout: RAW_HTML_TIMEOUT },
    );
    expect(panelOf(container).rows).toHaveLength(3);
  });

  it("keeps front matter that is not a mapping as the yaml it is", () => {
    const { container } = renderWithProviders(
      <Markdown
        documentUrl={ROOT_DOCUMENT_URL}
        markdown={"---\n- a\n- b\n---\n\nBody."}
      />,
    );

    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector("pre")?.textContent).toBe("- a\n- b");
    expect(container.querySelector("h2")).toBeNull();
  });

  // A reply that opens with a rule is a reply that opens with a rule; only a
  // file has front matter.
  it("leaves a message alone", () => {
    const { container } = renderMarkdown(FRONT_MATTER);

    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector("h2")?.textContent).toContain(
      "title: Field notes",
    );
  });
});

describe("Markdown file chips", () => {
  const CHIP = "Wrote [`notes.md`](output/notes.md).";

  // The composer under a chat's transcript edits the chat's own draft, so a
  // file added from a chip in that transcript has to land in it rather than
  // in a draft no composer shows.
  it("adds a file to the draft of the composer under the transcript", async () => {
    const draftKey: PromptDraftKey = {
      chatId: ChatIdSchema.parse("2026-10-01-chips"),
      scope: "chat",
    };
    const { store } = renderWithProviders(
      <ComposerDraftContext value={draftKey}>
        <Markdown markdown={CHIP} chatId={TASK_ID} />
      </ComposerDraftContext>,
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: "notes.md" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add to chat" }));

    expect(store.get(storedWordsAtom(draftKey))).toContain("output/notes.md");
  });

  // A task's own transcript has no composer under it, so there is nowhere
  // for the file to go that anyone would see.
  it("offers no Add to chat where no composer is drawn", async () => {
    renderMarkdown(CHIP);

    fireEvent.contextMenu(screen.getByRole("button", { name: "notes.md" }));
    await screen.findByRole("menu");

    expect(screen.queryByRole("button", { name: "Add to chat" })).toBeNull();
  });

  // The page is a place in the file, not part of its name: the chip names
  // the PDF itself, and opening it asks for that page.
  it("opens a link to a page in a PDF at that page", () => {
    const openFile = vi.fn();
    renderWithProviders(
      <FileOpenContext value={openFile}>
        <Markdown
          chatId={TASK_ID}
          markdown="See [Lease, page 4](</Users/sam/Lease/Alder Street lease.pdf#page=4>)."
        />
      </FileOpenContext>,
    );

    const chip = screen.getByRole("button", { name: "Lease, page 4" });
    expect(chip.dataset.filePath).toBe(
      "/Users/sam/Lease/Alder Street lease.pdf",
    );
    fireEvent.click(chip);

    expect(openFile).toHaveBeenCalledWith(
      "/Users/sam/Lease/Alder Street lease.pdf",
      { page: 4 },
    );
  });
});

describe("Markdown tables of pictures", () => {
  it.each([
    ["| A | B |\n| - | - |\n| ![a](a.png) | ![b](b.png) |\n", true],
    ["| Room | After |\n| - | - |\n| Kitchen | ![b](b.png) |\n", false],
    ["| A | B |\n| - | - |\n| 1 | 2 |\n", false],
  ])("%j lays out as pictures: %s", (markdown, isPictures) => {
    const { container } = renderMarkdown(markdown);
    expect(
      container.querySelector("table")?.hasAttribute("data-pictures"),
    ).toBe(isPictures);
  });
});

describe("a timeline fence", () => {
  const rows = (markdown: string, isStreaming?: boolean) => {
    const { container } = renderWithProviders(
      <Markdown
        chatId={TASK_ID}
        isStreaming={isStreaming}
        markdown={markdown}
      />,
    );
    return [...container.querySelectorAll("[role=listitem]")].map((row) =>
      [...row.children]
        .map((cell) => cell.textContent.trim())
        .filter((text) => text !== ""),
    );
  };

  it("sets each date beside what happened", () => {
    expect(
      rows(
        "```timeline\n2 Aug: You tell the landlord.\nFri 10:15 AM: **It leaks.**\n```",
      ),
    ).toEqual([
      ["2 Aug", "You tell the landlord."],
      ["Fri 10:15 AM", "It leaks."],
    ]);
    expect(screen.getByText("It leaks.").tagName).toBe("STRONG");
  });

  it.each([
    ["a directive", ":::timeline\n2 Aug: First.\n:::"],
    ["a tag", "<timeline>\n2 Aug: First.\n</timeline>"],
  ])("reads one written as %s", (_case, markdown) => {
    expect(rows(markdown)).toEqual([["2 Aug", "First."]]);
  });

  it("groups entries under a heading line", () => {
    renderWithProviders(
      <Markdown
        chatId={TASK_ID}
        markdown={
          "```timeline\n# Day 1, Friday\n4:30 PM: Leave\n# Day 2\n9:00 AM: Breakfast\n```"
        }
      />,
    );

    expect(
      screen.getAllByRole("heading").map((heading) => heading.textContent),
    ).toEqual(["Day 1, Friday", "Day 2"]);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("brackets a link to a path with spaces in an entry", () => {
    rows("```timeline\n2 Aug: [The letter](/work/My letters/one.pdf)\n```");

    expect(screen.getByRole("button", { name: /The letter/ })).toBeTruthy();
  });

  it("draws a link to a file as its chip", () => {
    rows("```timeline\n2 Aug: [The letter](letters/one.pdf)\n```");

    expect(screen.getByRole("button", { name: /The letter/ })).toBeTruthy();
  });

  it.each([
    ["a date", "13 Au", [["2 Aug", "First."]]],
    [
      "the words",
      "13 Aug: **Sec",
      [
        ["2 Aug", "First."],
        ["13 Aug", "Sec"],
      ],
    ],
  ])("waits for %s still being typed", (_case, typed, expected) => {
    expect(
      rows(`Here.\n\n\`\`\`timeline\n2 Aug: First.\n${typed}`, true),
    ).toEqual(expected);
  });
});
