import { renderWithProviders } from "@/tests/render";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { storedWordsAtom } from "@/client/atoms/prompt-value";
import { chatHref } from "@/shared/window/window-href";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { FileViewer } from "./file-viewer";
import { GroupTabContext } from "./window/group-tab";
import { seedWindowTabsAtom } from "./window/window-tabs";

// What is under test is the markdown preview; the header's open-with
// affordances ask the main process questions a jsdom test has no answers to.
vi.mock("../hooks/use-file-open-control", () => ({
  useFileOpenControl: () => ({}),
}));
vi.mock("./open-file-button", () => ({
  OpenFileButton: () => <button type="button">Open With</button>,
}));
// The editor reads and writes the file through the main process; which
// editor a file opens in is all that is asked of it here.
vi.mock("./code-editor/code-file-editor", () => ({
  CodeFileEditor: ({
    filename,
    variant,
  }: {
    filename: string;
    variant: string;
  }) => (
    <p>
      {variant} editor for {filename}
    </p>
  ),
}));
// Zoom needs browser layout; these checks exercise preview loading and failure.
vi.mock("../hooks/use-image-panzoom", () => ({
  IMAGE_PANZOOM_VIEWPORT_CLASS: "",
  useImagePanzoom: () => ({ canReset: false }),
}));
// A table's viewer stands in as its row alone, which is what the Files
// preview's one row is built from.
vi.mock("@/client/lib/document-viewers", async (importOriginal) => {
  const { ViewerCount, ViewerToolbar } =
    await import("./document-viewers/viewer-toolbar");
  return {
    ...(await importOriginal()),
    LazyCsvViewer: () => (
      <ViewerToolbar>
        <ViewerCount>3 rows</ViewerCount>
      </ViewerToolbar>
    ),
    LazyDocxViewer: ({ url }: { url: string }) => {
      if (url.endsWith("version=half")) {
        throw new Error("Not a Word file");
      }
      return <p>The letter</p>;
    },
  };
});
vi.mock("@/client/lib/computer-file-url", () => ({
  getComputerThumbnailUrl: vi.fn(
    () => "instrument://computer-test/artwork.psd?thumbnail=1024&version=123",
  ),
  getRemoteImageUrl: ({ hostPath, src }: { hostPath: string; src: string }) =>
    `instrument://computer-test${hostPath}?remote-image=${encodeURIComponent(src)}`,
  // The file's own pictures are read at the address it is shown at, which no
  // watch follows here.
  hostPathOfComputerFileUrl: () => undefined,
  versionOfComputerFileUrl: (url: string) =>
    new URL(url).searchParams.get("version") ?? "",
}));
// The card for a file with no preview asks the system for its picture in the
// app's theme.
vi.mock("./theme-provider", async (importOriginal) => ({
  ...(await importOriginal()),
  useTheme: () => ({ resolvedTheme: "light" }),
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    files: {
      downloadMark: {
        queryOptions: ({ input }: { input: { path: string } }) => ({
          queryFn: () => Promise.resolve({ mark: "marked" }),
          queryKey: ["downloadMark", input.path],
        }),
      },
      probeMedia: {
        queryOptions: () => ({ enabled: false, queryKey: ["probeMedia"] }),
      },
    },
    utils: {
      openExternalLink: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: vi.fn(),
        }),
      },
      showFileInFolder: {
        mutationOptions: (options: object) => options,
      },
    },
    // The card for a file with no preview asks the disk for its facts.
    workspace: {
      computer: {
        describe: {
          queryOptions: () => ({ enabled: false, queryKey: ["describe"] }),
        },
        places: {
          queryOptions: () => ({ enabled: false, queryKey: ["places"] }),
        },
        iCloudApp: {
          key: () => ["iCloudApp"],
          queryOptions: () => ({ enabled: false, queryKey: ["iCloudApp"] }),
        },
      },
    },
  }),
}));

