import type * as RPCClient from "@/client/rpc/client";
import { ariaSnapshot } from "@/tests/aria-snapshot";
import { renderInBrowser } from "@/tests/render-browser";
import { ChatIdSchema } from "@instrument-org/workspace/client";
import { afterEach, expect, test, vi } from "vitest";

import { AgentFilesBlock } from "./agent-files-block";
import { FilesLayoutContext } from "./files-layout-context";
import { MarkdownChatContext } from "./markdown-chat-context";
import { ThemeProvider } from "./theme-provider";

// Where the chat's files are, answered without a chat: every path under one
// folder, so the fence has somewhere to read a file from, except one under
// another computer's home, which has no place here, and one still being asked
// after, which has no answer.
vi.mock("@/client/hooks/use-host-paths", () => ({
  useHostPaths: (_chatId: unknown, filePaths: readonly string[]) =>
    Object.fromEntries(
      filePaths
        .filter((filePath) => !filePath.startsWith("unanswered/"))
        .map((filePath) => [
          filePath,
          filePath.startsWith("/Users/other-mac-user/")
            ? null
            : `/Users/casey/tasks/quarterly-numbers/${filePath}`,
        ]),
    ),
}));
// One on that computer's Desktop is a file only it has, and so is one it left
// in the chat's work folder, whose path has a place here with nothing at it.
vi.mock("@/client/hooks/use-computers-holding", () => ({
  useComputersHolding: (_chatId: unknown, filePaths: readonly string[]) =>
    Object.fromEntries(
      filePaths
        .filter(
          (filePath) =>
            filePath.startsWith("/Users/other-mac-user/Desktop/") ||
            filePath.startsWith("left-there/"),
        )
        .map((filePath) => [filePath, "Other Mac"]),
    ),
}));
// As the app window has it, whatever system the test runs on.
vi.mock(import("@/client/lib/show-in-files"), async (importOriginal) => ({
  ...(await importOriginal()),
  hasFilesView: () => true,
  showInFolderLabel: () => "Show in Files",
}));
// The main process keeps no drawing's picture, so a drawing is exported here.
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const actual = await importOriginal<typeof RPCClient>();
  const drawingRoutes: Record<PropertyKey, unknown> = {
    drawingPicture: { call: () => Promise.resolve(null) },
    keepDrawingPicture: { call: () => Promise.resolve() },
  };
  const files = new Proxy(actual.rpcClient.files, {
    get: (target, key, receiver) =>
      drawingRoutes[key] ?? Reflect.get(target, key, receiver),
  });
  return {
    ...actual,
    rpcClient: new Proxy(actual.rpcClient, {
      get: (target, key, receiver) =>
        key === "files" ? files : Reflect.get(target, key, receiver),
    }),
  };
});
vi.mock(import("@/client/lib/computer-file-url"), async (importOriginal) => ({
  ...(await importOriginal()),
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) =>
    `http://files.example.test${hostPath}`,
  getComputerThumbnailUrl: () => "",
  thumbnailUrlAtSize: (url: string) => url,
}));

/**
 * What a ```files fence lays out, which jsdom cannot answer: with no layout
 * engine every tile is zero by zero and the numbers below are all the same
 * number.
 *
 * Two things are measured. The grid's height as the fence arrives, because the
 * last line is held back until its closing fence arrives, so any height that
 * lands there is height the reader has to go and find. And how the cards stand
 * at two column widths, because the rule that sets it is a container query and
 * the same grid is drawn in a message column, a pane, and a card.
 *
 * The third thing is not a measurement at all: what the grid *is*, to anything
 * that reads structure rather than pixels -- a screen reader, or a script
 * driving the app.
 */

// Either side of the breakpoint file cards go two across at, @lg at 32rem.
const NARROW = 380;
const WIDE = 640;

