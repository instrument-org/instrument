// A video's space through the real transcript, from being asked for to what
// came of it.
import { buildFrames } from "@/client/routes/debug/-transcript/frames";
import {
  type Act,
  batch,
  prose,
  stop,
  user,
} from "@/client/routes/debug/-transcript/script";
import {
  askedForVideo,
  videoCallCutOff,
  videoEvent,
  videoJob,
} from "@/client/routes/debug/-transcript/tools";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  StoreId,
  transcriptMessage,
  type VideoInTheMaking,
} from "@instrument-org/workspace/client";
import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MessageScroller,
  MessageScrollerContent,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "../ui/message-scroller";
import { Transcript } from "./transcript";
import { TranscriptRecordsContext } from "./transcript-data";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

const chatId = ChatIdSchema.parse("clip-chat");

const MINUTE_MS = 60_000;

const CLIP = {
  explanation: "Making the tree sale clip",
  filePath: "tree-sale",
  id: StoreId.newPartId(),
  prompt: "Maples at sunrise",
};
const OTHER_CLIP = {
  explanation: "Making a clip of the leaves",
  filePath: "leaves",
  id: StoreId.newPartId(),
  prompt: "Leaves in the wind",
};

const ASKED: Act[] = [
  user("Make a clip of the maples."),
  askedForVideo(CLIP),
  prose("I’m making it now."),
];
const MOVED_ON: Act[] = [
  stop(),
  user("What should the caption say?"),
  prose("Young maples, ready to plant."),
];
const MADE: Act[] = [
  stop(),
  user("", videoEvent({ id: CLIP.id, path: "tree-sale.mp4", status: "made" })),
  prose("Your clip is ready.\n\n```files\ntree-sale.mp4\n```"),
];
const REFUSED: Act[] = [
  stop(),
  user(
    "",
    videoEvent({
      id: CLIP.id,
      path: "tree-sale.mp4",
      reason: "Out of credits.",
      status: "failed",
    }),
  ),
  prose("The account is out of credits."),
];

const listed = (
  clip: typeof CLIP,
  outcome?: VideoInTheMaking["outcome"],
): VideoInTheMaking => ({
  ...videoJob(clip),
  startedAt: new Date(Date.now() - 2 * MINUTE_MS),
  ...(outcome && { outcome }),
});
const madeOutcome = {
  id: CLIP.id,
  model: videoJob(CLIP).model,
  path: "tree-sale.mp4",
  status: "made" as const,
};

/**
 * The chat after `acts`. What is returned
 * draws it further on, the messages already there the same ones.
 */
function renderChat(acts: Act[], given: Shown = {}, later: Act[] = []) {
  const startedAt = Date.now() - 5 * MINUTE_MS;
  const all =
    buildFrames([...acts, ...later], startedAt).at(-1)?.messages ?? [];
  const before = buildFrames(acts, startedAt).at(-1)?.messages.length;
  const chat = (
    count: number | undefined,
    { hasFile = true, videos = [], writtenOn }: Shown,
  ) => {
    const messages = all.slice(0, count).flatMap(
      (message) =>
        transcriptMessage(
          message,
          writtenOn === undefined
            ? undefined
            : {
                writtenOn: { device: "other", here: false, name: writtenOn },
              },
        ) ?? [],
    );
    const sessionId = messages[0]?.metadata.sessionId;
    if (!sessionId) {
      throw new Error("no session");
    }
    return (
      <TranscriptRecordsContext
        value={transcriptRecords({
          hostPathOf: (path) => (hasFile ? `/work/${path}` : null),
          videos,
        })}
      >
        <MessageScrollerProvider>
          <MessageScroller>
            <MessageScrollerViewport>
              <MessageScrollerContent>
                <Transcript
                  chatEnd={{ isWaiting: false }}
                  chatId={chatId}
                  isRunning={false}
                  messages={messages}
                  onRetry={() => undefined}
                  sessionId={sessionId}
                />
              </MessageScrollerContent>
            </MessageScrollerViewport>
          </MessageScroller>
        </MessageScrollerProvider>
      </TranscriptRecordsContext>
    );
  };
  const { rerender } = renderWithProviders(chat(before, given));
  return {
    /** The same messages, with other videos on this computer's list. */
    list: (videos: VideoInTheMaking[]) => {
      rerender(chat(before, { ...given, videos }));
    },
    /** What follows has happened, and nothing is being made. */
    tell: () => {
      rerender(chat(undefined, { ...given, videos: [] }));
    },
  };
}