// jsdom has no layout engine and so no scrolling; the viewer resets its
// scroll position when the view mode changes.
beforeAll(() => {
  Element.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("FileViewer starting a sound as it opens", () => {
  // The player is a lazy chunk; loading it cold under a full suite's load
  // can take longer than a test's own time limit.
  beforeAll(async () => {
    await import("./media-player");
  }, 30_000);

  it.each([
    { asked: true, focused: true, active: true, plays: true },
    { asked: false, focused: true, active: true, plays: false },
    { asked: true, focused: false, active: true, plays: false },
    { asked: true, focused: true, active: false, plays: false },
  ])(
    "plays: $plays when asked: $asked, focused: $focused, clicked in: $active",
    async ({ active, asked, focused, plays }) => {
      vi.spyOn(document, "hasFocus").mockReturnValue(focused);
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: { hasBeenActive: active },
      });
      const play = vi
        .spyOn(HTMLMediaElement.prototype, "play")
        .mockResolvedValue(undefined);
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(
        () => undefined,
      );
      vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(
        () => undefined,
      );
      const view = renderWithProviders(
        <FileViewer
          autoPlay={asked}
          file={{
            filename: "song.mp3",
            hostPath: "/Users/casey/Music/song.mp3",
            mimeType: "audio/mpeg",
            url: "instrument://computer-test/Users/casey/Music/song.mp3",
          }}
        />,
      );
      await waitFor(() => {
        expect(view.container.querySelector("audio")).not.toBeNull();
      });
      expect(play.mock.calls.length > 0).toBe(plays);
      vi.restoreAllMocks();
      Reflect.deleteProperty(navigator, "userActivation");
    },
  );
});

describe("FileViewer on a file caught half written", () => {
  it("shows it once it is written whole", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const letter = (version: string) => (
      <FileViewer
        file={{
          filename: "letter.docx",
          hostPath: "/letter.docx",
          url: `instrument://computer-test/letter.docx?version=${version}`,
        }}
      />
    );
    const view = renderWithProviders(letter("half"));
    // The card for a file the app can't show.
    await screen.findByRole("heading", { name: "letter.docx" });
    view.rerender(letter("whole"));
    expect((await screen.findByText("The letter")).isConnected).toBe(true);
    vi.restoreAllMocks();
  });
});

describe("FileViewer Photoshop preview", () => {
  const file = {
    filename: "artwork.psd",
    hostPath: "/artwork.psd",
    mimeType: "image/vnd.adobe.photoshop",
    url: "instrument://computer-test/artwork.psd?version=123",
  };

  it("loads the versioned system preview instead of the PSD bytes", () => {
    renderWithProviders(<FileViewer file={file} />);

    expect(getComputerThumbnailUrl).toHaveBeenCalledWith({
      hostPath: file.hostPath,
      size: 1024,
      theme: "light",
      version: "123",
    });
    expect(
      screen.getByRole("img", { name: file.filename }).getAttribute("src"),
    ).toBe("instrument://computer-test/artwork.psd?thumbnail=1024&version=123");
  });

  it("keeps the file actions available when the system cannot preview it", () => {
    // Finder's Quick Look supplies a name and path without a MIME type.
    renderWithProviders(<FileViewer file={{ ...file, mimeType: undefined }} />);

    fireEvent.error(screen.getByRole("img", { name: file.filename }));

    expect(screen.getByRole("heading", { name: file.filename })).toBeTruthy();
    // Save a Copy and Show in Files are on the file's menu, not on the card.
    expect(screen.getByRole("button", { name: "More actions" })).toBeTruthy();
  });
});

// A file with no extension says nothing of what it holds by its name, so its
// first bytes are read: a `2024` someone wrote is text, shown as text in
// Preview and in the tab that opens it.
describe("FileViewer for a file with no extension", () => {
  const file = {
    filename: "2024",
    hostPath: "/Users/casey/show/2024",
    url: "instrument://computer-test/Users/casey/show/2024",
  };
  const serve = (body: BodyInit) => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)));
  };

  it("previews UTF-8 text as text", async () => {
    serve("Plans for the year");
    renderWithProviders(<FileViewer file={file} />);

    expect(await screen.findByText("Plans for the year")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "2024" })).toBeNull();
  });

  it("opens UTF-8 text in the text editor", async () => {
    serve("Plans for the year");
    renderWithProviders(<FileViewer editable file={file} />);

    expect(await screen.findByText("text editor for 2024")).toBeTruthy();
  });

  it("leaves a file that is not text to the fallback", async () => {
    serve(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x00, 0x00]));
    renderWithProviders(<FileViewer file={file} />);

    expect(await screen.findByRole("heading", { name: "2024" })).toBeTruthy();
  });
});

