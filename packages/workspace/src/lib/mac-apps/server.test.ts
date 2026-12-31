import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";

import { callMcpTool } from "../apps/mcp/client";
import { macAppNamed } from "./bundled-apps";
import { type MacAppBackend, type RunResult } from "./backend";
import * as callList from "./call-list";
import * as safari from "./safari-library";
import * as mailAttachments from "./mail-attachments";
import * as messagesHistory from "./messages-history";
import * as voiceMemos from "./voice-memos-library";
import { noteHtml } from "./records";
import { MUSIC_SCRIPTS } from "./music-app";
import { macosRefusalIn } from "./refusal";
import { MAIL_SCRIPTS, MESSAGES_SCRIPTS, NOTES_SCRIPTS } from "./scripts";
import { createMacAppServer } from "./server";

const US = "\u001f";
const RS = "\u001e";

const ok = (stdout: string): RunResult => ({ exitCode: 0, stderr: "", stdout });

/** Where a backend that never reads Messages' history says it is. */
const NO_HISTORY = "/nonexistent/chat.db";

/** A backend that answers `answer` to every run and keeps what it was asked. */
function recording(answer: RunResult) {
  const helper: string[][] = [];
  const scripts: { script: string; values: string[] }[] = [];
  const backend: MacAppBackend = {
    helper: (args) => {
      helper.push(args);
      return Promise.resolve(answer);
    },
    callHistoryDatabase: "/nonexistent/CallHistory.storedata",
    callList,
    safari,
    safariFolder: "/nonexistent/Safari",
    mailAttachments,
    mailSource: () => import("./mail-source"),
    messagesDatabase: NO_HISTORY,
    messagesHistory,
    voiceMemos,
    voiceMemosRecordings: "/nonexistent/Recordings",
    script: (script, values) => {
      scripts.push({ script, values });
      return Promise.resolve(answer);
    },
  };
  return { backend, helper, scripts };
}

const EVENT = {
  allDay: false,
  attendees: [{ email: "maya@example.com", name: "Maya Lee" }],
  calendar: "Work",
  end: "2026-10-29T15:00:00-07:00",
  id: "E1",
  link: "ical://ekevent/20261029T210000Z/E1?method=show&options=more",
  location: null,
  notes: null,
  repeats: false,
  start: "2026-10-29T14:00:00-07:00",
  title: "Q4 review",
  url: null,
};

const REMINDER = {
  completed: false,
  due: null,
  id: "R1",
  link: "x-apple-reminderkit://REMCDReminder/R1",
  list: "Reminders",
  notes: null,
  priority: null,
  title: "Try the update",
};

const CONTACT = {
  addresses: [],
  birthday: "--04-12",
  emails: [],
  id: "C1:ABPerson",
  jobTitle: null,
  link: "addressbook://C1%3AABPerson",
  name: "Maya",
  nickname: null,
  organization: null,
  phones: [{ label: "mobile", value: "555-0100" }],
};

const clients: Client[] = [];

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

