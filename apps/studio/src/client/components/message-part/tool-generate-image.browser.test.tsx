import { renderInBrowser } from "@/tests/render-browser";
import { StoreId, type ChatId } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

// The claim here is that the card does not change height as the picture in it
// arrives or fails to, which is a measurement: jsdom has no layout and would
// report every one of these boxes as zero.
import { ToolGenerateImage } from "./tool-generate-image";

// Where the task's images are, answered without a task, at an address nothing
// serves: the card is drawn for a file the browser cannot load.
vi.mock("@/client/hooks/use-host-paths", () => ({
  useHostPaths: (_chatId: unknown, filePaths: readonly string[]) =>
    Object.fromEntries(
      filePaths.map((filePath) => [filePath, `/Users/casey/tasks/${filePath}`]),
    ),
}));
vi.mock(import("@/client/lib/computer-file-url"), async (importOriginal) => ({
  ...(await importOriginal()),
  getComputerFileUrl: ({ hostPath }: { hostPath: string }) =>
    `http://assets.invalid${hostPath}`,
  getComputerThumbnailUrl: () => "",
  thumbnailUrlAtSize: (url: string) => url,
}));

const TASK_ID = "quarterly-numbers" as ChatId;

/**
 * What the card takes, which the two fixtures below are written against.
 *
 * They go through `unknown` for the reason [frames.ts](../../routes/debug/-transcript/frames.ts)
 * gives: a tool part is a union of per-tool shapes assembled from several
 * intersections, and narrowing a literal back into one of them takes more
 * scaffolding than the fixture is worth. What the fields have to be is settled
 * by the tool that writes them, and by this file failing if they are wrong.
 */
type Part = Parameters<typeof ToolGenerateImage>[0]["part"];

// Nothing serves assets in a test, so every image here fails to load and the
// card falls back -- which is the state under test, and the state the debug
// transcript is permanently in.
const INPUT = {
  explanation: "Drawing the cover",
  filePath: "./output/cover",
  prompt: "Four quarterly bars in muted ink on paper",
};

/** The card's own header, which is where its controls appear. */
function cardHeader(card: Element) {
  return cardRow(card, 0);
}

/**
 * One of the card's three rows: header, picture, details.
 *
 * Read by position rather than by what it is made of, since the whole question
 * is whether the different things drawn there come out the same size. Counted
 * rather than assumed, so a card that stops drawing one of them says so instead
 * of quietly measuring another.
 */
function cardRow(card: Element, index: number) {
  const rows = [...card.children];
  const row = rows[index];
  if (rows.length !== 3 || !row) {
    throw new Error(`a card drew ${rows.length.toString()} rows, not 3`);
  }
  return row;
}

/** The tool has finished and written an image the card cannot draw. */
function drawn(): Part {
  return {
    input: INPUT,
    metadata: { ...partMetadata(), endedAt: new Date(2) },
    output: {
      images: [
        {
          filePath: "output/cover.png",
          height: 1024,
          modifiedAt: 0,
          sizeBytes: 1024,
          width: 1024,
        },
      ],
      modelId: "openai/gpt-image-1",
      provider: { displayName: "OpenAI", id: "openai", type: "openai" },
      sourceImages: [],
      state: "success",
      usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
    },
    state: "output-available",
    toolCallId: StoreId.ToolCallSchema.parse("call_1"),
    type: "tool-generate_image",
  } as unknown as Part;
}

/** The tool is still drawing. */
function generating(): Part {
  return {
    input: INPUT,
    metadata: partMetadata(),
    state: "input-available",
    toolCallId: StoreId.ToolCallSchema.parse("call_1"),
    type: "tool-generate_image",
  } as unknown as Part;
}

function partMetadata() {
  return {
    createdAt: new Date(0),
    id: StoreId.newPartId(),
    messageId: StoreId.newMessageId(),
    sessionId: StoreId.newSessionId(),
    startedAt: new Date(1),
  };
}

/** The box between the card's header and its details, whatever is in it. */
function pictureBox(card: Element) {
  return cardRow(card, 1);
}

/**
 * Both states at once, at one width.
 *
 * Side by side rather than one render after another, because the comparison is
 * the point: two renders would have to agree about the column they were
 * measured in as well as about the box.
 */