// An extension nothing here knows says as little as none, so its first bytes
// are read too. A name with an extension is a format's more often than prose,
// so its text is shown as code.
describe("FileViewer for an extension it does not know", () => {
  const named = (filename: string) => ({
    filename,
    hostPath: `/Users/casey/films/${filename}`,
    url: `instrument://computer-test/Users/casey/films/${filename}`,
  });
  const serve = (body: BodyInit, headers: HeadersInit = {}) => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(body, { headers })),
    );
  };

  it("opens text in the code editor", async () => {
    serve("namespace lighthouse\n\n/// Turns the lamp.\nfn turn() {}\n");
    renderWithProviders(<FileViewer editable file={named("lamp.reel")} />);

    expect(await screen.findByText("code editor for lamp.reel")).toBeTruthy();
  });

  it.each([
    {
      body: new Uint8Array([0x89, 0x52, 0x45, 0x45, 0x4c, 0x00, 0x01]),
      file: "a binary file",
      filename: "lamp.reel",
    },
    {
      body: "namespace lighthouse",
      file: "text past the size cap",
      filename: "lamp.reel",
      headers: { "Content-Length": String(5 * 1024 * 1024 + 1) },
    },
    {
      body: "{\\rtf1\\ansi The lamp}",
      file: "text the system draws a picture of",
      filename: "lamp.rtf",
    },
  ])("shows the card for $file", async ({ body, filename, headers }) => {
    serve(body, headers);
    renderWithProviders(<FileViewer editable file={named(filename)} />);

    expect(await screen.findByRole("heading", { name: filename })).toBeTruthy();
    expect(screen.queryByText(`code editor for ${filename}`)).toBeNull();
  });
});

// Its version is when the file was written, which a rename or a move keeps. A
// tab behind another goes on with the URL it had, its path already the new one.
describe("FileViewer's note that its file was updated", () => {
  it("says a write, and nothing of a move", async () => {
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const at = (hostPath: string, address: string) => (
      <FileViewer
        file={{
          filename: "bed.xyz",
          hostPath,
          url: `instrument://computer-test${address}`,
        }}
      />
    );
    const shown = renderWithProviders(
      at("/garden/bed.xyz", "/garden/bed.xyz?version=1"),
    );
    shown.rerender(at("/yard/bed.xyz", "/garden/bed.xyz?version=1"));
    shown.rerender(at("/yard/bed.xyz", "/yard/bed.xyz?version=1"));
    expect(screen.queryByText("Updated")).toBeNull();

    shown.rerender(at("/yard/bed.xyz", "/yard/bed.xyz?version=2"));
    expect(await screen.findByText("Updated")).toBeTruthy();
    focus.mockRestore();
  });
});

// A `.ts` or `.mts` is TypeScript or an MPEG transport stream, so its first
// bytes say which.
describe("FileViewer for a .mts file", () => {
  const file = {
    filename: "clip.mts",
    hostPath: "/Users/casey/show/clip.mts",
    url: "instrument://computer-test/Users/casey/show/clip.mts",
  };
  const serve = (body: BodyInit) => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)));
  };

  it("opens TypeScript in the code editor", async () => {
    serve("export const answer = 42;");
    renderWithProviders(<FileViewer editable file={file} />);

    expect(await screen.findByText("code editor for clip.mts")).toBeTruthy();
  });

  it("plays a transport stream as a video", async () => {
    serve(new Uint8Array([0x47, 0x40, 0x00, 0x10, 0x00, 0x00, 0xb0, 0x0d]));
    // Silent, as a thumbnail, draws the video without asking the main process
    // what it holds.
    const { container } = renderWithProviders(
      <FileViewer file={file} silent />,
    );

    await waitFor(() => expect(container.querySelector("video")).toBeTruthy());
    expect(screen.queryByText("code editor for clip.mts")).toBeNull();
  });
});