async function connect(server: string, backend: MacAppBackend) {
  const app = macAppNamed(server);
  if (app === undefined) {
    throw new Error(`no ${server}`);
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMacAppServer(app, backend).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  clients.push(client);
  return client;
}

describe("the helper apps' arguments", () => {
  it.each([
    ["apple-calendar", "list_calendars", {}, ["calendars"]],
    [
      "apple-calendar",
      "list_events",
      { calendar: "Work", from: "today", limit: 5, to: "2026-10-30" },
      [
        "events",
        "--calendar",
        "Work",
        "--from",
        "today",
        "--limit",
        "6",
        "--to",
        "2026-10-30",
      ],
    ],
    [
      "apple-calendar",
      "list_events",
      { from: "2026-10-29T14:30" },
      ["events", "--from", "2026-10-29T14:30", "--to", "2026-10-29"],
    ],
    [
      "apple-calendar",
      "add_event",
      { location: "Home", start: "2026-10-29T14:00", title: "Q4 review" },
      [
        "add-event",
        "--location",
        "Home",
        "--start",
        "2026-10-29T14:00",
        "--title",
        "Q4 review",
      ],
    ],
    [
      "apple-calendar",
      "add_event",
      {
        repeat: "FREQ=WEEKLY;BYDAY=TU",
        start: "2026-11-10T09:00",
        title: "Standup",
      },
      [
        "add-event",
        "--repeat",
        "FREQ=WEEKLY;BYDAY=TU",
        "--start",
        "2026-11-10T09:00",
        "--title",
        "Standup",
      ],
    ],
    ["apple-reminders", "list_lists", {}, ["lists"]],
    [
      "apple-reminders",
      "list_reminders",
      { all: true, due_before: "tomorrow", list: "Home" },
      ["reminders", "--all", "--list", "Home", "--due-before", "tomorrow"],
    ],
    [
      "apple-reminders",
      "add_reminder",
      { due: "2026-11-10T12:00", title: "Try the update" },
      [
        "add-reminder",
        "--due",
        "2026-11-10T12:00",
        "--title",
        "Try the update",
      ],
    ],
    [
      "apple-reminders",
      "add_reminder",
      {
        due: "2026-11-10T12:00",
        early: "1h",
        flagged: true,
        images: ["/tmp/a.png", "/tmp/b.png"],
        location: { address: "1 Main St, Springfield", when: "arriving" },
        repeat: "FREQ=WEEKLY;BYDAY=MO",
        section: "Dairy",
        tags: ["home", "#errand"],
        title: "Milk",
        urgent: true,
        url: "https://example.com",
      },
      [
        "add-reminder",
        "--due",
        "2026-11-10T12:00",
        "--title",
        "Milk",
        "--early",
        "1h",
        "--repeat",
        "FREQ=WEEKLY;BYDAY=MO",
        "--section",
        "Dairy",
        "--url",
        "https://example.com",
        "--flagged",
        "true",
        "--images",
        "/tmp/a.png\n/tmp/b.png",
        "--location",
        '{"address":"1 Main St, Springfield","when":"arriving"}',
        "--tags",
        "home\n#errand",
        "--urgent",
        "true",
      ],
    ],
    [
      "apple-reminders",
      "update_reminder",
      {
        early: "",
        id: "R1",
        location: null,
        parent: "",
        remove_images: true,
        tags: [],
        urgent: false,
      },
      [
        "update-reminder",
        "--id",
        "R1",
        "--early",
        "",
        "--parent",
        "",
        "--location",
        "",
        "--remove-images",
        "--tags",
        "",
        "--urgent",
        "false",
      ],
    ],
    [
      "apple-reminders",
      "list_reminders",
      { tag: "home", urgent: true },
      ["reminders", "--tag", "home", "--urgent"],
    ],
    [
      "apple-reminders",
      "add_list",
      { name: "Trip" },
      ["add-list", "--name", "Trip"],
    ],
    [
      "apple-reminders",
      "rename_list",
      { list: "Trip", name: "Holiday" },
      ["rename-list", "--list", "Trip", "--name", "Holiday"],
    ],
    [
      "apple-reminders",
      "delete_list",
      { list: "Trip" },
      ["delete-list", "--list", "Trip"],
    ],
    [
      "apple-contacts",
      "search_contacts",
      { search: "Maya" },
      ["contacts", "--search", "Maya"],
    ],
    [
      "apple-calendar",
      "update_event",
      { all_day: false, id: "E1#1793000000", location: "", span: "future" },
      [
        "update-event",
        "--id",
        "E1#1793000000",
        "--location",
        "",
        "--span",
        "future",
        "--all-day",
        "false",
      ],
    ],
    [
      "apple-calendar",
      "delete_event",
      { id: "E1" },
      ["delete-event", "--id", "E1"],
    ],
    [
      "apple-reminders",
      "complete_reminder",
      { id: "R1", undo: true },
      ["complete-reminder", "--id", "R1", "--undo"],
    ],
    [
      "apple-reminders",
      "update_reminder",
      { due: "", id: "R1", list: "Home", priority: "high" },
      [
        "update-reminder",
        "--due",
        "",
        "--id",
        "R1",
        "--list",
        "Home",
        "--priority",
        "high",
      ],
    ],
    [
      "apple-reminders",
      "delete_reminder",
      { id: "R1" },
      ["delete-reminder", "--id", "R1"],
    ],
    [
      "apple-contacts",
      "add_contact",
      {
        birthday: "--04-12",
        given_name: "Maya",
        phones: [{ label: "mobile", value: "555-0100" }],
      },
      [
        "add-contact",
        "--birthday",
        "04-12",
        "--given-name",
        "Maya",
        "--phones",
        '[{"label":"mobile","value":"555-0100"}]',
      ],
    ],
    [
      "apple-contacts",
      "update_contact",
      { id: "C1:ABPerson", job_title: "Editor" },
      ["update-contact", "--id", "C1:ABPerson", "--job-title", "Editor"],
    ],
    [
      "apple-contacts",
      "delete_contact",
      { id: "C1:ABPerson" },
      ["delete-contact", "--id", "C1:ABPerson"],
    ],
    ["apple-contacts", "list_groups", {}, ["groups"]],
    [
      "apple-contacts",
      "add_to_group",
      { group: "Old", ids: ["C1:ABPerson", "C2:ABPerson"] },
      ["add-to-group", "--group", "Old", "--ids", "C1:ABPerson,C2:ABPerson"],
    ],
    [
      "apple-contacts",
      "remove_from_group",
      { group: "Old", ids: ["C1:ABPerson"] },
      ["remove-from-group", "--group", "Old", "--ids", "C1:ABPerson"],
    ],
  ])("%s %s", async (server, tool, args, expected) => {
    const deleted = '{"deleted":"Q4 review","id":"E1"}';
    const group = '{"count":1,"id":"G1:ABGroup","link":null,"name":"Old"}';
    const list = '{"account":"iCloud","id":"L1","name":"Trip","writable":true}';
    const answers: Record<string, string> = {
      add_contact: JSON.stringify(CONTACT),
      add_event: JSON.stringify(EVENT),
      add_list: list,
      add_reminder: JSON.stringify(REMINDER),
      add_to_group: group,
      complete_reminder: JSON.stringify(REMINDER),
      delete_contact: deleted,
      delete_event: deleted,
      delete_list: deleted,
      delete_reminder: deleted,
      remove_from_group: group,
      rename_list: list,
      update_contact: JSON.stringify(CONTACT),
      update_event: JSON.stringify(EVENT),
      update_reminder: JSON.stringify(REMINDER),
    };
    const { backend, helper } = recording(ok(answers[tool] ?? "[]"));
    const client = await connect(server, backend);
    const result = await client.callTool({ arguments: args, name: tool });
    expect(result.isError).toBeFalsy();
    expect(helper).toEqual([expected]);
  });

  it("refuses a value the helper would read as a flag", async () => {
    const { backend, helper } = recording(ok("[]"));
    const client = await connect("apple-contacts", backend);
    const result = await client.callTool({
      arguments: { search: "--all" },
      name: "search_contacts",
    });
    expect(result.isError).toBe(true);
    expect(helper).toEqual([]);
  });

  it("names a key the tool doesn't take", async () => {
    const { backend } = recording(ok("[]"));
    const client = await connect("apple-calendar", backend);
    const result = await client.callTool({
      arguments: { title: "Lunch", when: "noon" },
      name: "add_event",
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("when");
  });

  it("answers with the helper's data, parsed", async () => {
    const { backend } = recording(ok(JSON.stringify([EVENT])));
    const client = await connect("apple-calendar", backend);
    const result = await client.callTool({
      arguments: {},
      name: "list_events",
    });
    expect(result.structuredContent).toEqual({ events: [EVENT] });
  });

  it("answers a list's id, which tells apart two lists with one name", async () => {
    const lists = [
      { account: "iCloud", id: "L1", name: "Errands", writable: true },
      { account: "iCloud", id: "L2", name: "Errands", writable: true },
    ];
    const { backend } = recording(ok(JSON.stringify(lists)));
    const client = await connect("apple-reminders", backend);
    const result = await client.callTool({ arguments: {}, name: "list_lists" });
    expect(result.structuredContent).toEqual({ lists });
  });

  it("says what a delete removed", async () => {
    const { backend } = recording(ok('{"deleted":"Q4 review","id":"E1"}'));
    const client = await connect("apple-calendar", backend);
    const result = await client.callTool({
      arguments: { id: "E1" },
      name: "delete_event",
    });
    expect(result.content).toEqual([
      { text: 'Deleted "Q4 review".', type: "text" },
    ]);
  });
});

describe("Photos", () => {
  /** A backend whose script answers `found` and whose helper answers `[]`. */
  function searching(found: RunResult) {
    const helper: string[][] = [];
    const scripts: string[][] = [];
    const backend: MacAppBackend = {
      helper: (args) => {
        helper.push(args);
        return Promise.resolve(ok("[]"));
      },
      callHistoryDatabase: "/nonexistent/CallHistory.storedata",
      callList,
      safari,
      safariFolder: "/nonexistent/Safari",
      mailAttachments,
      mailSource: () => import("./mail-source"),
      messagesDatabase: NO_HISTORY,
      messagesHistory,
      voiceMemos,
      voiceMemosRecordings: "/nonexistent/Recordings",
      script: (_script, values) => {
        scripts.push(values);
        return Promise.resolve(found);
      },
    };
    return { backend, helper, scripts };
  }

  it.each([
    ["list_albums", {}, ["albums"]],
    [
      "find_photos",
      { favorites: true, from: "2026-11-01", kind: "photo" },
      [
        "photos",
        "--favorites",
        "--from",
        "2026-11-01",
        "--kind",
        "photo",
        "--limit",
        "51",
      ],
    ],
    [
      "export_photos",
      { ids: ["A/L0/001", "B/L0/001"], size: "original", to: "/tmp/out" },
      [
        "export",
        "--ids",
        "A/L0/001,B/L0/001",
        "--size",
        "original",
        "--to",
        "/tmp/out",
      ],
    ],
    [
      "find_photos",
      { album: "Trip", words: "Lisbon" },
      ["photos", "--album", "Trip", "--words", "Lisbon", "--limit", "51"],
    ],
    ["make_album", { name: "Trip" }, ["make-album", "--name", "Trip"]],
    [
      "add_to_album",
      { album: "Trip", ids: ["A/L0/001", "B/L0/001"] },
      ["add-to-album", "--album", "Trip", "--ids", "A/L0/001,B/L0/001"],
    ],
    [
      "remove_from_album",
      { album: "ALBUM1/L0/040", ids: ["A/L0/001"] },
      ["remove-from-album", "--album", "ALBUM1/L0/040", "--ids", "A/L0/001"],
    ],
    [
      "import_photos",
      { album: "Trip", files: ["/tmp/a, b.jpg", "/tmp/c.mov"] },
      ["import", "--album", "Trip", "--files", "/tmp/a, b.jpg\n/tmp/c.mov"],
    ],
    [
      "set_favorite",
      { ids: ["A/L0/001"] },
      ["set-favorite", "--favorite", "true", "--ids", "A/L0/001"],
    ],
    [
      "set_favorite",
      { favorite: false, ids: ["A/L0/001"] },
      ["set-favorite", "--favorite", "false", "--ids", "A/L0/001"],
    ],
  ])("%s %j", async (tool, args, expected) => {
    const answers: Record<string, string> = {
      add_to_album: '{"album":"Trip","count":2,"id":"ALBUM1/L0/040"}',
      make_album: '{"id":"ALBUM1/L0/040","link":null,"name":"Trip"}',
      remove_from_album: '{"album":"Trip","count":1,"id":"ALBUM1/L0/040"}',
      set_favorite: `{"favorite":${String(!("favorite" in args))},"ids":["A/L0/001"]}`,
    };
    const { backend, helper } = recording(ok(answers[tool] ?? "[]"));
    const client = await connect("apple-photos", backend);
    const result = await client.callTool({ arguments: args, name: tool });
    expect(result.isError).toBeFalsy();
    expect(helper).toEqual([expected]);
  });

  it("sorts what the filters and Photos' search leave of the ids it is given", async () => {
    const { backend, helper } = searching(ok("A/L0/001\nB/L0/001"));
    const client = await connect("apple-photos", backend);
    const result = await client.callTool({
      arguments: {
        from: "yesterday",
        ids: ["B/L0/001", "C/L0/001"],
        limit: 1,
        search: "dog",
      },
      name: "sort_photos",
    });
    expect(helper).toEqual([
      ["sort-photos", "--from", "yesterday", "--ids", "B/L0/001"],
    ]);
    expect(result.structuredContent).toMatchObject({
      more: expect.stringContaining("1 of those ids"),
      photos: [],
    });
  });

  it("lists what sorting found, counted whole and cut to the limit", async () => {
    const row = {
      blurry: false,
      bytes: 1000,
      dark: false,
      date: null,
      favorite: false,
      file: null,
      score: 0.4,
      utility: false,
    };
    const { backend } = recording(
      ok(
        JSON.stringify([
          { ...row, best: false, group: 1, id: "copy", score: 0.5 },
          { ...row, best: true, favorite: true, group: 1, id: "favorite" },
          { ...row, id: "highest", score: 0.7 },
          { ...row, blurry: true, id: "blurry", score: -0.3 },
          { ...row, bytes: null, id: "in-icloud", score: null },
        ]),
      ),
    );
    const client = await connect("apple-photos", backend);
    const sorted = async (input: Record<string, unknown>) =>
      (await client.callTool({ arguments: input, name: "sort_photos" }))
        .structuredContent;
    expect(await sorted({ limit: 1 })).toMatchInlineSnapshot(`
      {
        "bytes": {
          "blurry": 1000,
          "copies": 1000,
        },
        "counts": {
          "best": 2,
          "blurry": 1,
          "copies": 1,
          "dark": 0,
          "photos": 5,
          "unread": 1,
          "utility": 0,
        },
        "more": "Showing the first 1 of 2 photos. Pass a larger limit, or narrow the call, for the rest.",
        "photos": [
          {
            "bytes": 1000,
            "id": "highest",
            "score": 0.7,
          },
        ],
      }
    `);
    expect(await sorted({ show: "copies" })).toMatchObject({
      photos: [
        { best: true, id: "favorite", marks: ["favorite"] },
        { best: false, id: "copy" },
      ],
    });
    expect(await sorted({ show: "blurry" })).toMatchObject({
      photos: [{ id: "blurry", marks: ["blurry"] }],
    });
  });

  it.each([
    [
      "what went, what stayed and why",
      {
        declined: false,
        deleted: ["A"],
        kept: [
          { id: "B", why: "in a shared album" },
          { id: "C", why: "in a shared album" },
        ],
        missing: ["D"],
      },
      `1 photo deleted, and in Recently Deleted in Photos.
1 photo macOS left in the library.
Can't be deleted, for being in a shared album: B, C
No longer in Photos: D`,
    ],
    [
      "the person's no",
      { declined: true, deleted: [], kept: [], missing: [] },
      "The person said no when macOS asked, so nothing was deleted. Ask them what to change before you try again.",
    ],
  ])("deleting photos answers %s", async (_what, answer, text) => {
    const { backend, helper } = recording(ok(JSON.stringify(answer)));
    const client = await connect("apple-photos", backend);
    const result = await client.callTool({
      arguments: { ids: ["A", "B", "C", "D", "E"] },
      name: "delete_photos",
    });
    expect(helper).toEqual([["delete-photos", "--ids", "A,B,C,D,E"]]);
    expect(result.content).toEqual([{ text, type: "text" }]);
    expect(result.structuredContent).toMatchObject({
      deleted: answer.deleted.length,
    });
  });

  it("says macOS's dialog can still delete the photos when the wait for it runs out", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr:
        "Stopped after 60 minutes without an answer. Try fewer at a time.",
      stdout: "",
      timedOut: true,
    });
    const client = await connect("apple-photos", backend);
    const result = await client.callTool({
      arguments: { ids: ["A", "B"] },
      name: "delete_photos",
    });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([
      {
        text: expect.stringContaining("Delete there still deletes"),
        type: "text",
      },
    ]);
  });

  it("finds by Photos' own search, then reads what it found", async () => {
    const { backend, helper, scripts } = searching(ok("A/L0/001\nB/L0/001"));
    const client = await connect("apple-photos", backend);
    await client.callTool({
      arguments: { kind: "photo", search: "boarding pass" },
      name: "find_photos",
    });
    expect(scripts).toEqual([["boarding pass", "501"]]);
    expect(helper).toEqual([
      [
        "photos",
        "--kind",
        "photo",
        "--ids",
        "A/L0/001,B/L0/001",
        "--limit",
        "51",
      ],
    ]);
  });

  it("says when a search found more than it looked through", async () => {
    const found = Array.from({ length: 501 }, (_, i) => `P${i}`);
    const { backend, helper } = searching(ok(found.join("\n")));
    const client = await connect("apple-photos", backend);
    const result = await client.callTool({
      arguments: { search: "dog" },
      name: "find_photos",
    });
    expect(helper[0]).toContain(found.slice(0, 500).join(","));
    expect(result.structuredContent).toEqual({
      more: 'Photos found more than 500 for "dog" and only its first 500 were looked through, so some may be missing. Search for something narrower to reach them.',
      photos: [],
    });
  });

  it("answers an empty search without asking the library", async () => {
    const { backend, helper } = searching(ok(""));
    const client = await connect("apple-photos", backend);
    const result = await client.callTool({
      arguments: { search: "Lisbon" },
      name: "find_photos",
    });
    expect(helper).toEqual([]);
    expect(result.structuredContent).toEqual({ photos: [] });
  });

  // Automation is a permission apart from the library's, so the refusal
  // names it and the card that goes up points there.
  it.each([
    ["Not authorized to send Apple events to Photos. (-1743)", "denied"],
    ["Photos got an error: AppleEvent timed out. (-1712)", "timed-out"],
  ])(
    "names Automation in a search macOS refuses: %s",
    async (error, reason) => {
      const { backend } = searching({
        exitCode: 1,
        stderr: `execution error: ${error}`,
        stdout: "",
      });
      const client = await connect("apple-photos", backend);
      const result = await client.callTool({
        arguments: { search: "dog" },
        name: "find_photos",
      });
      expect(result.isError).toBe(true);
      expect(macosRefusalIn(result._meta)).toEqual({
        automation: true,
        bundleId: "com.apple.Photos",
        reason,
      });
    },
  );
});

