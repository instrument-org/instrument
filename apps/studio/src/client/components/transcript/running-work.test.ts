import {
  type ChildTask,
  ChatIdSchema,
  StoreId,
  type TurnRow,
  type VideoInTheMaking,
} from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { type CommandFacts } from "./surface";
import {
  runningLineItems,
  runningWorkLabel,
  runningWorkOf,
} from "./running-work";

const NOW = new Date("2026-12-06T15:00:00Z");
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

const task = (title: string, working: boolean, started: number): ChildTask => ({
  chatId: ChatIdSchema.parse("pricing-chat"),
  createdAt: minutesAgo(60),
  handle: "t1",
  id: StoreId.newSessionId(),
  slices: [
    { endedAt: NOW, from: StoreId.newMessageId(), startedAt: minutesAgo(50) },
    {
      endedAt: NOW,
      from: StoreId.newMessageId(),
      startedAt: minutesAgo(started),
    },
  ],
  status: working
    ? { kind: "running", line: "Reading intercom.com/pricing" }
    : { kind: "done", line: "Compared the plans" },
  ...(working && { step: "Reading intercom.com/pricing" }),
  stoppable: working,
  title,
  updatedAt: NOW,
  working,
});

const command = (
  explanation: string,
  started: number,
  rest: Partial<CommandFacts> = {},
): CommandFacts => ({
  command: "./watch.sh",
  explanation,
  id: explanation,
  sessionId: StoreId.newSessionId(),
  startedAt: minutesAgo(started),
  ...rest,
});

const video = (label: string): VideoInTheMaking => ({
  id: StoreId.newPartId(),
  label,
  model: { connection: "Grok", name: "Grok Imagine Video 1.5" },
  startedAt: minutesAgo(1),
});

describe("runningWorkOf", () => {
  it("lists working tasks, then videos, then going commands, each oldest first", () => {
    const items = runningWorkOf(
      [
        task("Newer task", true, 2),
        task("Finished task", false, 30),
        task("Older task", true, 5),
      ],
      [
        command("Newer command", 1),
        command("Ended command", 9, { ranMs: 60_000 }),
        command("Older command", 8),
      ],
      [video("Harbor clip")],
    );
    expect(items.map((item) => item.title)).toEqual([
      "Older task",
      "Newer task",
      "Harbor clip",
      "Older command",
      "Newer command",
    ]);
    // A task's clock runs from its last stretch, not its first.
    expect(items[0]?.startedAt).toEqual(minutesAgo(5));
  });

  it("leaves out a working task's commands until the task finishes", () => {
    const researching = task("Research", true, 3);
    const build = command("Build", 1, { sessionId: researching.id });
    expect(
      runningWorkOf([researching], [build], []).map((item) => item.title),
    ).toEqual(["Research"]);
    const finished = { ...task("Research", false, 3), id: researching.id };
    expect(
      runningWorkOf([finished], [build], []).map((item) => item.title),
    ).toEqual(["Build"]);
  });

  it("says when a timer command is due", () => {
    const [timer] = runningWorkOf(
      [],
      [command("2-minute timer", 1, { command: "sleep 120; say done" })],
      [],
    );
    expect(timer?.kind === "command" && timer.dueAt).toBe(
      minutesAgo(1).getTime() + 120_000,
    );
  });
});

describe("runningWorkLabel", () => {
  const items = (tasks: number, commands: number, videos: number) =>
    runningWorkOf(
      Array.from({ length: tasks }, (_, at) =>
        task(`t${at.toString()}`, true, at),
      ),
      Array.from({ length: commands }, (_, at) =>
        command(`c${at.toString()}`, at),
      ),
      Array.from({ length: videos }, (_, at) => video(`v${at.toString()}`)),
    );

  it.each([
    [1, 0, 0, "1 task running"],
    [0, 3, 0, "3 commands running"],
    [2, 1, 0, "2 tasks and a command running"],
    [0, 0, 1, "Making a video"],
    [0, 0, 2, "Making 2 videos"],
    [1, 2, 1, "a task, a video, and 2 commands running"],
  ])(
    "%i tasks, %i commands and %i videos read %s",
    (tasks, commands, videos, label) => {
      expect(runningWorkLabel(items(tasks, commands, videos))).toBe(label);
    },
  );
});

describe("runningLineItems", () => {
  const shown = task("Shown task", true, 3);
  const higher = task("Higher task", true, 5);
  const items = runningWorkOf(
    [higher, shown],
    [command("Preview", 1)],
    [video("Harbor clip")],
  );
  const cardOf = (sessionId: StoreId.Session): TurnRow => ({
    id: sessionId,
    kind: "task",
    sessionId,
    startedAt: NOW,
    step: StoreId.newPartId(),
  });
  const titles = (lastRows: TurnRow[], isInLastReply?: boolean) =>
    runningLineItems(
      items,
      lastRows,
      new Map(
        items.flatMap((item) =>
          item.kind === "video" && isInLastReply !== undefined
            ? [[item.id, { isInLastReply, turn: StoreId.newMessageId() }]]
            : [],
        ),
      ),
    ).map((item) => item.title);

  it("leaves every task out when the chat ends on a working task's card", () => {
    expect(titles([cardOf(shown.id)])).toEqual(["Harbor clip", "Preview"]);
  });

  it("leaves every task out when the chat ends on a box with one working, whichever it is", () => {
    expect(titles([cardOf(shown.id), cardOf(StoreId.newSessionId())])).toEqual([
      "Harbor clip",
      "Preview",
    ]);
  });

  it("lists everything when the last card's task is not working", () => {
    expect(titles([cardOf(StoreId.newSessionId())])).toEqual([
      "Higher task",
      "Shown task",
      "Harbor clip",
      "Preview",
    ]);
  });

  it("leaves out a video only while its space is in the chat's last reply", () => {
    expect(titles([], true)).not.toContain("Harbor clip");
    expect(titles([], false)).toContain("Harbor clip");
  });
});
