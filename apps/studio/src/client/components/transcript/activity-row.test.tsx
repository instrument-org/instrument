import { LOADER_DELAY_MS } from "@/client/components/ui/delayed";
import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  type ActivityRow,
  ChatIdSchema,
  StoreId,
  SUMMARIZING_LINE,
  type TurnStep,
} from "@instrument-org/workspace/client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  ActivityRowView,
  Badges,
  FoldedActivityView,
  RowLine,
} from "./activity-row";
import { TranscriptRecordsContext } from "./transcript-data";

vi.mock(import("@/client/components/window/apps-by-slug"), async (load) => ({
  ...(await load()),
  useAppsBySlug: () =>
    new Map([
      ["notion", { name: "Notion", site: "https://notion.so" }],
      ["linear", { name: "Linear", site: "https://linear.app" }],
    ]),
}));

/** Finds a line by its whole text, however many elements its words are in. */
const wholeLine = (text: string) => (_: string, element: Element | null) =>
  element?.textContent === text &&
  ![...element.children].some((child) => child.textContent === text);

// jsdom runs no animation and never delivers `animationend` to React, so what
// it sees is the sweep's class going on for a changed label.
describe("RowLine", () => {
  it("sweeps a changed label in", () => {
    const { rerender } = renderWithProviders(
      <RowLine label="Worked for 12s" mark={null} sweepsIn />,
    );
    expect(screen.getByText("Worked for 12s").className).not.toContain(
      "title-arrival",
    );

    rerender(<RowLine label="Read 3 files" mark={null} sweepsIn />);
    expect(screen.getByText("Read 3 files").className).toContain(
      "title-arrival",
    );
    expect(screen.queryByText("Worked for 12s")).toBeNull();
  });

  it("changes a label outright without sweepsIn", () => {
    const { rerender } = renderWithProviders(
      <RowLine label="One" mark={null} />,
    );
    rerender(<RowLine label="Two" mark={null} />);
    expect(screen.getByText("Two").className).not.toContain("title-arrival");
  });
});

describe("Badges", () => {
  it("names each image model the work made images with", () => {
    renderWithProviders(
      <Badges
        apps={[]}
        imageModels={[
          { count: 2, model: "openai/gpt-image-2.6-flare" },
          { count: 1, model: "grok-imagine-image-2.0" },
          { count: 1, model: "instrument/auto-image" },
        ]}
        sites={[]}
      />,
    );
    expect(
      screen.getAllByRole("img").map((mark) => mark.getAttribute("aria-label")),
    ).toEqual([
      "GPT Image 2.6 Flare",
      "Grok Imagine Image 2.0",
      "ChatGPT images",
    ]);
  });

  it("draws the files of one kind as one icon with their count, named without their folders", () => {
    const { container } = renderWithProviders(
      <Badges
        apps={[]}
        files={[
          "/Users/mac-user/Bakery/oven.jpg",
          "/Users/mac-user/Bakery/menu.pdf",
          String.raw`C:\Users\windows-user\Bakery\counter.png`,
        ]}
        sites={[]}
      />,
    );
    expect(
      screen.getAllByRole("img").map((mark) => mark.getAttribute("aria-label")),
    ).toEqual(["oven.jpg, counter.png", "menu.pdf"]);
    expect(container.textContent).toBe("2");
  });

  it("draws the projects there are of those named, by their marks", () => {
    renderWithProviders(
      <TranscriptRecordsContext
        value={transcriptRecords({
          projects: [
            { emoji: "⛵", name: "Harbor" },
            { name: "Old kitchen", retired: true },
          ],
        })}
      >
        <Badges
          apps={[]}
          projects={["Old kitchen", "Harbor", "website"]}
          sites={[]}
        />
      </TranscriptRecordsContext>,
    );
    expect(
      screen.getAllByRole("img").map((mark) => mark.getAttribute("aria-label")),
    ).toEqual(["Harbor"]);
  });

  it("draws one heart for Apple Health and none of its files", () => {
    renderWithProviders(
      <Badges
        apps={[]}
        files={["/w/Projects/Health/Apple Health/Sleep.csv", "/w/menu.pdf"]}
        readsHealth
        sites={[]}
      />,
    );
    expect(
      screen.getAllByRole("img").map((mark) => mark.getAttribute("aria-label")),
    ).toEqual(["Apple Health", "menu.pdf"]);
  });

  it("draws a site once for all its hosts, before any icon has loaded", () => {
    const { container } = renderWithProviders(
      <Badges
        apps={[]}
        sites={["docs.zendesk.com", "zendesk.com", "front.com"]}
      />,
    );
    expect(
      [...container.querySelectorAll("img")].map((icon) => icon.alt),
    ).toEqual(["Favicon for docs.zendesk.com", "Favicon for front.com"]);
    expect(container.textContent).toBe("");
  });

  it("leaves out files before sites, with no count of the rest", () => {
    const { container } = renderWithProviders(
      <Badges
        apps={[]}
        files={["menu.pdf"]}
        sites={["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"]}
      />,
    );
    expect(container.querySelectorAll("img")).toHaveLength(6);
    expect(screen.queryByLabelText("menu.pdf")).toBeNull();
    expect(container.textContent).toBe("");
  });
});