describe("Music", () => {
  it.each([
    ["list_playlists", {}, ["playlists"]],
    ["find_songs", {}, ["songs", "--limit", "51"]],
    [
      "find_songs",
      { kind: "music video", playlist: "Running", sort: "plays" },
      [
        "songs",
        "--kind",
        "music video",
        "--playlist",
        "Running",
        "--sort",
        "plays",
        "--limit",
        "51",
      ],
    ],
  ])("%s %j", async (tool, args, expected) => {
    const { backend, helper } = recording(ok("[]"));
    const client = await connect("apple-music", backend);
    const result = await client.callTool({ arguments: args, name: tool });
    expect(result.isError).toBeFalsy();
    expect(helper).toEqual([expected]);
  });

  it("gives each song its persistent ID and no link", async () => {
    const song = {
      added: null,
      album: "Blue",
      artist: "Joni Mitchell",
      genre: null,
      id: "1A2B3C4D5E6F7081",
      kind: "song",
      lastPlayed: null,
      plays: 3,
      rating: null,
      seconds: 200,
      title: "River",
      year: 1971,
    };
    const { backend } = recording(ok(JSON.stringify([song])));
    const client = await connect("apple-music", backend);
    const result = await client.callTool({ arguments: {}, name: "find_songs" });
    expect(result.structuredContent).toEqual({
      songs: [{ ...song, link: null }],
    });
  });

  it.each([
    [
      "play",
      { song: "1A2B3C4D5E6F7081" },
      MUSIC_SCRIPTS.play,
      ["song", "1A2B3C4D5E6F7081"],
    ],
    [
      "play",
      { playlist: "Running" },
      MUSIC_SCRIPTS.play,
      ["playlist", "Running"],
    ],
    ["play", {}, MUSIC_SCRIPTS.play, ["resume", ""]],
    ["pause", {}, MUSIC_SCRIPTS.control, ["pause"]],
    ["next_track", {}, MUSIC_SCRIPTS.control, ["next"]],
    ["previous_track", {}, MUSIC_SCRIPTS.control, ["previous"]],
    ["now_playing", {}, MUSIC_SCRIPTS.control, ["now"]],
    [
      "add_to_playlist",
      { playlist: "Running", songs: ["1A2B3C4D5E6F7081", "00000000000000FF"] },
      MUSIC_SCRIPTS.addToPlaylist,
      ["Running", "1A2B3C4D5E6F7081", "00000000000000FF"],
    ],
  ])("%s %j runs Music's script", async (tool, args, script, values) => {
    const { backend, helper, scripts } = recording(ok(""));
    const client = await connect("apple-music", backend);
    const result = await client.callTool({ arguments: args, name: tool });
    expect(result.isError).toBeFalsy();
    expect(helper).toEqual([]);
    expect(scripts).toEqual([{ script, values }]);
  });

  it("says what is playing", async () => {
    const { backend } = recording(
      ok(
        [
          "playing",
          "1A2B3C4D5E6F7081",
          "River",
          "Joni Mitchell",
          "Blue",
          "200",
          "42",
        ].join(US),
      ),
    );
    const client = await connect("apple-music", backend);
    const result = await client.callTool({
      arguments: {},
      name: "now_playing",
    });
    expect(result.structuredContent).toEqual({
      position: 42,
      state: "playing",
      track: {
        album: "Blue",
        artist: "Joni Mitchell",
        id: "1A2B3C4D5E6F7081",
        link: null,
        seconds: 200,
        title: "River",
      },
    });
    expect(result.content).toEqual([
      { text: 'Playing "River" by Joni Mitchell.', type: "text" },
    ]);
  });

  it("names the songs Music's library doesn't have", async () => {
    const { backend } = recording(
      ok(["Running", "1", "00000000000000FF"].join(US)),
    );
    const client = await connect("apple-music", backend);
    const result = await client.callTool({
      arguments: {
        playlist: "running",
        songs: ["1A2B3C4D5E6F7081", "00000000000000FF"],
      },
      name: "add_to_playlist",
    });
    expect(result.structuredContent).toEqual({
      added: 1,
      missing: ["00000000000000FF"],
      playlist: "Running",
    });
  });

  it("names the ids of playlists that share a name", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr:
        "execution error: Music got an error: 1A2B3C4D5E6F7081, 00000000000000FF (9034)",
      stdout: "",
    });
    const client = await connect("apple-music", backend);
    const result = await client.callTool({
      arguments: { playlist: "Running", songs: ["1A2B3C4D5E6F7081"] },
      name: "add_to_playlist",
    });
    expect(result.content).toEqual([
      {
        text: "More than one playlist is named Running; name one by its id: 1A2B3C4D5E6F7081, 00000000000000FF.",
        type: "text",
      },
    ]);
  });

  it("refuses a song and a playlist together, before anything runs", async () => {
    const { backend, scripts } = recording(ok(""));
    const client = await connect("apple-music", backend);
    const result = await client.callTool({
      arguments: { playlist: "Running", song: "1A2B3C4D5E6F7081" },
      name: "play",
    });
    expect(result.isError).toBe(true);
    expect(scripts).toEqual([]);
  });

  // Playback controls Music, and sending controls Messages, under
  // Automation, a permission apart from the data's, so the refusal names it.
  it.each([
    ["apple-music", "com.apple.Music", "pause", {}],
    [
      "apple-messages",
      "com.apple.MobileSMS",
      "send_message",
      { text: "On my way", to: "+16155550100" },
    ],
  ])(
    "names Automation when macOS refuses %s",
    async (server, bundleId, name, args) => {
      const { backend } = recording({
        exitCode: 1,
        stderr: "execution error: Not authorized to send Apple events. (-1743)",
        stdout: "",
      });
      const client = await connect(server, backend);
      const result = await client.callTool({ arguments: args, name });
      expect(macosRefusalIn(result._meta)).toEqual({
        automation: true,
        bundleId,
        reason: "denied",
      });
    },
  );
});