function drawFence(
  content: string,
  {
    chatColumn = false,
    isArriving = false,
    layout = "grid",
    width = WIDE,
  }: {
    chatColumn?: boolean;
    isArriving?: boolean;
    layout?: "grid" | "list";
    width?: number;
  } = {},
) {
  return renderInBrowser(
    <ThemeProvider>
      <div style={{ width }}>
        <MarkdownChatContext
          value={{
            chatId: ChatIdSchema.parse("quarterly-numbers"),
          }}
        >
          <FilesLayoutContext.Provider value={layout}>
            <AgentFilesBlock
              chatColumn={chatColumn}
              content={content}
              isArriving={isArriving}
            />
          </FilesLayoutContext.Provider>
        </MarkdownChatContext>
      </div>
    </ThemeProvider>,
  );
}

/**
 * A file channel that answers every probe the same way. The channel the tests
 * name does not exist, so left alone a probe fails as a network error, which
 * a card reads as "nothing known"; this is how a test says the file is gone.
 */
function originAnswering(status: number) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(null, { status }))),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function fenceHeight(content: string, isArriving: boolean) {
  const { container } = await drawFence(content, { isArriving });

  return Math.round(container.getBoundingClientRect().height);
}

test("names every file it draws, in the tree and not just on screen", async () => {
  // Not a measurement: the roles and accessible names a screen reader is handed,
  // and the same tree a script driving the app has to find its way around by.
  // A card whose name goes missing lays out exactly as it did before, so it is
  // a failure neither the heights above nor the widths below can see.
  //
  // One line per file and nothing else: every file a fence names is drawn, and
  // the grid offers no control of its own. The icons are decorative and hidden
  // as such, so what is left is exactly the set of things that can be
  // addressed.
  const { locator } = await drawFence(
    "output/revenue.png\noutput/notes.md\noutput/clip.mp4",
  );

  // The picture's host never resolves, so the image is in the tree until its
  // load fails and the card draws its mark instead. Snapshot after that.
  await expect
    .poll(() => locator.element().querySelector("img"), { timeout: 10_000 })
    .toBeNull();
  await expect(ariaSnapshot(locator)).resolves.toMatchInlineSnapshot(`
    "- button "Open revenue.png"
    - text: revenue.png
    - button "Show in Files"
    - button "Open clip.mp4"
    - text: clip.mp4
    - button "Show in Files"
    - button "Open notes.md"
    - text: notes.md Markdown
    - button "Actions for notes.md""
  `);
});

test("says a file is missing, keeps its line where the reply put it, and offers nothing to press", async () => {
  // A transcript is a record of what a reply handed over; a file gone since
  // is drawn as gone rather than dropped. Asked of the origin once the card is
  // near the viewport, which every card in a test's viewport is. A press could
  // only end in an error, so the line stops being a control.
  originAnswering(404);
  const { getByRole, getByText } = await drawFence(
    "output/notes.md\noutput/here.txt",
    { layout: "list" },
  );

  await expect.element(getByText("here.txt")).toBeInTheDocument();
  await expect.element(getByText("Missing").first()).toBeInTheDocument();
  expect(getByText("Missing").all()).toHaveLength(2);
  await expect
    .element(getByRole("button", { name: /here\.txt/ }))
    .toBeDisabled();
});

test.each(["grid", "list"] as const)(
  "draws a file with no place on this computer as missing, in the %s layout",
  async (layout) => {
    // A chat read on another computer names its files under that computer's
    // home. The fence still shows what the reply handed over, beside the
    // file that is here.
    originAnswering(206);
    const { getByText } = await drawFence(
      "/Users/other-mac-user/Instrument/Chats/Dinner/plan.md\noutput/here.txt",
      { layout },
    );

    await expect.element(getByText("plan.md")).toBeInTheDocument();
    await expect.element(getByText("here.txt")).toBeInTheDocument();
    expect(getByText("Missing").all()).toHaveLength(1);
  },
);