const chatId = ChatIdSchema.parse("2026-11-10-help-desk-pricing");

const call = (explanation: string): TurnStep => ({
  explanation,
  metadata: {
    createdAt: new Date("2026-11-10T12:00:00Z"),
    id: StoreId.newPartId(),
    messageId: StoreId.newMessageId(),
    sessionId: StoreId.newSessionId(),
  },
  status: "done",
  tool: "tool-bash",
  type: "step",
});

const activity = (steps: TurnStep[], title?: string): ActivityRow => ({
  apps: [],
  files: [],
  id: StoreId.newPartId(),
  imageModels: [],
  kind: "activity",
  projects: [],
  said: [],
  sites: [],
  startedAt: new Date("2026-11-10T12:00:00Z"),
  steps,
  ...(title !== undefined && { title }),
});

/** The logos and marks before a row's words, by name, and how many are after them. */
const marksAround = (label: string) => {
  const words = screen.getByText(label);
  const marks = (side: number) =>
    screen
      .getAllByRole("img")
      .filter((mark) => words.compareDocumentPosition(mark) & side)
      .filter((mark) => !mark.parentElement?.closest("[role=img]"));
  return {
    after: marks(Node.DOCUMENT_POSITION_FOLLOWING).length,
    before: marks(Node.DOCUMENT_POSITION_PRECEDING).map((mark) =>
      mark.getAttribute("aria-label"),
    ),
  };
};

describe("the app a step's line leads with", () => {
  const reached = (step: Partial<TurnStep> = {}): ActivityRow => ({
    ...activity([{ ...call("Reading the plan"), ...step }], "Reading the plan"),
    apps: ["notion", "linear"],
  });

  it("is the first it reached, left out of the marks after its words", () => {
    renderWithProviders(
      <ActivityRowView chatId={chatId} isLive={false} row={reached()} />,
    );
    expect(marksAround("Reading the plan")).toEqual({
      after: 1,
      before: ["Notion"],
    });
  });

  it("gives way to the warning mark", () => {
    renderWithProviders(
      <ActivityRowView
        chatId={chatId}
        isLive={false}
        row={reached({ blocked: { why: "It was refused." }, status: "failed" })}
      />,
    );
    expect(marksAround("Reading the plan").after).toBe(2);
  });
});

describe("FoldedActivityView", () => {
  it("lists an activity's calls under its name without opening it", () => {
    renderWithProviders(
      <FoldedActivityView
        chatId={chatId}
        row={activity(
          [call("Opening Zendesk's pricing page"), call("Opening Intercom's")],
          "Checking competitors' list prices",
        )}
      />,
    );
    expect(screen.getByText("Checking competitors' list prices")).toBeTruthy();
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Opening Zendesk's pricing page", "Opening Intercom's"]);
  });

  it("draws an unnamed run as its calls alone", () => {
    renderWithProviders(
      <FoldedActivityView
        chatId={chatId}
        row={activity([call("Multiplying each plan by ten seats")])}
      />,
    );
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Multiplying each plan by ten seats"]);
  });

  it("draws a named activity of one call as that call's row under its name", () => {
    renderWithProviders(
      <FoldedActivityView
        chatId={chatId}
        row={activity(
          [call("Opening the plan sheet")],
          "Reading your plan sheet",
        )}
      />,
    );
    expect(
      screen.getAllByRole("button").map((button) => button.textContent),
    ).toEqual(["Reading your plan sheet"]);
  });
});