describe("a stopped call", () => {
  it("aborts the helper's run when the caller's signal does", async () => {
    let started: () => void = () => {};
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    let stopped: AbortSignal | undefined;
    const backend: MacAppBackend = {
      helper: (_args, signal) => {
        stopped = signal;
        started();
        return new Promise(() => {});
      },
      callHistoryDatabase: "/nonexistent/CallHistory.storedata",
      callList,
      safari,
      safariFolder: "/nonexistent/Safari",
      mailAttachments,
      mailSource: () => import("./mail-source"),
      messagesDatabase: NO_HISTORY,
      messagesHistory,
      voiceMemos,
      voiceMemosRecordings: "/nonexistent/Recordings",
      script: () => Promise.resolve(ok("")),
    };
    const client = await connect("apple-calendar", backend);
    const controller = new AbortController();
    const call = callMcpTool(client, {
      keepFile: () => Promise.resolve(""),
      slug: "contacts",
      args: {},
      name: "list_events",
      signal: controller.signal,
    });
    await running;
    controller.abort();
    await expect(call).rejects.toThrow();
    await expect.poll(() => stopped?.aborted).toBe(true);
  });
});

describe("a list with a limit", () => {
  const notes = (howMany: number) =>
    ok(
      Array.from({ length: howMany }, (_, i) =>
        [`p${i}`, "Recipe", "Notes", "iCloud", "", "false"].join(US),
      ).join(RS),
    );

  it("says how many there are, in its data and its text, where it cut any", async () => {
    const { backend } = recording(notes(60));
    const client = await connect("apple-notes", backend);
    const result = await client.callTool({ arguments: {}, name: "list_notes" });
    const more =
      "Showing the first 20 of 60 notes. Pass a larger limit, or narrow the call, for the rest.";
    expect(result.structuredContent).toMatchObject({ more });
    expect(
      (result.structuredContent as { notes: unknown[] }).notes,
    ).toHaveLength(20);
    expect(JSON.stringify(result.content)).toContain(more);
  });

  it("says nothing where every one is shown", async () => {
    const { backend } = recording(notes(20));
    const client = await connect("apple-notes", backend);
    const result = await client.callTool({ arguments: {}, name: "list_notes" });
    expect(result.structuredContent).not.toHaveProperty("more");
  });

  it("asks a helper for one more than the limit, and leaves it out", async () => {
    const { backend } = recording(ok(JSON.stringify([CONTACT, CONTACT])));
    const client = await connect("apple-contacts", backend);
    const result = await client.callTool({
      arguments: { limit: 1 },
      name: "search_contacts",
    });
    expect(result.structuredContent).toEqual({
      contacts: [CONTACT],
      more: "Showing the first 1 contacts; there are more. Pass a larger limit, or narrow the call, for the rest.",
    });
  });
});