interface Shown {
  hasFile?: boolean;
  videos?: VideoInTheMaking[];
  writtenOn?: string;
}

const boxes = () => [...document.querySelectorAll("[data-video-box]")];
const cards = () => [...document.querySelectorAll('[data-slot="video-card"]')];
const waits = () => [...document.querySelectorAll('[data-slot="video-wait"]')];
const page = () => document.body.textContent;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-20T09:00:00Z") });
});

describe("while it is made", () => {
  it("waits in place of the call's step, with a clock from when it was asked for", () => {
    renderChat(ASKED, { videos: [listed(CLIP)] });
    expect(waits()).toHaveLength(1);
    expect(waits()[0]?.textContent).toContain("Making a video");
    expect(waits()[0]?.textContent).toContain("2m 0s");
    expect(boxes()[0]?.textContent).toContain(videoJob(CLIP).model.name);
    expect(page()).not.toContain("Making the tree sale clip");
    expect(cards()).toEqual([]);
  });

  it("waits for each of several", () => {
    renderChat(
      [
        user("Make two clips."),
        batch(askedForVideo(CLIP), askedForVideo(OTHER_CLIP)),
        prose("I’m making both."),
      ],
      { videos: [listed(CLIP), listed(OTHER_CLIP)] },
    );
    expect(waits()).toHaveLength(2);
  });

  it("waits for one whose call was stopped while the provider went on", () => {
    renderChat(
      [user("Make a clip of the maples."), videoCallCutOff(CLIP), stop()],
      { videos: [listed(CLIP)] },
    );
    expect(waits()).toHaveLength(1);
  });

  it("says which computer is making it where that is not this one", () => {
    renderChat(ASKED, { writtenOn: "Studio Mac" });
    expect(waits()[0]?.textContent).toContain("Being made on Studio Mac");
  });

  it("is a line once nothing says what came of it", () => {
    renderChat(ASKED);
    expect(waits()).toEqual([]);
    expect(page()).toContain("Video unavailable");
  });
});

describe("once it is made", () => {
  it("fills the space it waited in, with no second copy and no line of its own", () => {
    const { tell } = renderChat(ASKED, { videos: [listed(CLIP)] }, MADE);
    const [box] = boxes();
    tell();
    expect(boxes()).toHaveLength(1);
    expect(boxes()[0]).toBe(box);
    expect(cards()).toHaveLength(1);
    expect(box?.contains(cards()[0] ?? null)).toBe(true);
    expect(page()).toContain("Your clip is ready.");
    expect(page()).not.toContain("Made a video");
  });

  it("is there from the moment the file is, and stays while the chat is told", () => {
    const { list } = renderChat(ASKED, { videos: [listed(CLIP)] });
    list([listed(CLIP, madeOutcome)]);
    expect(cards()).toHaveLength(1);
    // Off the list a moment before the chat's own record of it is read.
    list([]);
    expect(cards()).toHaveLength(1);
  });

  it("comes in the last reply where the person wrote on, and its space points there", () => {
    const { list, tell } = renderChat(
      [...ASKED, ...MOVED_ON],
      { videos: [listed(CLIP)] },
      MADE,
    );
    // Made, and the chat not told of it yet: the space waits for the reply.
    list([listed(CLIP, madeOutcome)]);
    expect(cards()).toEqual([]);
    expect(waits()).toHaveLength(1);

    tell();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(cards()).toHaveLength(1);
    const pointer = screen.getByText("Tree sale clip is below");
    expect(
      pointer.compareDocumentPosition(cards()[0] ?? pointer) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("keeps its shape where the file has gone", () => {
    renderChat([...ASKED, ...MADE], { hasFile: false });
    expect(boxes()).toHaveLength(1);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.textContent).toContain("Missing");
  });
});

describe("when it can't be made", () => {
  it("says so in the space alone", () => {
    renderChat([...ASKED, ...REFUSED]);
    expect(boxes()).toHaveLength(1);
    expect(page()?.split("Couldn’t make the video")).toHaveLength(2);
  });

  it("says so where it was asked for and in the reply that explains, once the person wrote on", () => {
    renderChat([...ASKED, ...MOVED_ON, ...REFUSED]);
    expect(boxes()).toEqual([]);
    expect(page()?.split("Couldn’t make the video")).toHaveLength(3);
  });
});
