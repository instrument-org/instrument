import {
  type Chat,
  type Schedule,
  trayChatsOf,
} from "@instrument-org/workspace/chats";
import { DeviceIdSchema } from "@instrument-org/workspace/device";
import { Temporal } from "temporal-polyfill";
import { describe, expect, it, vi } from "vitest";

import { countScheduledHere } from "../schedules/scheduled-here";
import {
  chatsAfterRunEnded,
  type TraySchedules,
  trayView as viewOf,
} from "./tray-view";

/** The menu bar's view of `chats`, as the host hands it the ones it can show. */
function trayView(chats: Chat[], schedules?: TraySchedules) {
  return viewOf(trayChatsOf(chats), schedules);
}

// Electron's V8 has Temporal; the Node that runs the tests has none.
if (!("Temporal" in globalThis)) Object.assign(globalThis, { Temporal });
// Run times read in the schedules' own zone.
vi.stubEnv("TZ", "America/New_York");

const HERE = DeviceIdSchema.parse("dev_00000001");
const MAC_MINI = DeviceIdSchema.parse("dev_00000002");

/** Monday, December 7, 2026, 6:00 AM in New York. */
const NOW = Date.parse("2026-12-07T11:00:00Z");

/** A schedule running from `start`, New York time, by `frequency`. */
function schedule(
  start: string,
  frequency: "daily" | "weekly",
  over: Partial<Schedule> = {},
): Schedule {
  return {
    name: `Every ${frequency === "daily" ? "day" : "week"}`,
    paused: false,
    rule: {
      recurrenceRules: [{ frequency }],
      start,
      timeZone: "America/New_York",
    },
    runsOn: HERE,
    ...over,
  };
}

let next = 0;

/** A chat with only what the menu reads set; the rest is filler a row never shows. */
function chat(
  over: { [K in keyof Chat]?: unknown } & Pick<Chat, "status" | "title">,
): Chat {
  next += 1;
  // A test double: the menu reads none of the fields left at their filler.
  return {
    archived: false,
    createdAt: 0,
    firstAsk: "",
    holds: { apps: [], files: [], sites: [] },
    id: `chat-${next.toString()}`,
    lastUserMessageAt: next,
    ownWorking: false,
    runningTasks: [],
    sessionId: `ses_${next.toString()}`,
    starred: false,
    titleByApp: false,
    titled: true,
    unread: false,
    unreadByUser: false,
    updatedAt: next,
    working: false,
    ...over,
  } as Chat;
}

/** A view's sections as "title: line" rows. */
function rowsOf(view: ReturnType<typeof trayView>) {
  return Object.fromEntries(
    view.sections.map(({ chats, label }) => [
      label,
      chats.map((each) => `${each.title}: ${each.line ?? ""}`),
    ]),
  );
}

const SCHEDULES = {
  locale: "en-US",
  nameOf: (device: string) => (device === MAC_MINI ? "Mac mini" : undefined),
  now: NOW,
};