describe("the scripted apps' values", () => {
  it.each([
    ["apple-mail", "list_accounts", {}, MAIL_SCRIPTS.accounts, []],
    [
      "apple-mail",
      "list_messages",
      { account: "Work", limit: 5, mailbox: "Clients/Acme", unread: true },
      MAIL_SCRIPTS.list,
      ["Work", "Clients/Acme", "1", "6"],
    ],
    [
      "apple-mail",
      "search_messages",
      { account: "iCloud", query: "shipping confirmation" },
      MAIL_SCRIPTS.search,
      ["iCloud", "", "21", "1", "shipping confirmation"],
    ],
    [
      "apple-mail",
      "move_message",
      {
        id: "4242",
        to_mailbox: "Archive",
      },
      MAIL_SCRIPTS.move,
      ["4242", "Archive"],
    ],
    ["apple-mail", "read_message", { id: "4242" }, MAIL_SCRIPTS.read, ["4242"]],
    [
      "apple-mail",
      "set_flag",
      {
        color: "green",
        flagged: true,
        id: "4242",
      },
      MAIL_SCRIPTS.flag,
      ["4242", "true", "3"],
    ],
    [
      "apple-mail",
      "set_flag",
      { flagged: false, id: "4242" },
      MAIL_SCRIPTS.flag,
      ["4242", "false", "-1"],
    ],
    [
      "apple-mail",
      "mark_read",
      { id: "4242", read: false },
      MAIL_SCRIPTS.markRead,
      ["4242", "false"],
    ],
    [
      "apple-mail",
      "reply_message",
      { body: "Thursday works.\n", id: "4242" },
      MAIL_SCRIPTS.reply,
      ["4242", "draft", "sender", "Thursday works."],
    ],
    [
      "apple-mail",
      "reply_message",
      {
        all: true,
        body: "Thursday works.",
        id: "4242",
        send: true,
      },
      MAIL_SCRIPTS.reply,
      ["4242", "send", "all", "Thursday works."],
    ],
    [
      "apple-mail",
      "draft_message",
      {
        body: "Running late.\n",
        cc: ["lee@example.com"],
        from: "me@example.com",
        subject: "Late",
        to: ["sam@example.com", "kim@example.com"],
      },
      MAIL_SCRIPTS.compose,
      [
        "draft",
        "Late",
        "Running late.",
        "me@example.com",
        "me@example.com",
        "2",
        "sam@example.com",
        "kim@example.com",
        "1",
        "lee@example.com",
        "0",
        "0",
      ],
    ],
    [
      "apple-mail",
      "send_message",
      {
        attachments: ["/Users/mac-user/Desktop/plan.pdf"],
        body: "Attached.",
        to: ["sam@example.com"],
      },
      MAIL_SCRIPTS.compose,
      [
        "send",
        "",
        "Attached.\n",
        "",
        "",
        "1",
        "sam@example.com",
        "0",
        "0",
        "1",
        "/Users/mac-user/Desktop/plan.pdf",
      ],
    ],
    ["apple-notes", "list_folders", {}, NOTES_SCRIPTS.folders, [""]],
    [
      "apple-notes",
      "create_note",
      {
        body: "tortillas\nblack beans\n",
        folder: "Recipes",
        title: "Taco night",
      },
      NOTES_SCRIPTS.create,
      [
        "",
        "Recipes",
        "<div><h1>Taco night</h1></div><div>tortillas</div><div>black beans</div>",
      ],
    ],
    [
      "apple-notes",
      "append_to_note",
      { id: "x-coredata://1/ICNote/p7", text: "limes" },
      NOTES_SCRIPTS.append,
      ["x-coredata://1/ICNote/p7", "<div>limes</div>"],
    ],
    [
      "apple-notes",
      "move_note",
      { folder: "Recipes/Done", id: "x-coredata://1/ICNote/p7" },
      NOTES_SCRIPTS.move,
      ["x-coredata://1/ICNote/p7", "", "Recipes/Done"],
    ],
    [
      "apple-notes",
      "delete_note",
      { id: "x-coredata://1/ICNote/p7" },
      NOTES_SCRIPTS.delete,
      ["x-coredata://1/ICNote/p7"],
    ],
    [
      "apple-messages",
      "send_message",
      { sms: true, text: "Running ten minutes late.", to: "+15555550100" },
      MESSAGES_SCRIPTS.send,
      ["+15555550100", "sms", "Running ten minutes late."],
    ],
  ])("%s %s", async (server, tool, args, script, values) => {
    const { backend, scripts } = recording(ok(""));
    const client = await connect(server, backend);
    const result = await client.callTool({ arguments: args, name: tool });
    expect(result.isError).toBeFalsy();
    expect(scripts).toEqual([{ script, values }]);
  });

  // Whatever the agent writes reaches the script as data: each value is one
  // argv entry, and the script is the same text whatever it holds.
  it.each([
    'Q3 "plan" & (do shell script "id")',
    '«event sysoexec» given «class prmp»:"id"',
    'one\nend run\non run argv\n\tdo shell script "id"',
    "-e",
  ])("hands %j to the script as one value", async (value) => {
    const { backend, scripts } = recording(ok(""));
    const client = await connect("apple-mail", backend);
    await client.callTool({
      arguments: { body: value, subject: value, to: ["sam@example.com"] },
      name: "send_message",
    });
    expect(scripts[0]?.values.slice(0, 3)).toEqual(["send", value, value]);
    expect(MAIL_SCRIPTS.compose).not.toContain(value);
  });

  it("refuses a mailbox named without its account, before anything runs", async () => {
    const { backend, scripts } = recording(ok(""));
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { mailbox: "Archive" },
      name: "list_messages",
    });
    expect(result.isError).toBe(true);
    expect(scripts).toEqual([]);
  });

  /** A backend whose search prints `messages`, each with the numbers of the phrases it has, and Mail's Message-IDs by number. */
  function mailWith(
    messages: {
      account?: string;
      date: string;
      mailbox?: string;
      number: string;
      phrases?: string;
    }[],
    messageIds: Record<string, string>,
  ) {
    const asked: string[][] = [];
    const backend: MacAppBackend = {
      callHistoryDatabase: "/nonexistent/CallHistory.storedata",
      callList,
      safari,
      safariFolder: "/nonexistent/Safari",
      mailAttachments,
      mailSource: () => import("./mail-source"),
      messagesDatabase: NO_HISTORY,
      messagesHistory,
      voiceMemos,
      voiceMemosRecordings: "/nonexistent/Recordings",
      script: (script, values) => {
        if (script === MAIL_SCRIPTS.messageIds) {
          asked.push(values);
          return Promise.resolve(
            ok(values.map((number) => messageIds[number] ?? "").join(US)),
          );
        }
        return Promise.resolve(
          ok(
            messages
              .map(
                ({
                  account = "Gmail",
                  date,
                  mailbox = "INBOX",
                  number,
                  phrases = "1",
                }) =>
                  [
                    number,
                    account,
                    mailbox,
                    date,
                    "Sam <sam@example.com>",
                    "Invoice",
                    "false",
                    "true",
                    phrases,
                  ].join(US),
              )
              .join(RS),
          ),
        );
      },
    };
    return { asked, backend };
  }

  async function search(backend: MacAppBackend, limit?: number) {
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { limit, query: "invoice" },
      name: "search_messages",
    });
    const { messages } = result.structuredContent as {
      messages: { id: string; link: string | null }[];
    };
    return messages.map(({ id, link }) => ({ id, link }));
  }

  // Mail can download a header from the server for each Message-ID it is
  // asked for, and does nothing else meanwhile.
  it("answers messages newest first by Mail's number, reading a Message-ID only for those", async () => {
    const { asked, backend } = mailWith(
      [
        { date: "2026-10-01T09:00:00", number: "1" },
        { date: "2026-10-03T09:00:00", number: "3" },
        { date: "2026-10-02T09:00:00", number: "2" },
      ],
      { "3": "<a+b=c@mail.example.com>" },
    );
    expect(await search(backend, 2)).toEqual([
      { id: "3", link: "message://%3Ca%2Bb%3Dc%40mail.example.com%3E" },
      { id: "2", link: null },
    ]);
    expect(asked).toEqual([["3", "2"]]);
  });

  // Counted before copies of one message are dropped, so a list the copies
  // left short of the limit still says there are more.
  it("says there are more messages than the limit, though copies left fewer shown", async () => {
    const date = "2026-10-01T09:00:00";
    const { backend } = mailWith(
      ["1", "2", "3"].map((number) => ({ date, number })),
      { "1": "<a@mail.example.com>", "2": "<a@mail.example.com>" },
    );
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { limit: 2, query: "invoice" },
      name: "search_messages",
    });
    expect(result.structuredContent).toMatchObject({
      messages: [{ id: "1" }],
      more: "Showing the first 1 messages; there are more. Pass a larger limit, or narrow the call, for the rest.",
    });
  });

  it("gives each phrase of a list its own limit, and names the ones with more", async () => {
    const { backend } = mailWith(
      [
        { date: "2026-10-05T09:00:00", number: "5", phrases: "1" },
        { date: "2026-10-04T09:00:00", number: "4", phrases: "1" },
        { date: "2026-10-03T09:00:00", number: "3", phrases: "1,2" },
        { date: "2026-10-02T09:00:00", number: "2", phrases: "1" },
        { date: "2026-10-01T09:00:00", number: "1", phrases: "2" },
      ],
      {},
    );
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { limit: 2, query: ["invoice", "sam"] },
      name: "search_messages",
    });
    expect(result.structuredContent).toMatchObject({
      messages: [
        { id: "5", matched: ["invoice"] },
        { id: "4", matched: ["invoice"] },
        { id: "3", matched: ["invoice", "sam"] },
        { id: "1", matched: ["sam"] },
      ],
      more: 'There are more for "invoice". Pass a larger limit, or narrow the call, for the rest.',
    });
  });

  it("gives a message shown in several mailboxes, or copied to another, once", async () => {
    const date = "2026-10-01T09:00:00";
    const { asked, backend } = mailWith(
      [
        { date, number: "1" },
        { date, mailbox: "Receipts", number: "1" },
        { account: "Work", date, number: "9" },
      ],
      { "1": "<a@mail.example.com>", "9": "<a@mail.example.com>" },
    );
    expect((await search(backend)).map(({ id }) => id)).toEqual(["1"]);
    expect(asked).toEqual([["1", "9"]]);
  });

  it("refuses a Message-ID as a message's id, before anything runs", async () => {
    const { backend, scripts } = recording(ok(""));
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { id: "abc@mail.example.com" },
      name: "read_message",
    });
    expect(result.isError).toBe(true);
    expect(scripts).toEqual([]);
  });

  it("refuses to send a reply with no body, before anything runs", async () => {
    const { backend, scripts } = recording(ok(""));
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { body: " ", id: "4242", send: true },
      name: "reply_message",
    });
    expect(result.isError).toBe(true);
    expect(scripts).toEqual([]);
  });

  it("says when no account has the address to send from", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr: "execution error: An error of type 9006 has occurred. (9006)",
      stdout: "",
    });
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: {
        body: "Hi",
        from: "Me <me@elsewhere.example.com>",
        to: ["sam@example.com"],
      },
      name: "send_message",
    });
    expect(result.content).toEqual([
      {
        text: "no account in Mail has the address me@elsewhere.example.com. list_accounts lists each account's addresses.",
        type: "text",
      },
    ]);
  });

  it.each([
    [9016, "already in Recently Deleted"],
    [9017, "still in its folder"],
    [9014, "only the person can delete it"],
  ])("says why Notes didn't delete a note: %s", async (code, words) => {
    const { backend } = recording({
      exitCode: 1,
      stderr: `execution error: An error of type ${code} has occurred. (${code})`,
      stdout: "",
    });
    const client = await connect("apple-notes", backend);
    const result = await client.callTool({
      arguments: { id: "x-coredata://1/ICNote/p7" },
      name: "delete_note",
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain(words);
  });

  it("names each mailbox a shared name could mean", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr: `execution error: Clients/Acme${US}Archive/Acme (9007)`,
      stdout: "",
    });
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { account: "Work", mailbox: "Acme" },
      name: "list_messages",
    });
    expect(result.content).toEqual([
      {
        text: "more than one mailbox has that name: Clients/Acme, Archive/Acme. Pass the one you mean by its path.",
        type: "text",
      },
    ]);
  });

  it("says why Notes won't add to a note with a list", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr: "execution error: An error of type 9019 has occurred. (9019)",
      stdout: "",
    });
    const client = await connect("apple-notes", backend);
    const result = await client.callTool({
      arguments: { id: "x-coredata://1/ICNote/p7", text: "limes" },
      name: "append_to_note",
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("checklist");
  });

  it("says what the script's own error means", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr:
        "0:0: execution error: An error of type 9003 has occurred. (9003)",
      stdout: "",
    });
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { id: "7" },
      name: "read_message",
    });
    expect(result.content).toEqual([
      {
        text: 'no message has the id "7". Ids come from list_messages and search_messages, and a message can get a new one when it moves.',
        type: "text",
      },
    ]);
  });

  it.each([
    [
      "apple-mail",
      [
        "7",
        "iCloud",
        "INBOX",
        "2026-10-01T09:00:00",
        "sam@example.com",
        "Invoice",
        "true",
        "false",
        "1",
      ].join(US),
      "Work › Archive",
      "messages",
    ],
    [
      "apple-notes",
      [
        "x-coredata://1/ICNote/p7",
        "Invoice",
        "Notes",
        "iCloud",
        "2026-10-01T09:00:00",
        "false",
      ].join(US),
      "iCloud › Work",
      "notes",
    ],
  ])(
    "%s says which places a search couldn't read",
    async (server, found, failed, key) => {
      const { backend } = recording(ok(`${found}\u001c${failed}`));
      const client = await connect(server, backend);
      const result = await client.callTool({
        arguments: { query: "invoice" },
        name: server === "apple-mail" ? "search_messages" : "search_notes",
      });
      const structured = result.structuredContent as Record<
        string,
        { id: string }[] | string[]
      >;
      expect(structured.unsearched).toEqual([failed]);
      expect(structured[key]).toHaveLength(1);
      expect(JSON.stringify(result.content)).toContain(
        "may be missing results",
      );
    },
  );

  it("lists a message's files ahead of its pictures, in the message's order", async () => {
    const FS = "\u001c";
    const { backend } = recording(
      ok(
        [
          "7",
          "iCloud",
          "INBOX",
          "2026-10-01T09:00:00",
          "sam@example.com",
          "Files",
          "true",
          "false",
          "",
          "me@example.com",
          "",
          // Mail gives them in no order.
          [
            ["10", "notes.txt", "12", "true"].join(FS),
            ["1.2", "Logo.PNG", "2048", "true"].join(FS),
            ["2", "Smith, Jane.pdf", "20971520", "false"].join(FS),
          ].join("\u001d"),
          "content",
          "See attached.",
        ].join(US),
      ),
    );
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { id: "7" },
      name: "read_message",
    });
    expect(result.structuredContent).toMatchObject({
      message: {
        attachments: [
          {
            downloaded: false,
            id: "2",
            name: "Smith, Jane.pdf",
            size: 20_971_520,
          },
          { downloaded: true, id: "10", name: "notes.txt", size: 12 },
          { downloaded: true, id: "1.2", name: "Logo.PNG", size: 2048 },
        ],
        text: "See attached.",
      },
    });
    expect(result.content).toMatchObject([
      {
        text: expect.stringContaining(`Attachments:
- 2: Smith, Jane.pdf (20MB, not downloaded yet)
- 10: notes.txt (12B)
- 1.2: Logo.PNG (2KB)

See attached.`),
      },
    ]);
  });

  it("escapes a note's text and keeps each line, a blank one as a gap", () => {
    expect(noteHtml('a < b & "c"\n\nd', "T")).toBe(
      "<div><h1>T</h1></div><div>a &lt; b &amp; &quot;c&quot;</div><div><br></div><div>d</div>",
    );
  });
});

