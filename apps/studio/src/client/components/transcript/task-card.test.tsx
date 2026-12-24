import { type RPCOutput } from "@/client/rpc/client";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  type WindowContextValue,
  WindowContext,
} from "@/client/components/window/context";
import { rightClickMenuAtom } from "@/client/components/window/right-click-menu";
import {
  type ChatId,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { StopCircleIcon } from "@phosphor-icons/react/StopCircle";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskCardRow } from "./task-card";
import { LiveChatContext, TranscriptRecordsContext } from "./transcript-data";

type ChildTask = RPCOutput["workspace"]["chats"]["tasks"][number];

const NOW = new Date("2026-11-08T09:51:00Z");
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

const sessionId = StoreId.newSessionId();
const assignment = StoreId.newMessageId();
const sent = StoreId.newMessageId();

/** A task that finished one run, then was sent more work 40 seconds ago. */
const resumed = (working: boolean): ChildTask => ({
  chatId: ChatIdSchema.parse("pricing-chat"),
  createdAt: minutesAgo(39),
  handle: "t1",
  id: sessionId,
  slices: [
    {
      endedAt: minutesAgo(36),
      from: assignment,
      line: "Noted every tier on three pricing pages",
      startedAt: minutesAgo(39),
    },
    {
      endedAt: working ? NOW : new Date(NOW.getTime() + 20_000),
      from: sent,
      startedAt: new Date(NOW.getTime() - 40_000),
      ...(!working && { line: "Compared this year's tiers with last year's" }),
    },
  ],
  status: working
    ? { kind: "running", line: "Reading 2025 plans" }
    : {
        kind: "done",
        line: "Zendesk raised its mid tier.",
        summary: "Compared this year's tiers with last year's",
      },
  step: "Reading 2025 plans",
  stoppable: working,
  title: "Pricing",
  updatedAt: NOW,
  working,
});

/** The first card, from `task new` 39 minutes ago, and the bottom one, from `task send`. */
function renderBoth(task: ChildTask) {
  renderWithProviders(
    <TranscriptRecordsContext value={transcriptRecords({ tasks: [task] })}>
      <div data-testid="first">
        <TaskCardRow sessionId={sessionId} startedAt={minutesAgo(39)} />
      </div>
      <div data-testid="bottom">
        <TaskCardRow
          from={sent}
          sessionId={sessionId}
          startedAt={new Date(NOW.getTime() - 41_000)}
        />
      </div>
    </TranscriptRecordsContext>,
  );
  return {
    bottom: screen.getByTestId("bottom").textContent,
    first: screen.getByTestId("first").textContent,
  };
}

describe("TaskCardRow for a task sent more work", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("works at the bottom from the delivered message, leaving the first card as it ended", () => {
    expect(renderBoth(resumed(true))).toStrictEqual({
      bottom: "Reading 2025 plansPricing40s",
      first: "Noted every tier on three pricing pagesPricing3m",
    });
  });

  it("settles the bottom card on its own run's line and time", () => {
    expect(renderBoth(resumed(false))).toStrictEqual({
      bottom: "Compared this year's tiers with last year'sPricing1m",
      first: "Noted every tier on three pricing pagesPricing3m",
    });
  });

  it("keeps the icons of what each card's run used, working and once it has finished", () => {
    const using = (working: boolean): ChildTask => {
      const task = resumed(working);
      const files = ["orders.csv", "menu.pdf"];
      return {
        ...task,
        slices: task.slices.map((slice, index) => ({
          ...slice,
          files: files.slice(index, index + 1),
        })),
      };
    };
    const icons = () =>
      ["first", "bottom"].map((card) =>
        within(screen.getByTestId(card))
          .getAllByRole("img")
          .map((icon) => icon.getAttribute("aria-label")),
      );
    renderBoth(using(true));
    const working = icons();
    cleanup();
    renderBoth(using(false));
    expect([working, icons()]).toStrictEqual([
      [["orders.csv"], ["menu.pdf"]],
      [["orders.csv"], ["menu.pdf"]],
    ]);
  });

  it("shows the bottom card starting, timed from its call, while the list has not read the send yet", () => {
    const finished = resumed(false);
    const before = {
      ...finished,
      slices: finished.slices.slice(0, 1),
      status: { kind: "done" as const, line: "Our Team plan is 18% under." },
    };
    expect(renderBoth(before)).toStrictEqual({
      bottom: "StartingPricing41s",
      first: "Our Team plan is 18% under.Pricing3m",
    });
  });

  it("leaves the name out of a starting card until its call names one", () => {
    renderWithProviders(
      <TranscriptRecordsContext value={transcriptRecords({ tasks: [] })}>
        <TaskCardRow startedAt={new Date(NOW.getTime() - 2000)} />
      </TranscriptRecordsContext>,
    );
    expect(document.body.textContent).toBe("Starting2s");
  });

  it("marks a first card the chat sent on from mid-step as continued below", () => {
    const isContinued = (task: ChildTask) => {
      renderBoth(task);
      const mark = within(screen.getByTestId("first")).queryByRole("img", {
        name: "Continued below",
      });
      cleanup();
      return mark !== null;
    };
    const busy = resumed(true);
    const [first, ...rest] = busy.slices;
    expect({
      finished: isContinued(busy),
      handedOn: isContinued({
        ...busy,
        slices: first ? [{ ...first, handedOn: true }, ...rest] : rest,
      }),
    }).toStrictEqual({ finished: false, handedOn: true });
  });
});

