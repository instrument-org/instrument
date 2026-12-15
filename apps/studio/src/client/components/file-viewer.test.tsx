import { renderWithProviders } from "@/tests/render";
import { getComputerThumbnailUrl } from "@/client/lib/computer-file-url";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { FileViewer } from "./file-viewer";

// What is under test is the markdown preview; the header's open-with
// affordances ask the main process questions a jsdom test has no answers to.
vi.mock("../hooks/use-file-open-control", () => ({
  useFileOpenControl: () => ({}),
}));
vi.mock("./open-file-button", () => ({
  OpenFileButton: () => null,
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
  };
});
vi.mock("@/client/lib/computer-file-url", () => ({
  getComputerThumbnailUrl: vi.fn(
    () => "instrument://computer-test/artwork.psd?thumbnail=1024&version=123",
  ),
  getRemoteImageUrl: ({ hostPath, src }: { hostPath: string; src: string }) =>
    `instrument://computer-test${hostPath}?remote-image=${encodeURIComponent(src)}`,
}));
// The card for a file with no preview asks the system for its picture in the
// app's theme.
vi.mock("./theme-provider", async (importOriginal) => ({
  ...(await importOriginal()),
  useTheme: () => ({ resolvedTheme: "light" }),
}));
// The chip a blocked image stands behind hands its URL to the system browser;
// the spy is that seam.
// The file's download mark is main's to read; each test says what it found.
const { downloadMark, openExternalLinkSpy } = vi.hoisted(() => ({
  downloadMark: { mark: "marked" as "marked" | "unmarked" },
  openExternalLinkSpy: vi.fn(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    // No viewer an agent wrote, so every file shows as the app shows it.
    viewers: {
      list: {
        key: () => ["viewers"],
        queryOptions: () => ({ queryFn: () => [], queryKey: ["viewers"] }),
      },
    },
    files: {
      downloadMark: {
        queryOptions: ({ input }: { input: { path: string } }) => ({
          queryFn: () => Promise.resolve({ mark: downloadMark.mark }),
          queryKey: ["downloadMark", input.path, downloadMark.mark],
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
          mutationFn: openExternalLinkSpy,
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

// A `.md` that arrived in the chat's folder: one image of every kind the agent's
// own markdown would be allowed to fetch, plus the embedded one that stays and
// the chart the file wrote beside itself.
const MARKDOWN_FILE = [
  "# Notes",
  "![embedded](data:image/png;base64,QUJD)",
  "![remote](https://raw.githubusercontent.com/o/r/main/p.png)",
  "![loopback](http://x.localhost:11434/probe)",
  "![chart](./chart.png)",
].join("\n\n");

function renderMarkdownFile() {
  vi.stubGlobal("fetch", () => Promise.resolve(new Response(MARKDOWN_FILE)));
  return renderWithProviders(
    <FileViewer
      file={{
        filename: "notes.md",
        hostPath: "/Users/casey/tasks/a-task/output/notes.md",
        mimeType: "text/markdown",
        url: "instrument://computer-test/Users/casey/tasks/a-task/output/notes.md",
      }}
    />,
  );
}

// jsdom has no layout engine and so no scrolling; the viewer resets its
// scroll position when the view mode changes.
beforeAll(() => {
  Element.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  downloadMark.mark = "marked";
});

// A downloaded `.md` is a file someone else wrote, and an `<img>` naming a
// host is fetched the moment the preview renders, with no click in between.
describe("FileViewer markdown preview", () => {
  // The file's own chart is the one thing here that is not a request of the
  // author's choosing: the path names no origin, so resolved against the
  // document it lands where the file itself was read from. It sits in
  // `output/`, so a join from the chat's folder would have drawn the wrong URL.
  it("draws the file's own images and nothing it names a host for", async () => {
    const { container } = renderMarkdownFile();
    await screen.findByText("Notes");

    const sources = [...container.querySelectorAll("img")].map((image) =>
      image.getAttribute("src"),
    );
    expect(sources).toEqual([
      "data:image/png;base64,QUJD",
      "instrument://computer-test/Users/casey/tasks/a-task/output/chart.png",
    ]);
  });

  // A rejected source stands as a chip naming its host, and a chip with a web
  // source is a button out to the system browser -- the same trust a link in
  // the same document gets.
  it("offers a web image as a click out to the browser", async () => {
    renderMarkdownFile();
    await screen.findByText("Notes");

    expect(
      screen.getByRole("button", { name: /raw\.githubusercontent\.com/ }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /x\.localhost/ })).toBeTruthy();
    expect(screen.queryByText("./chart.png")).toBeNull();
  });

  // The click leaves the app rather than fetching in it: the URL goes to the
  // system browser and the preview still draws no image for it.
  it("hands a clicked image to the system browser", async () => {
    const { container } = renderMarkdownFile();
    await screen.findByText("Notes");

    fireEvent.click(
      screen.getByRole("button", { name: /raw\.githubusercontent\.com/ }),
    );

    await waitFor(
      () => {
        expect(openExternalLinkSpy.mock.calls[0]?.[0]).toEqual({
          url: "https://raw.githubusercontent.com/o/r/main/p.png",
        });
      },
      { interval: 1 },
    );
    const sources = [...container.querySelectorAll("img")].map((image) =>
      image.getAttribute("src"),
    );
    expect(sources).toEqual([
      "data:image/png;base64,QUJD",
      "instrument://computer-test/Users/casey/tasks/a-task/output/chart.png",
    ]);
  });
});

// A file without the download mark is the person's own: its web images are
// drawn, fetched by main on the file's own channel URL rather than by the
// renderer, and plain http still is not.
describe("FileViewer markdown preview of the person's own file", () => {
  it("draws its web image through main and refuses plain http", async () => {
    downloadMark.mark = "unmarked";
    const { container } = renderMarkdownFile();
    await screen.findByText("Notes");

    const sources = [...container.querySelectorAll("img")].map((image) =>
      image.getAttribute("src"),
    );
    expect(sources).toEqual([
      "data:image/png;base64,QUJD",
      `instrument://computer-test/Users/casey/tasks/a-task/output/notes.md?remote-image=${encodeURIComponent("https://raw.githubusercontent.com/o/r/main/p.png")}`,
      "instrument://computer-test/Users/casey/tasks/a-task/output/chart.png",
    ]);
    expect(screen.getByRole("button", { name: /x\.localhost/ })).toBeTruthy();
  });
});

describe("FileViewer starting a sound as it opens", () => {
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
      // The first case here also loads the player's chunk, which takes longer
      // than the default wait when the whole suite is running.
      await waitFor(
        () => {
          expect(view.container.querySelector("audio")).not.toBeNull();
        },
        { timeout: 10_000 },
      );
      expect(play.mock.calls.length > 0).toBe(plays);
      vi.restoreAllMocks();
      Reflect.deleteProperty(navigator, "userActivation");
    },
  );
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
    // Save as and Show in Files are on the file's menu, not on the card.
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

    await screen.findByRole("heading", { name: "Notes" });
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
