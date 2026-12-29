import { renderWithProviders } from "@/tests/render";
import { transcriptRecords } from "@/tests/transcript-records";
import {
  ChatIdSchema,
  type ChildTask,
  StoreId,
  taskBoxesOf,
  type TaskRow,
} from "@instrument-org/workspace/client";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskBoxView } from "./task-box";
import { TranscriptRecordsContext } from "./transcript-data";

const NOW = new Date("2026-11-08T09:51:00Z");
const secondsAgo = (seconds: number) =>
  new Date(NOW.getTime() - seconds * 1000);

/** A task started 90 seconds ago, which ended after `ran` seconds where it has. */
function task(
  title: string,
  kind: ChildTask["status"]["kind"],
  { line = `${title} line`, ran = 30 } = {},
): ChildTask {
  const working = kind === "running";
  return {
    chatId: ChatIdSchema.parse("pricing-chat"),
    createdAt: secondsAgo(90),
    handle: "t1",
    id: StoreId.newSessionId(),
    slices: [
      {
        endedAt: working ? NOW : secondsAgo(90 - ran),
        from: StoreId.newMessageId(),
        startedAt: secondsAgo(90),
      },
    ],
    status: { kind, line },
    ...(working && { step: line }),
    stoppable: working,
    title,
    updatedAt: NOW,
    working,
  };
}

function renderBox(
  tasks: ChildTask[],
  activities: string[] = tasks.map(() => "Reading pricing pages"),
) {
  const rows = tasks.map(({ id }, index): TaskRow => {
    const step = StoreId.newPartId();
    return {
      activity: activities[index] ?? "",
      id: step,
      kind: "task",
      sessionId: id,
      startedAt: secondsAgo(90),
      step,
    };
  });
  const [box] = taskBoxesOf(rows);
  if (!box) {
    throw new Error("The tasks make no box.");
  }
  renderWithProviders(
    <TranscriptRecordsContext value={transcriptRecords({ tasks })}>
      <TaskBoxView box={box} />
    </TranscriptRecordsContext>,
  );
  const head = document.querySelector<HTMLElement>("[aria-expanded]");
  if (!head) {
    throw new Error("The box has no head.");
  }
  return head;
}

const lines = () =>
  screen.queryAllByRole("listitem").map((line) => line.textContent);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TaskBoxView", () => {
  it("starts open for three tasks, and closes at a press", () => {
    const head = renderBox([
      task("Zendesk", "running"),
      task("Intercom", "running"),
      task("Front", "running"),
    ]);
    expect(lines()).toHaveLength(3);

    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("false");
  });

  it("counts four tasks closed, and lists them in the order they started once pressed", () => {
    const head = renderBox([
      task("Zendesk", "running", { line: "Reading Suite plans" }),
      task("Intercom", "done", { line: "$29 a seat" }),
      task("Front", "waiting", { line: "Use front.com?" }),
      task("Crisp", "done", { line: "$95 flat" }),
    ]);
    expect(head.textContent).toContain("Reading pricing pages");
    expect(head.textContent).toContain("2 of 4 done, 1 waiting for you");
    expect(lines()).toEqual([]);

    fireEvent.click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(lines()).toEqual([
      expect.stringMatching(/^ZendeskReading Suite plans1m 30s/),
      expect.stringMatching(/^Intercom\$29 a seat30s/),
      expect.stringMatching(/^FrontUse front.com\?30s/),
      expect.stringMatching(/^Crisp\$95 flat30s/),
    ]);
  });

  it("shows a failed task's line closed, once none is working", () => {
    const failed = task("Kayako", "failed", { line: "Wouldn’t load", ran: 60 });
    const done = ["Intercom", "Front"].map((name) => task(name, "done"));
    renderBox([failed, ...done, task("Zendesk", "running")]);
    expect(lines()).toEqual([]);
    cleanup();

    const head = renderBox([failed, ...done, task("Zendesk", "done")]);
    expect(head.textContent).toContain("3 of 4 done, 1 couldn’t finish");
    expect(lines()).toEqual(["KayakoWouldn’t load1m"]);
  });

  it("counts the tasks for a name when their calls called the work different things", () => {
    const head = renderBox(
      [task("Zendesk", "running"), task("Intercom", "running")],
      ["Reading Zendesk", "Reading Intercom"],
    );
    expect(head.textContent).toContain("2 tasks");
  });
});