test.each([
  ["grid", "/Users/other-mac-user/Desktop/draft.md"],
  ["list", "/Users/other-mac-user/Desktop/draft.md"],
  ["grid", "left-there/draft.md"],
  ["list", "left-there/draft.md"],
] as const)(
  "says which computer has a file only it has, in the %s layout, by %s",
  async (layout, path) => {
    originAnswering(404);
    const { getByText } = await drawFence(path, { layout });

    await expect.element(getByText("draft.md")).toBeInTheDocument();
    await expect.element(getByText("On Other Mac")).toBeInTheDocument();
    expect(getByText("Missing").all()).toHaveLength(0);
  },
);

test("draws a folder as a folder, in the place the fence gave it", async () => {
  // The origin serves files, so it has no answer for a folder but a 404 -- the
  // answer a file gives when it is gone. A folder drawn as a file is therefore
  // a line reading "Missing", with nothing where the name should be, since the
  // slash it ends in leaves the last segment empty.
  originAnswering(404);
  const { getByRole, getByText } = await drawFence(
    "/Users/casey/Instrument/notes.md\n/Users/casey/Instrument/backups/",
    { layout: "list" },
  );

  await expect.element(getByText("backups")).toBeInTheDocument();
  await expect.element(getByText("Folder")).toBeInTheDocument();
  await expect.element(getByRole("button", { name: /backups/ })).toBeEnabled();
});

test("names a file's kind beside it the way the row cards do", async () => {
  // The line's right-hand text used to be the extension upper-cased, which is
  // the filename said twice; it is the kind the row cards say.
  originAnswering(206);
  const { getByText } = await drawFence("output/notes.md\noutput/here.txt", {
    layout: "list",
  });

  await expect.element(getByText("Markdown")).toBeInTheDocument();
  await expect.element(getByText("Text file")).toBeInTheDocument();
});

test.each([
  { across: 1, width: NARROW },
  { across: 2, width: WIDE },
])(
  "stands file cards $across across in a column $width wide",
  async ({ across, width }) => {
    // Two only where each still has room for its name beside its thumbnail.
    const { container } = await drawFence(
      "output/report.md\noutput/data.csv\noutput/notes.txt",
      { width },
    );

    const cards = [
      ...container.querySelectorAll("[data-slot='files-grid-card']"),
    ].map((card) => card.getBoundingClientRect());

    expect(cards).toHaveLength(3);
    expect(cards.filter((card) => card.top === cards[0]?.top)).toHaveLength(
      across,
    );
  },
);

test("keeps a row of media the same height as its last card lands", async () => {
  // A video and an image, which is where the heights used to diverge: the
  // video card was 16:9 and the image square, so the square arriving last grew
  // the row by the difference. The line being typed reserves the tile that
  // holds the count -- and so the widths -- steady across the settle.
  const fence = "output/clip.mp4\noutput/chart.png";

  const streaming = await fenceHeight(fence, true);
  const settled = await fenceHeight(fence, false);

  expect(streaming).toBe(settled);
});

test.each(["output/chart.png", "output/clip.mp4"])(
  "keeps a lone file the same size as its card lands: %s",
  async (fence) => {
    const streaming = await fenceHeight(fence, true);
    const settled = await fenceHeight(fence, false);

    expect(streaming).toBe(settled);
  },
);

test.each([
  // The row card alone in its set, the section the line being typed starts,
  // and a row card that starts a new row of the grid.
  "output/notes.md",
  "output/chart.png\noutput/notes.md",
  "output/a.md\noutput/b.pdf\noutput/c.csv\noutput/notes.md",
])(
  "keeps a fence the same height as its last row card lands: %s",
  async (fence) => {
    const streaming = await fenceHeight(fence, true);
    const settled = await fenceHeight(fence, false);

    expect(streaming).toBe(settled);
  },
);