async function renderCards() {
  const rendered = await renderInBrowser(
    <div style={{ width: 420 }}>
      {[generating(), drawn()].map((part, index) => (
        <div data-testid={index === 0 ? "drawing" : "finished"} key={index}>
          <ToolGenerateImage id={TASK_ID} onRetry={vi.fn()} part={part} />
        </div>
      ))}
    </div>,
  );

  // The fallback only replaces the image once the browser has given up on
  // loading it, so nothing is worth measuring until it has.
  await expect
    .element(rendered.getByText("Image not available"))
    .toBeInTheDocument();

  const at = (testId: string) => {
    const card = rendered.container.querySelector(
      `[data-testid="${testId}"] > *`,
    );
    if (!card) {
      throw new Error(`no card at ${testId}`);
    }
    return card;
  };

  return { drawing: at("drawing"), finished: at("finished") };
}

// Names are kept short on purpose: a failing browser test writes a trace named
// after its own title, and the path it lands at is long enough already that a
// sentence here pushes it past what the filesystem will take -- which fails the
// whole file at the first failure and takes the cases after it down unrun.
describe("the generated image card", () => {
  // A call names its settings as fields of its own; one an earlier build
  // stored carries them in a `parameters` object, and old chats still show it.
  it.each([
    ["a call", { ...INPUT, quality: "high" }],
    ["an old call", { ...INPUT, parameters: { quality: "high" } }],
  ])("tags the quality %s asked for", async (_, input) => {
    const part = { ...generating(), input } as unknown as Part;
    const rendered = await renderInBrowser(
      <ToolGenerateImage id={TASK_ID} onRetry={vi.fn()} part={part} />,
    );

    await expect.element(rendered.getByText("Quality")).toBeInTheDocument();
    await expect.element(rendered.getByText("high")).toBeInTheDocument();
  });

  it("counts from the call's start, not from when it was opened", async () => {
    const part = generating();
    part.metadata.startedAt = new Date(Date.now() - 90_000);
    const rendered = await renderInBrowser(
      <ToolGenerateImage id={TASK_ID} onRetry={vi.fn()} part={part} />,
    );

    await expect.element(rendered.getByText(/^1m \d+s$/)).toBeInTheDocument();
  });

  // Auto has always shown as ChatGPT images, which old chats keep.
  it.each([
    ["instrument/auto-image", "ChatGPT images"],
    ["instrument/nano-banana", "Nano Banana"],
  ])("names Instrument's %s", async (modelId, name) => {
    const finished = drawn();
    const part = {
      ...finished,
      output: {
        ...(finished.output as object),
        modelId,
        provider: {
          displayName: "Instrument",
          id: "instrument",
          type: "instrument",
        },
      },
    } as unknown as Part;
    const rendered = await renderInBrowser(
      <ToolGenerateImage id={TASK_ID} onRetry={vi.fn()} part={part} />,
    );

    await expect.element(rendered.getByText(name)).toBeInTheDocument();
  });

  // The card is on screen for the whole of a generation that runs the better
  // part of a minute, so a resize when it ends lands under a reader looking
  // straight at it, and takes the rest of the transcript down with it.
  it("holds one box from drawing to failing", async () => {
    const { drawing, finished } = await renderCards();

    const whileDrawing = pictureBox(drawing).clientHeight;
    expect(whileDrawing).toBeGreaterThan(0);
    expect(pictureBox(finished).clientHeight).toBe(whileDrawing);
  });

  // The controls only appear once there is a file to act on, and they are
  // taller than the filename beside them, so the header grew by the difference
  // at the moment the picture landed -- on top of whatever the picture did.
  it("holds one header height when its controls arrive", async () => {
    const { drawing, finished } = await renderCards();

    expect(cardHeader(finished).clientHeight).toBe(
      cardHeader(drawing).clientHeight,
    );
  });

  // The card header already draws the line under the filename, and a fallback
  // carrying a rule of its own doubled it.
  it("draws no rule under the header", async () => {
    const { finished } = await renderCards();
    const box = pictureBox(finished);

    for (const element of [box, ...box.querySelectorAll("*")]) {
      expect(getComputedStyle(element).borderTopWidth).toBe("0px");
    }
  });

  // A file that will not draw is not one the panel can open either, so the
  // frame stops being a control rather than offering a zoom that goes nowhere.
  it("offers no zoom on a missing picture", async () => {
    const { finished } = await renderCards();
    const box = pictureBox(finished);

    expect([
      ...box.querySelectorAll("button"),
      ...(box.matches("button") ? [box] : []),
    ]).toEqual([]);
  });
});