describe("ActivityRowView", () => {
  it.each([
    [
      "Writing the scraper",
      "Building the scraper",
      "Writing the scraper · 48 lines",
    ],
    [undefined, "Building the scraper", "Creating a file · 48 lines"],
    [undefined, undefined, "48 lines"],
  ])(
    "says how far a file with no card to watch it on has got (%s, %s)",
    (explanation, title, detail) => {
      const { explanation: _, ...unexplained } = call("");
      const writing: TurnStep = {
        ...(explanation === undefined ? unexplained : call(explanation)),
        shows: { kind: "file", lines: 48, path: "/w/scrape.py" },
        status: "writing",
        tool: "tool-write_file",
      };
      renderWithProviders(
        <ActivityRowView
          chatId={chatId}
          isLive
          row={activity([writing], title)}
        />,
      );
      expect(screen.getByText(wholeLine(detail))).toBeTruthy();
    },
  );

  it("keeps the words beside a file's line count still as the count grows", () => {
    const writing = (lines: number): TurnStep => ({
      ...call("Writing the scraper"),
      shows: { kind: "file", lines, path: "/w/scrape.py" },
      status: "writing",
      tool: "tool-write_file",
    });
    const row = (lines: number) => (
      <ActivityRowView
        chatId={chatId}
        isLive
        row={activity([writing(lines)], "Building the scraper")}
      />
    );
    const { container, rerender } = renderWithProviders(row(48));
    rerender(row(49));
    expect(
      screen.getByText(wholeLine("Writing the scraper · 49 lines")),
    ).toBeTruthy();
    expect(container.querySelector("[data-stream-word]")).toBeNull();
  });

  it("says a summary is being written between calls, over the last call's words", () => {
    renderWithProviders(
      <ActivityRowView
        chatId={chatId}
        isLive
        isSummarizing
        row={activity(
          [call("Opening the plan sheet")],
          "Reading your plan sheet",
        )}
      />,
    );
    expect(screen.getByText(wholeLine(SUMMARIZING_LINE))).toBeTruthy();
    expect(screen.queryByText(wholeLine("Opening the plan sheet"))).toBeNull();
  });
});

describe("ActivityRowView", () => {
  const blocked = (inSettings: boolean): TurnStep => ({
    ...call("Opening the Taxes folder"),
    blocked: {
      ...(inSettings && { inSettings: true }),
      why: "Taxes is set to Not allowed in Settings.",
    },
    couldnt: "Couldn’t open Taxes",
    status: "failed",
    tool: "tool-ask_permission",
  });

  it("opens by itself to what blocked it, and closes", async () => {
    renderWithProviders(
      <ActivityRowView
        chatId={chatId}
        isLive={false}
        row={{
          ...activity(
            [call("Looking for receipts"), blocked(true)],
            "Finding the receipts",
          ),
          endsBlocked: true,
        }}
      />,
    );
    expect(screen.getByText("Couldn’t open Taxes")).toBeTruthy();
    expect(
      screen.getByText("Taxes is set to Not allowed in Settings."),
    ).toBeTruthy();
    expect(screen.getByText("Open Permissions")).toBeTruthy();

    fireEvent.click(screen.getByText("Finding the receipts"));
    await waitFor(() => {
      expect(screen.queryByText("Couldn’t open Taxes")).toBeNull();
    });
  });

  it("says a pressed step is opening only once reading it is slow", () => {
    vi.useFakeTimers();
    renderWithProviders(
      <TranscriptRecordsContext value={transcriptRecords({ parts: [] })}>
        <ActivityRowView
          chatId={chatId}
          isLive={false}
          row={activity([call("Counting the receipts")])}
        />
      </TranscriptRecordsContext>,
    );
    fireEvent.click(screen.getByText("Counting the receipts"));
    expect(screen.queryByText("Loading…")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(LOADER_DELAY_MS);
    });
    expect(screen.getByText("Loading…")).toBeTruthy();
    vi.useRealTimers();
  });

  it("stays closed when the work went on, and offers no setting that isn't the reason", () => {
    renderWithProviders(
      <ActivityRowView
        chatId={chatId}
        isLive={false}
        row={activity([blocked(false)], "Finding the receipts")}
      />,
    );
    expect(screen.queryByText("Couldn’t open Taxes")).toBeNull();

    fireEvent.click(screen.getByText("Finding the receipts"));
    fireEvent.click(screen.getByText("Couldn’t open Taxes"));
    expect(
      screen.getByText("Taxes is set to Not allowed in Settings."),
    ).toBeTruthy();
    expect(screen.queryByText("Open Permissions")).toBeNull();
  });
});