test("keeps a streaming fence's cards out of sight and out of reach until it closes", async () => {
  // Each card would re-lay the row as it came, moving the ones beside it out
  // from under the pointer, so they are laid out unseen and show together.
  const fence = "output/harbor.png\noutput/clip.mp4\noutput/desk.png";
  const streaming = await drawFence(fence, { isArriving: true });

  await expect.element(streaming.getByText("harbor.png")).not.toBeVisible();
  expect(
    streaming.getByRole("button", { name: "Open harbor.png" }).all(),
  ).toHaveLength(0);

  const closed = await drawFence(fence);

  await expect.element(closed.getByText("desk.png")).toBeVisible();
});

test("stands videos in the pictures' rows, in the order the fence named them", async () => {
  const { container } = await drawFence(
    "output/harbor.png\noutput/clip.mp4\noutput/notes.md\noutput/desk.png",
  );

  const rows = container.querySelectorAll("[data-slot='picture-rows']");
  expect(rows).toHaveLength(1);
  expect(
    [
      ...(rows[0]?.querySelectorAll<HTMLElement>(
        "[data-slot='picture-card'], [data-slot='video-card']",
      ) ?? []),
    ].map((card) => card.querySelector("button")?.getAttribute("aria-label")),
  ).toEqual(["Open harbor.png", "Open clip.mp4", "Open desk.png"]);
  expect(
    container.querySelectorAll("[data-slot='files-grid-media']"),
  ).toHaveLength(0);
});

test("holds a lone video at 16:9 until its own shape is known", async () => {
  const { container } = await drawFence("output/clip.mp4", { width: WIDE });

  const frame = container.querySelector<HTMLElement>(
    "[data-slot='video-card'] > span",
  );
  const box = frame?.getBoundingClientRect();
  expect(Math.round(box?.width ?? 0)).toBe(WIDE);
  expect(Math.round(box?.height ?? 0)).toBe(Math.round((WIDE * 9) / 16));
});

test("draws a drawing a reply names as a picture of it, in a media tile", async () => {
  // The scene a reply hands over, as an agent writes one: terse, no versions.
  const scene = {
    elements: [
      { height: 80, id: "box", type: "rectangle", width: 160, x: 0, y: 0 },
      { id: "label", text: "Phone", type: "text", x: 20, y: 30 },
    ],
    type: "excalidraw",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) =>
      Promise.resolve(
        (typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url
        ).endsWith(".excalidraw")
          ? Response.json(scene)
          : new Response(null, { status: 404 }),
      ),
    ),
  );

  const { container } = await drawFence("output/board.excalidraw");

  await expect
    .poll(
      () =>
        container.querySelector(
          "[data-slot='files-grid-media'] svg rect, [data-slot='files-grid-media'] svg path",
        ) !== null,
      { timeout: 20_000 },
    )
    .toBe(true);
});

test("keeps a lone card with a long name inside the conversation's column", async () => {
  // A name never wraps, so nothing but the column's width stops a long one
  // from drawing the card past the column's edge.
  const { container } = await drawFence(
    "output/shopify-headless-storefront-frameworks-comparison-final.html",
    { chatColumn: true, width: NARROW },
  );

  const card = container.querySelector("[data-slot='files-grid-card']");

  expect(
    Math.round(card?.getBoundingClientRect().width ?? 0),
  ).toBeLessThanOrEqual(NARROW);
});

test("shows a file's name and kind before its place is known, in the box its card takes", async () => {
  originAnswering(200);
  const screen = await drawFence(
    "unanswered/minutes.docx\noutput/minutes.docx",
  );
  const cards = screen.container.querySelectorAll<HTMLElement>(
    '[data-slot="files-grid-card"]',
  );
  const [placed, pending] = cards;
  expect(pending?.querySelector('[data-slot="pending-file"]')).not.toBe(null);
  expect(pending?.innerText).toBe(placed?.innerText);
  expect(pending?.offsetHeight).toBe(placed?.offsetHeight);
});