describe("TaskCardRow for a task asked of another computer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The row the list gives a task whose log has not reached this computer. */
  const unstarted = (
    status: ChildTask["status"],
    working: boolean,
  ): ChildTask => ({
    chatId: ChatIdSchema.parse("pricing-chat"),
    createdAt: minutesAgo(3),
    handle: "t1",
    id: sessionId,
    slices: [],
    status,
    ...(working && { step: status.line }),
    stoppable: working,
    title: "Pricing",
    unstarted: true,
    updatedAt: minutesAgo(3),
    working,
  });

  function render(task: ChildTask) {
    renderWithProviders(
      <TranscriptRecordsContext value={transcriptRecords({ tasks: [task] })}>
        <TaskCardRow sessionId={sessionId} startedAt={minutesAgo(3)} />
      </TranscriptRecordsContext>,
    );
  }

  /** What the card wears at the left. */
  const mark = () => {
    const place = document.querySelector(".chat-box .size-5");
    if (place?.querySelector(".working-mark")) {
      return "working";
    }
    if (place?.querySelector(".text-warning-700")) {
      return "warning";
    }
    const drawing = place?.querySelector("path")?.getAttribute("d");
    if (!drawing) {
      return "none";
    }
    return renderToStaticMarkup(<StopCircleIcon />).includes(drawing)
      ? "stop"
      : "check";
  };
  const face = () => ({ mark: mark(), text: document.body.textContent });

  /** The row of a task whose log is here, as it ran on the other computer. */
  const started = (
    status: ChildTask["status"],
    fields: Partial<ChildTask> = {},
  ): ChildTask => {
    const { unstarted: _unstarted, ...row } = unstarted(
      status,
      status.kind === "running",
    );
    return { ...row, updatedAt: NOW, ...fields };
  };

  it.each([
    [
      "taken and not started there yet, working",
      unstarted({ kind: "running", line: "Starting on Studio Mac" }, true),
      { mark: "working", text: "Starting on Studio MacPricing3m 0s" },
    ],
    [
      "running there, working on its step",
      started({ kind: "running", line: "Reading 2025 plans" }),
      { mark: "working", text: "Reading 2025 plansPricing3m 0s" },
    ],
    [
      "finished there, checked",
      started({ kind: "done", line: "Zendesk raised its mid tier." }),
      {
        mark: "check",
        text: "Zendesk raised its mid tier.Pricing3m",
      },
    ],
    [
      "failed to start there, warning with its reason and no run time",
      started(
        { kind: "failed", line: "Couldn’t start" },
        {
          // Its log holds only the failure its computer wrote.
          slices: [
            {
              endedAt: NOW,
              failed: true,
              from: assignment,
              line: "Couldn’t start",
              startedAt: NOW,
            },
          ],
        },
      ),
      { mark: "warning", text: "Couldn’t startPricing" },
    ],
    [
      "stopped before it started there, with a stop mark",
      {
        ...unstarted(
          { kind: "done", line: "Stopped before it started on Studio Mac" },
          false,
        ),
        stoppedBy: "person",
      },
      {
        mark: "stop",
        text: "Stopped before it started on Studio MacPricing",
      },
    ],
    [
      "never answered and taken back, warning",
      unstarted({ kind: "failed", line: "No answer from Studio Mac" }, false),
      { mark: "warning", text: "No answer from Studio MacPricing" },
    ],
  ] satisfies [string, ChildTask, ReturnType<typeof face>][])(
    "shows one %s",
    (_state, task, expected) => {
      render(task);
      expect(face()).toStrictEqual(expected);
    },
  );

  it("names one the chat has no row of by its call, with no check and the name said once", () => {
    renderWithProviders(
      <TranscriptRecordsContext value={transcriptRecords({ tasks: [] })}>
        <TaskCardRow
          name="Pricing"
          sessionId={sessionId}
          startedAt={minutesAgo(3)}
        />
      </TranscriptRecordsContext>,
    );
    expect(face()).toStrictEqual({ mark: "none", text: "Pricing" });
  });
});