describe("trayView", () => {
  it("lists the chats at work, newest first, and none that waits on the person", () => {
    const waiting = chat({
      latest: {
        at: 5,
        kind: "question",
        text: "Can Instrument use Downloads?",
      },
      status: "waiting",
      title: "Renewal reminders",
    });
    expect(trayView([waiting], SCHEDULES)).toEqual({
      icon: "idle",
      sections: [],
    });

    const view = trayView([
      waiting,
      chat({
        ownStep: "Reading plans on zendesk.com",
        status: "working",
        title: "Pricing",
      }),
      chat({
        latest: { at: 100, kind: "step", text: "Writing q3-board-update.md" },
        status: "working",
        title: "Board update",
      }),
      chat({ archived: true, status: "working", title: "Put away" }),
    ]);
    expect(view.icon).toBe("working");
    expect(rowsOf(view)).toMatchInlineSnapshot(`
      {
        "Working": [
          "Board update: Writing q3-board-update.md",
          "Pricing: Reading plans on zendesk.com",
        ],
      }
    `);
  });

  it("gives each chat the dot it has in the sidebar", () => {
    const daily = { schedule: schedule("2026-12-07T09:00:00", "daily") };
    const { sections } = trayView(
      [
        chat({ status: "working", title: "At work", unread: true }),
        chat({ ...daily, status: "waiting", title: "Asking", unread: true }),
        chat({ ...daily, status: "failed", title: "Failed", unread: true }),
        chat({ ...daily, status: "idle", title: "Read" }),
      ],
      SCHEDULES,
    );
    expect(
      Object.fromEntries(
        sections.flatMap(({ chats }) => chats.map((c) => [c.title, c.dot])),
      ),
    ).toEqual({
      Asking: "asking",
      "At work": "unread",
      Failed: "stopped",
      Read: undefined,
    });
  });

  it("caps a section at eight chats and counts the rest", () => {
    const view = trayView(
      Array.from({ length: 11 }, (_, i) =>
        chat({ status: "working", title: `Chat ${i.toString()}` }),
      ),
    );
    expect(view.sections[0]?.chats).toHaveLength(8);
    expect(view.sections[0]?.more).toBe(3);
  });

  it("lists scheduled chats soonest first, naming each computer the menu has a name for, then the paused ones", () => {
    const chats = [
      chat({
        schedule: schedule("2026-12-07T09:00:00", "daily", {
          paused: true,
          runsOn: MAC_MINI,
        }),
        status: "idle",
        title: "Paused digest",
      }),
      chat({
        schedule: schedule("2026-12-08T08:00:00", "daily"),
        status: "idle",
        title: "Competitor pricing watch",
      }),
      chat({
        schedule: schedule("2026-12-07T07:00:00", "daily", {
          runsOn: MAC_MINI,
        }),
        status: "idle",
        title: "Board metrics digest",
      }),
      chat({
        archived: true,
        schedule: schedule("2026-12-07T09:00:00", "daily"),
        status: "idle",
        title: "Put away",
      }),
      chat({
        schedule: {
          ...schedule("2026-12-06T09:00:00", "daily"),
          rule: { start: "2026-12-06T09:00:00", timeZone: "America/New_York" },
        },
        status: "idle",
        title: "Ran once",
      }),
      chat({
        schedule: {
          ...schedule("2026-12-06T09:00:00", "daily", { paused: true }),
          rule: { start: "2026-12-06T09:00:00", timeZone: "America/New_York" },
        },
        status: "idle",
        title: "Paused past its only run",
      }),
      chat({
        ownStep: "Reading intercom.com/pricing",
        schedule: schedule("2026-12-08T08:00:00", "daily"),
        status: "working",
        title: "Running now",
      }),
    ];
    expect(rowsOf(trayView(chats, SCHEDULES))).toMatchInlineSnapshot(`
      {
        "Scheduled": [
          "Board metrics digest: Today at 7:00 AM on Mac mini",
          "Competitor pricing watch: Tomorrow at 8:00 AM",
          "Paused digest: Paused on Mac mini",
        ],
        "Working": [
          "Running now: Reading intercom.com/pricing",
        ],
      }
    `);
    expect(rowsOf(trayView(chats))).not.toHaveProperty("Scheduled");
  });

  it("says a scheduled chat's run waits on the person until its next run comes due", () => {
    /** One that runs daily at 5:00 AM, an hour before now, with a card asked at `at`. */
    const asking = (title: string, at: string) =>
      chat({
        latest: {
          at: Date.parse(at),
          kind: "question",
          text: "Sign in to Intercom\nMore",
        },
        schedule: schedule("2026-12-01T05:00:00", "daily"),
        status: "waiting",
        title,
      });
    const view = trayView(
      [
        chat({
          schedule: schedule("2026-12-07T07:00:00", "daily"),
          status: "idle",
          title: "Sooner",
        }),
        asking("Asked by the last run", "2026-12-07T10:03:00Z"),
        asking("Asked the day before", "2026-12-06T10:03:00Z"),
      ],
      SCHEDULES,
    );
    expect(view.icon).toBe("idle");
    expect(rowsOf(view)).toMatchInlineSnapshot(`
      {
        "Scheduled": [
          "Asked by the last run: Sign in to Intercom",
          "Sooner: Today at 7:00 AM",
          "Asked the day before: Tomorrow at 5:00 AM",
        ],
      }
    `);
  });
});

describe("countScheduledHere", () => {
  it("counts this computer's schedules with a run to come", () => {
    expect(
      countScheduledHere(
        [
          chat({
            schedule: schedule("2026-12-08T08:00:00", "daily"),
            status: "working",
            title: "Here",
          }),
          chat({
            schedule: schedule("2026-12-08T08:00:00", "daily", {
              runsOn: MAC_MINI,
            }),
            status: "idle",
            title: "Elsewhere",
          }),
          chat({
            schedule: schedule("2026-12-08T08:00:00", "daily", {
              paused: true,
            }),
            status: "idle",
            title: "Paused",
          }),
          chat({
            archived: true,
            schedule: schedule("2026-12-08T08:00:00", "daily"),
            status: "idle",
            title: "Archived",
          }),
          chat({ status: "idle", title: "Not scheduled" }),
        ],
        HERE,
        NOW,
      ),
    ).toBe(1);
  });

  it("counts Update memories only beside another chat scheduled here, a paused one included", () => {
    const daily = (over: Partial<Schedule> = {}) =>
      schedule("2026-12-08T08:00:00", "daily", over);
    const updateMemories = chat({
      id: "update-memories-weekly",
      schedule: daily(),
      status: "idle",
      title: "Update memories",
    });
    const counted = (other: Partial<Chat>) =>
      countScheduledHere(
        [updateMemories, chat({ status: "idle", title: "Other", ...other })],
        HERE,
        NOW,
      );
    expect({
      archived: counted({
        archived: true,
        schedule: daily({ paused: true }),
      }),
      elsewhere: counted({ schedule: daily({ runsOn: MAC_MINI }) }),
      paused: counted({ schedule: daily({ paused: true }) }),
      pausedPastItsRun: counted({
        schedule: {
          ...daily({ paused: true }),
          rule: { start: "2026-12-06T09:00:00", timeZone: "UTC" },
        },
      }),
      running: counted({ schedule: daily() }),
      unscheduled: counted({}),
    }).toEqual({
      archived: 0,
      elsewhere: 0,
      paused: 1,
      pausedPastItsRun: 0,
      running: 2,
      unscheduled: 0,
    });
  });
});

describe("the menu once the run of the workspace's process that listed its chats ended", () => {
  it("shows the icon idle and no chat working, still listing the scheduled ones", () => {
    const daily = chat({
      schedule: schedule("2026-12-07T09:00", "daily"),
      status: "working",
      title: "Morning brief",
    });
    const view = viewOf(chatsAfterRunEnded(trayChatsOf([daily])), SCHEDULES);

    expect(view.icon).toBe("idle");
    expect(view.sections.map(({ label }) => label)).toEqual(["Scheduled"]);
  });
});
