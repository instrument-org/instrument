import { describe, expect, it, vi } from "vitest";

import { type Chat } from "./chats";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

/** The lists `liveChatList` yields, one after another, as the test sets them. */
const lists = vi.hoisted(() => [] as Chat[][]);

vi.mock("./live-chat-list", () => ({
  liveChatList: async function* () {
    yield* lists;
  },
}));

const { liveTrayChats } = await import("./live-tray-chats");
const { trayChatsOf } = await import("./tray-chats");

/** A chat with only what the menu reads set; the rest is filler it never reads. */
function chat(
  over: { [K in keyof Chat]?: unknown } & Pick<Chat, "status"> & {
      id: string;
    },
): Chat {
  // A test double: the menu reads none of the fields left at their filler.
  return {
    archived: false,
    lastUserMessageAt: 1,
    runningTasks: [],
    title: over.id,
    unread: false,
    ...over,
  } as Chat;
}

describe("the chats the menu bar can show", () => {
  it("are those at work or on a schedule, each with the first line of its step and where it stands", () => {
    const schedule = {
      name: "Every day",
      paused: false,
      rule: { start: "2026-12-07T09:00:00", timeZone: "America/New_York" },
      runsOn: "dev_00000001",
    };
    expect(
      trayChatsOf([
        chat({ id: "idle", status: "idle" }),
        chat({ archived: true, id: "put away", status: "working" }),
        chat({
          id: "pricing",
          latest: { at: 5, kind: "step", text: "Reading\nplans" },
          ownStep: "Reading plans\non zendesk.com",
          status: "working",
        }),
        chat({
          id: "board",
          latest: { at: 6, kind: "step", text: "Writing\nthe board" },
          runningTasks: [{ id: "ses_t", step: "Writing", title: "Board" }],
          status: "working",
        }),
        chat({ id: "digest", schedule, status: "waiting" }),
      ]),
    ).toEqual([
      {
        id: "pricing",
        lastUserMessageAt: 1,
        latest: { at: 5, text: "Reading" },
        status: "working",
        step: "Reading plans",
        title: "pricing",
        unread: false,
      },
      {
        id: "board",
        lastUserMessageAt: 1,
        latest: { at: 6, text: "Writing" },
        status: "working",
        title: "board",
        unread: false,
      },
      {
        id: "digest",
        lastUserMessageAt: 1,
        schedule,
        status: "waiting",
        title: "digest",
        unread: false,
      },
    ]);
  });

  it("are sent again only when what the menu reads of them changes", async () => {
    const working = chat({
      id: "pricing",
      ownStep: "Reading",
      status: "working",
    });
    lists.splice(
      0,
      lists.length,
      [working],
      // A chat the menu never shows moved.
      [working, chat({ id: "idle", status: "idle", updatedAt: 2 })],
      // The step moved on, but not its first line.
      [{ ...working, ownStep: "Reading\nmore" }],
      // A reply it has not shown the person, for its dot.
      [{ ...working, unread: true }],
      [{ ...working, status: "waiting" }],
    );

    const sent: string[][] = [];
    for await (const shown of liveTrayChats(recordingWorkspace(), undefined)) {
      sent.push(shown.map(({ id }) => id));
    }

    expect(sent).toEqual([["pricing"], ["pricing"], []]);
  });
});