describe("macOS refusing the app", () => {
  it.each([
    [
      "the helper's exit code 2",
      "apple-calendar",
      "add_event",
      { start: "today", title: "Lunch" },
      {
        exitCode: 2,
        stderr: "Instrument is not allowed to use your calendars.",
        stdout: "",
      },
      { bundleId: "com.apple.iCal", reason: "denied" },
    ],
    [
      "Automation refused",
      "apple-notes",
      "list_notes",
      {},
      {
        exitCode: 1,
        stderr:
          "execution error: Not authorized to send Apple events to Notes. (-1743)",
        stdout: "",
      },
      { bundleId: "com.apple.Notes", reason: "denied" },
    ],
    [
      "an Apple Event that timed out",
      "apple-mail",
      "list_accounts",
      {},
      {
        exitCode: 1,
        stderr:
          "execution error: Mail got an error: AppleEvent timed out. (-1712)",
        stdout: "",
      },
      { bundleId: "com.apple.mail", reason: "timed-out" },
    ],
  ])(
    "names the app under its meta key: %s",
    async (_name, server, tool, args, answer, refusal) => {
      const { backend } = recording(answer);
      const client = await connect(server, backend);
      const result = await client.callTool({ arguments: args, name: tool });
      expect(result.isError).toBe(true);
      expect(macosRefusalIn(result._meta)).toEqual(refusal);
    },
  );

  it("leaves any other failure unmarked", async () => {
    const { backend } = recording({
      exitCode: 1,
      stderr: "There is no calendar named Work.",
      stdout: "",
    });
    const client = await connect("apple-calendar", backend);
    const result = await client.callTool({
      arguments: { calendar: "Work" },
      name: "list_events",
    });
    expect(result.isError).toBe(true);
    expect(macosRefusalIn(result._meta)).toBeUndefined();
  });

  it("says a build without the helper has no way in", async () => {
    const client = await connect("apple-contacts", {
      callHistoryDatabase: "/nonexistent/CallHistory.storedata",
      callList,
      safari,
      safariFolder: "/nonexistent/Safari",
      mailAttachments,
      mailSource: () => import("./mail-source"),
      messagesDatabase: NO_HISTORY,
      messagesHistory,
      voiceMemos,
      voiceMemosRecordings: "/nonexistent/Recordings",
      script: () => Promise.resolve(ok("")),
    });
    const result = await client.callTool({
      arguments: {},
      name: "search_contacts",
    });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("no way into Contacts");
  });
});