describe("FileViewer's own head", () => {
  const named = (filename: string) => ({
    filename,
    hostPath: `/Users/casey/${filename}`,
    url: `instrument://computer-test/Users/casey/${filename}`,
  });
  const appsButton = () => screen.queryByRole("button", { name: "Open With" });

  it("has the apps as a button only over a file it can't show", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("Plans")));
    const shown = renderWithProviders(<FileViewer file={named("plans.txt")} />);
    await screen.findByText("Plans");
    expect(appsButton()).toBeNull();
    shown.unmount();

    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(new Uint8Array([0x50, 0x00]))),
    );
    renderWithProviders(<FileViewer file={named("plans.xyz")} />);
    await waitFor(() => expect(appsButton()).toBeTruthy());
  });
});

describe("a file open beside a chat", () => {
  const chatId = ChatIdSchema.parse("2026-12-10-file-beside");
  const file = {
    filename: "artwork.psd",
    hostPath: "/Users/casey/artwork.psd",
    url: "instrument://computer-test/Users/casey/artwork.psd?version=1",
  };

  it.each<[string, () => void]>([
    [
      "⋮",
      () => {
        fireEvent.keyDown(
          screen.getByRole("button", { name: "More actions" }),
          { key: "Enter" },
        );
      },
    ],
    [
      "right-click menu",
      () => {
        fireEvent.contextMenu(screen.getByRole("img", { name: file.filename }));
      },
    ],
  ])("goes into the chat's reply box from its %s", async (_menu, raise) => {
    const { store } = renderWithProviders(
      <GroupTabContext
        value={{
          close: vi.fn(),
          id: "file",
          showPage: vi.fn(),
          step: vi.fn(),
          versionsOf: undefined,
        }}
      >
        <FileViewer file={file} />
      </GroupTabContext>,
    );
    act(() => {
      store.set(seedWindowTabsAtom, {
        activeByGroup: { g: "file" },
        besideByGroup: { g: "chat" },
        groups: {},
        tabs: [
          { group: "g", href: "/files", id: "file", kind: "screen" },
          {
            group: "g",
            href: chatHref(chatId),
            id: "chat",
            kind: "screen",
            side: 1,
          },
        ],
      });
    });
    raise();
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Add to Chat" }),
    );
    expect(store.get(storedWordsAtom({ chatId, scope: "chat" }))).toContain(
      file.hostPath,
    );
  });
});

// The Files preview: the file's name and Open at the ends of the viewer's own
// row, and no head above it.
describe("FileViewer with its name in the row", () => {
  /** Each row with an Open in it, as its words. */
  const rowsWithOpen = () =>
    screen
      .getAllByRole("button", { name: /^Open/ })
      .map((open) => open.closest("[data-headless] > *")?.textContent);

  it("draws a row of its own for a viewer with none", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("# Notes")));
    const onOpen = vi.fn();
    renderWithProviders(
      <FileViewer
        file={{
          filename: "notes.md",
          hostPath: "/Users/casey/notes.md",
          url: "instrument://computer-test/Users/casey/notes.md",
        }}
        nameInRow
        onOpen={onOpen}
      />,
    );

    await screen.findByRole("button", { name: /^Open/ });
    expect(rowsWithOpen()).toEqual([expect.stringMatching(/^notes\.mdOpen/)]);
    expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Open/ }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("puts them at the ends of the viewer's row, which takes the place of its own", async () => {
    renderWithProviders(
      <FileViewer
        file={{
          filename: "prices.csv",
          hostPath: "/Users/casey/prices.csv",
          url: "instrument://computer-test/Users/casey/prices.csv",
        }}
        nameInRow
        onOpen={vi.fn()}
      />,
    );

    await screen.findByText("3 rows");
    expect(rowsWithOpen()).toEqual([
      expect.stringMatching(/^prices\.csv3 rowsOpen/),
    ]);
  });
});
