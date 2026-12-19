import {
  type Chat,
  DeviceIdSchema,
  type Schedule,
} from "@instrument-org/workspace/electron";
import { Temporal } from "temporal-polyfill";
import { describe, expect, it, vi } from "vitest";

import { countScheduledHere } from "../schedules/scheduled-here";
import { trayView } from "./tray-view";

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

describe("trayView", () => {
  it("shows the plain icon and one line while no chat waits or works, unread or not", () => {
    expect(
      trayView([
        chat({ status: "idle", title: "Q3 board update", unread: true }),
      ]),
    ).toEqual({
      icon: "idle",
      sections: [],
      summary: "Chats that are working or need you show here.",
    });
  });

  it("lists what needs you before what is working, newest first, archived left out", () => {
    const view = trayView([
      chat({
        latest: {
          at: 5,
          kind: "question",
          text: "Can Instrument use Downloads?\nMore",
        },
        runningTasks: [
          {
            id: "ses_waiting_task",
            step: "Reading invoices",
            title: "Invoices",
          },
        ],
        status: "waiting",
        title: "Renewal reminders",
      }),
      chat({
        ownStep: "Reading plans on zendesk.com",
        status: "working",
        title: "Pricing",
      }),
      chat({
        runningTasks: [
          {
            id: "ses_task",
            step: "Writing q3-board-update.md",
            title: "Board",
          },
        ],
        status: "working",
        title: "Board update",
      }),
      chat({ archived: true, status: "working", title: "Put away" }),
    ]);
    expect(view.icon).toBe("ask");
    expect(view.summary).toBe("2 chats working, 1 chat needs you");
    expect(
      view.sections.map(({ chats, label, more }) => ({
        label,
        more,
        rows: chats.map((each) => `${each.title}: ${each.line ?? ""}`),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "label": "Needs you",
          "more": 0,
          "rows": [
            "Renewal reminders: Can Instrument use Downloads?",
          ],
        },
        {
          "label": "Working",
          "more": 0,
          "rows": [
            "Board update: Writing q3-board-update.md",
            "Pricing: Reading plans on zendesk.com",
          ],
        },
      ]
    `);
  });

  it("caps a section at eight chats and counts the rest", () => {
    const view = trayView(
      Array.from({ length: 11 }, (_, i) =>
        chat({ status: "working", title: `Chat ${i.toString()}` }),
      ),
    );
    expect(view.icon).toBe("working");
    expect(view.summary).toBe("11 chats working");
    expect(view.sections[0]?.chats).toHaveLength(8);
    expect(view.sections[0]?.more).toBe(3);
  });

  it("lists scheduled chats soonest first, naming another computer, after what is working", () => {
    const chats = [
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
        schedule: schedule("2026-12-14T09:00:00", "weekly"),
        status: "idle",
        title: "Invoices into the spreadsheet",
      }),
      chat({
        schedule: schedule("2026-12-07T09:00:00", "daily", { paused: true }),
        status: "idle",
        title: "Paused digest",
      }),
      chat({
        archived: true,
        schedule: schedule("2026-12-07T09:00:00", "daily"),
        status: "idle",
        title: "Put away",
      }),
    ];
    const schedules = {
      here: HERE,
      nameOf: (device: string) =>
        device === MAC_MINI ? "Mac mini" : undefined,
      now: NOW,
    };
    const view = trayView(chats, schedules);
    expect(view.icon).toBe("idle");
    expect(view.summary).toBe("Nothing working");
    expect(
      view.sections.map(({ chats: rows, label }) => ({
        label,
        rows: rows.map((each) => `${each.title}: ${each.line ?? ""}`),
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "label": "Scheduled",
          "rows": [
            "Board metrics digest: Today at 7:00 AM on Mac mini",
            "Competitor pricing watch: Tomorrow at 8:00 AM",
            "Invoices into the spreadsheet: Mon, Dec 14 at 9:00 AM",
          ],
        },
      ]
    `);
    expect(trayView(chats).sections).toEqual([]);

    const working = trayView(
      [
        chat({
          ownStep: "Reading intercom.com/pricing",
          schedule: schedule("2026-12-08T08:00:00", "daily"),
          status: "working",
          title: "Competitor pricing watch",
        }),
        ...chats.slice(1),
      ],
      schedules,
    );
    expect(working.summary).toBe("1 chat working");
    expect(
      working.sections.map(({ chats: rows, label }) => [
        label,
        rows.map((each) => each.title),
      ]),
    ).toMatchInlineSnapshot(`
      [
        [
          "Working",
          [
            "Competitor pricing watch",
          ],
        ],
        [
          "Scheduled",
          [
            "Board metrics digest",
            "Invoices into the spreadsheet",
          ],
        ],
      ]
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
});