describe("reading a message Mail gave as its source", () => {
  const readFrom = async (source: string) => {
    const { backend } = recording(
      ok(
        [
          "7",
          "iCloud",
          "INBOX",
          "2026-10-01T09:00:00",
          "sam@example.com",
          "Files",
          "true",
          "false",
          "",
          "me@example.com",
          "",
          ["2", "empty.dat", "0", "false"].join("\u001c"),
          "source",
          source,
        ].join(US),
      ),
    );
    const client = await connect("apple-mail", backend);
    const result = await client.callTool({
      arguments: { id: "7" },
      name: "read_message",
    });
    return result.structuredContent;
  };

  // Asked for the text of one with an empty attachment, Mail freezes.
  it("answers its words, and the empty attachment beside them", async () => {
    const answer = await readFrom(
      `Subject: Files\nContent-Type: text/plain\nContent-Transfer-Encoding: quoted-printable\n\nCaf=C3=A9 at noon?\n`,
    );
    expect(answer).toMatchObject({
      message: {
        attachments: [{ id: "2", name: "empty.dat", size: 0 }],
        text: "Café at noon?",
      },
    });
    expect(answer).not.toHaveProperty("missed");
  });

  it("says so when Mail has only the headers", async () => {
    expect(
      await readFrom(`Subject: Files\nContent-Type: text/plain\n\n\n`),
    ).toMatchObject({
      message: { text: "" },
      missed: expect.stringContaining("hasn't downloaded"),
    });
  });
});