describe("TaskCardRow arrivals", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const row = (task: ChildTask | undefined, props: { name?: string }) => (
    <TranscriptRecordsContext
      value={transcriptRecords({ tasks: task ? [task] : [] })}
    >
      <TaskCardRow
        {...props}
        {...(task && { sessionId })}
        startedAt={minutesAgo(1)}
      />
    </TranscriptRecordsContext>
  );
  const arrivals = () => ({
    mark: document.querySelector(".zoom-in-75") !== null,
    name: document.querySelector(".task-name-arrival") !== null,
  });
  const single = (working: boolean): ChildTask => {
    const task = resumed(working);
    return { ...task, slices: task.slices.slice(1) };
  };

  it("draws a card already finished as it is, with nothing arriving", () => {
    renderWithProviders(row(single(false), {}));
    expect(arrivals()).toStrictEqual({ mark: false, name: false });
  });

  it("settles the mark in when a task it watched working finishes", () => {
    const { rerender } = renderWithProviders(row(single(true), {}));
    rerender(row(single(false), {}));
    expect(arrivals()).toStrictEqual({ mark: true, name: false });
  });

  it("opens the name in when the call names the task after the card is up", () => {
    const { rerender } = renderWithProviders(row(undefined, {}));
    rerender(row(undefined, { name: "Pricing" }));
    expect(arrivals().name).toBe(true);
  });

  it("opens the name in when the task arrives on a card that had none", () => {
    const { rerender } = renderWithProviders(row(undefined, {}));
    rerender(row(single(true), {}));
    expect(arrivals().name).toBe(true);
  });

  it("never counts back as its call starts running and its task arrives", () => {
    const secondsAgo = (seconds: number) =>
      new Date(NOW.getTime() - seconds * 1000);
    const task = single(true);
    const arrived: ChildTask = {
      ...task,
      slices: task.slices.map((slice) => ({ ...slice, startedAt: NOW })),
    };
    const at = (startedAt: Date, withTask?: ChildTask) => (
      <TranscriptRecordsContext
        value={transcriptRecords({ tasks: withTask ? [withTask] : [] })}
      >
        <TaskCardRow {...(withTask && { sessionId })} startedAt={startedAt} />
      </TranscriptRecordsContext>
    );
    const { rerender } = renderWithProviders(at(secondsAgo(5)));
    const writing = document.body.textContent;
    rerender(at(secondsAgo(1)));
    const running = document.body.textContent;
    rerender(at(secondsAgo(1), arrived));
    expect({
      arrived: document.body.textContent?.endsWith("5s"),
      running,
      writing,
    }).toStrictEqual({
      arrived: true,
      running: "Starting5s",
      writing: "Starting5s",
    });
  });

  it("keeps a name the starting card already showed still as the task arrives", () => {
    const { rerender } = renderWithProviders(
      row(undefined, { name: "Pricing" }),
    );
    rerender(row(single(true), {}));
    expect(arrivals().name).toBe(false);
  });
});

describe("TaskCardRow as a link to its task", () => {
  const openScreen = vi.fn();
  const appWindow = {
    ask: vi.fn(),
    browser: null,
    openPage: vi.fn(),
    openPath: vi.fn(),
    openScreen,
  } satisfies WindowContextValue;
  const card = (chat: ChatId | undefined) => {
    const { store } = renderWithProviders(
      <WindowContext value={appWindow}>
        <LiveChatContext value={chat}>
          <TranscriptRecordsContext
            value={transcriptRecords({ tasks: [resumed(false)] })}
          >
            <TaskCardRow sessionId={sessionId} startedAt={minutesAgo(39)} />
          </TranscriptRecordsContext>
        </LiveChatContext>
      </WindowContext>,
    );
    const face = screen.getAllByRole("button")[0];
    if (!face) {
      throw new Error("No card");
    }
    fireEvent.contextMenu(face);
    return {
      face,
      rows: store
        .get(rightClickMenuAtom)
        ?.rows.map((row) => ("label" in row ? row.label : "—")),
    };
  };

  it("raises a link's menu over a card in a chat", () => {
    expect(card(ChatIdSchema.parse("pricing-chat")).rows)
      .toMatchInlineSnapshot(`
        [
          "Open",
          "Open in New Tab",
          "Open in New Window",
          "Open in Split",
          "Open in New Tab Group",
          "—",
          "Add to Bookmarks",
          "Copy Link",
        ]
      `);
  });

  it("opens the task's page in a tab behind on a Command-click", () => {
    openScreen.mockClear();
    fireEvent.click(card(ChatIdSchema.parse("pricing-chat")).face, {
      metaKey: true,
    });
    expect(openScreen).toHaveBeenCalledWith(
      `/tasks/${sessionId}?chat=pricing-chat`,
      { gesture: "background" },
    );
  });

  it("raises nothing with no chat to name its page by", () => {
    expect(card(undefined).rows).toBeUndefined();
  });
});