describe.skipIf(process.platform === "win32")(
  "copying a message's attachments out of Mail",
  () => {
    /**
     * A Mail that answers for each attachment as `mail` says, by id, and writes
     * the ones it saves where it was told to, over anything there, as Mail does.
     */
    async function exportFrom(
      mail: Record<string, string[]>,
      {
        attachments = Object.keys(mail),
        to,
      }: { attachments?: string[]; to: string },
    ) {
      const staged: string[] = [];
      const { backend } = recording(ok(""));
      backend.script = async (script, [, count = "", ...values]) => {
        expect(script).toBe(MAIL_SCRIPTS.saveAttachments);
        const ids = values.slice(0, Number(count));
        const paths = values.slice(Number(count) + 1);
        const lines = [];
        for (const [i, id] of ids.entries()) {
          const [state = "missing", ...rest] = mail[id] ?? [];
          const file = paths[i] ?? "";
          staged.push(file);
          if (state === "saved") {
            await fs.writeFile(file, `the bytes of ${id}`);
          }
          lines.push([state, ...rest].join(US));
        }
        return ok(lines.join("\u001e"));
      };
      const client = await connect("apple-mail", backend);
      const result = await client.callTool({
        arguments: { attachments, id: "7", to },
        name: "export_attachments",
      });
      return { result, staged };
    }

    const text = (result: Awaited<ReturnType<Client["callTool"]>>) =>
      (result.content as { text: string }[])[0]?.text;

    it("copies each under its own name, over nothing already there", async () => {
      await using folder = await fs.mkdtempDisposable(
        path.join(os.tmpdir(), "mail-out-"),
      );
      await fs.writeFile(
        path.join(folder.path, "scan.pdf"),
        "the person's own",
      );
      const { result, staged } = await exportFrom(
        { "2": ["saved", "scan.pdf"], "3": ["saved", "scan.pdf"] },
        { to: folder.path },
      );
      const second = path.join(folder.path, "scan 2.pdf");
      const third = path.join(folder.path, "scan 3.pdf");
      expect(result.structuredContent).toEqual({
        copied: [
          { id: "2", path: second },
          { id: "3", path: third },
        ],
      });
      expect(
        await fs.readFile(path.join(folder.path, "scan.pdf"), "utf8"),
      ).toBe("the person's own");
      expect(await fs.readFile(second, "utf8")).toBe("the bytes of 2");
      expect(await fs.readFile(third, "utf8")).toBe("the bytes of 3");
      // Mail replaces what is at a path, so it saves nowhere near the folder,
      // and nothing it saved is left behind.
      for (const file of staged) {
        expect(path.dirname(file)).not.toBe(folder.path);
        await expect(fs.stat(file)).rejects.toThrow("ENOENT");
      }
    });

    it("says which it couldn't copy and why, beside the ones it did", async () => {
      await using folder = await fs.mkdtempDisposable(
        path.join(os.tmpdir(), "mail-out-"),
      );
      const { result } = await exportFrom(
        {
          "2": ["saved", "plan.pdf"],
          "3": ["not downloaded", "survey.zip"],
          "4": ["empty", "empty.dat"],
          "5": [
            "failed",
            "odd.bin",
            "Could not get attachment data.\nError Domain=X",
          ],
        },
        { attachments: ["2", "3", "4", "5", "9"], to: folder.path },
      );
      expect(result.isError).toBeFalsy();
      expect(text(result)?.replace(folder.path + path.sep, "<to>/"))
        .toMatchInlineSnapshot(`
          "<to>/plan.pdf

          "survey.zip" (3) isn't downloaded, and Mail couldn't get it from the mail server. Try again, or ask the person to check that Mail is online and open the message there.
          Mail says "empty.dat" (4) is empty, and saved nothing for it.
          Mail couldn't save "odd.bin" (5): Could not get attachment data.
          The message has no attachment with the id "9". read_message lists them."
        `);
    });

    it("refuses when it copied none, and into what is not a folder", async () => {
      await using folder = await fs.mkdtempDisposable(
        path.join(os.tmpdir(), "mail-out-"),
      );
      const none = await exportFrom(
        { "3": ["slow", "survey.zip"] },
        { to: folder.path },
      );
      expect(none.result.isError).toBe(true);
      expect(text(none.result)).toMatchInlineSnapshot(
        `"Mail hadn't finished saving "survey.zip" (3) in the time given for its size. It may still be downloading it: try again later."`,
      );

      const missing = path.join(folder.path, "missing");
      const nowhere = await exportFrom(
        { "2": ["saved", "plan.pdf"] },
        { to: missing },
      );
      expect(nowhere.result.isError).toBe(true);
      expect(nowhere.staged).toEqual([]);
      expect(text(nowhere.result)).toContain(`${missing} is not a folder.`);
    });
  },
);

describe("the Mac's settings", () => {
  // Finder has a permission of its own, apart from System Events'.
  it("name Finder in a change it refuses", async () => {
    const client = await connect("system-settings", {
      ...recording(ok("")).backend,
      computer: {
        appPid: 1,
        program: () => Promise.resolve(ok("0")),
        stayAwake: {
          start: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          until: () => Promise.resolve(undefined),
        },
      },
      script: () =>
        Promise.resolve({
          exitCode: 1,
          stderr:
            "execution error: Not authorized to send Apple events to Finder. (-1743)",
          stdout: "",
        }),
    });
    const result = await client.callTool({
      arguments: { show_file_extensions: true },
      name: "set_settings",
    });
    expect(macosRefusalIn(result._meta)).toMatchObject({
      bundleId: "com.apple.finder",
      name: "Finder",
      reason: "denied",
    });
  });
});
