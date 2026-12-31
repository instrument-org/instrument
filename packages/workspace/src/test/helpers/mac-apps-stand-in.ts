/**
 * The Mac apps' MCP server with a stand-in for the helper and the scripts:
 * the real tools, answering from a small store of their own instead of the
 * person's Calendar or Notes, so a test or an eval meets no macOS prompt and
 * leaves nothing behind. Started as `<this file> <state file> <server>`;
 * every call it gets is appended to the state file's `log` as a JSON line, a
 * server the state file's `refuse` names answers as macOS refusing it, and
 * what a call adds or changes (an event, a note, an album) is kept in its
 * `store`, so a later call that reads it back finds it, as it would in the
 * real app.
 * A Mac app the directory has scripts for is one the state file's `scripted`
 * brings, and each of its scripts answers the values it was given.
 * Contacts starts with a few people (`SEED_CONTACTS`) and Photos with a
 * small library; the rest start empty.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { stayAwakeFile } from "../../lib/computer-settings/stay-awake";
import { AppScriptsSchema, scriptedApp } from "../../lib/mac-apps/app-scripts";
import { macAppNamed } from "../../lib/mac-apps/bundled-apps";
import { type MacAppBackend, type RunResult } from "../../lib/mac-apps/backend";
import * as callList from "../../lib/mac-apps/call-list";
import * as mailAttachments from "../../lib/mac-apps/mail-attachments";
import * as messagesHistory from "../../lib/mac-apps/messages-history";
import * as safari from "../../lib/mac-apps/safari-library";
import * as voiceMemos from "../../lib/mac-apps/voice-memos-library";
import { MUSIC_SCRIPTS } from "../../lib/mac-apps/music-app";
import { runOneTool } from "../../lib/mac-apps/one-tool";
import { MAIL_SCRIPTS, NOTES_SCRIPTS } from "../../lib/mac-apps/scripts";
import { createMacAppServer } from "../../lib/mac-apps/server";

const StateSchema = z.object({
  log: z.string(),
  refuse: z.array(z.string()).default([]),
  scripted: z
    .array(
      z.object({
        bundleId: z.string(),
        description: z.string(),
        name: z.string(),
        scripts: AppScriptsSchema,
        slug: z.string(),
      }),
    )
    .default([]),
  store: z.string(),
});

const NoteSchema = z.object({
  folder: z.string(),
  id: z.string(),
  name: z.string(),
  text: z.string(),
});

const AlbumSchema = z.object({
  id: z.string(),
  name: z.string(),
  photos: z.array(z.string()),
});

/**
 * The people in Contacts before any call changes them, by the helper's
 * flags: two from one company, so an ask can gather them in a group.
 */
const SEED_CONTACTS: Record<string, unknown>[] = [
  {
    emails: [{ label: "work", value: "priya@acme.example" }],
    "family-name": "Shah",
    "given-name": "Priya",
    id: "A1:ABPerson",
    "job-title": "Designer",
    link: "addressbook://A1%3AABPerson",
    organization: "Acme",
  },
  {
    "family-name": "Price",
    "given-name": "Jordan",
    id: "A2:ABPerson",
    link: "addressbook://A2%3AABPerson",
    organization: "Acme",
    phones: [{ label: "work", value: "(415) 555-0142" }],
  },
  {
    emails: [{ label: "home", value: "sam.ortiz@example.com" }],
    "family-name": "Ortiz",
    "given-name": "Sam",
    id: "A3:ABPerson",
    link: "addressbook://A3%3AABPerson",
  },
];

/** The note a store starts with, for a call that changes one already there. */
const SCRATCH_NOTE = {
  folder: "Notes",
  id: "x-coredata://stand-in/ICNote/p0",
  name: "Scratch",
  text: "Scratch\nparking spot B4",
};

const StoreSchema = z.object({
  albums: z.array(AlbumSchema).default([]),
  contacts: z
    .array(z.record(z.string(), z.unknown()))
    .default(() => structuredClone(SEED_CONTACTS)),
  deleted: z.array(z.string()).default([]),
  events: z.array(z.record(z.string(), z.unknown())).default([]),
  favorites: z.array(z.string()).default([]),
  imported: z.array(z.object({ file: z.string(), id: z.string() })).default([]),
  groups: z
    .array(z.object({ members: z.array(z.string()), name: z.string() }))
    .default([]),
  notes: z.array(NoteSchema).default(() => [SCRATCH_NOTE]),
  lists: z
    .array(z.object({ id: z.string(), name: z.string() }))
    .default(() => [{ id: "LIST-REMINDERS", name: "Reminders" }]),
  reminders: z.array(z.record(z.string(), z.unknown())).default([]),
  settings: z.record(z.string(), z.boolean()).default({}),
  /** The sound devices System Settings set, by their direction. */
  sound: z.record(z.string(), z.string()).default({}),
  /** Each screen's picture, the main one's first. */
  wallpapers: z.array(z.string()).default(["/a/old.jpg", "/a/old.jpg"]),
});

type Store = z.output<typeof StoreSchema>;

const [stateFile = "", name = "", toolName, json = "{}"] =
  process.argv.slice(2);
const state = StateSchema.parse(JSON.parse(readFileSync(stateFile, "utf8")));
const scripted = state.scripted
  .map(scriptedApp)
  .find((each) => each.server === name);
const app = macAppNamed(name) ?? scripted;
if (app === undefined) {
  process.stderr.write(`No Mac app server is called "${name}".\n`);
  process.exit(64);
}
const refused = state.refuse.includes(app.server);

function logged(call: object) {
  appendFileSync(
    state.log,
    `${JSON.stringify({ server: app?.server, ...call })}\n`,
  );
}

function readStore(): Store {
  return StoreSchema.parse(
    existsSync(state.store)
      ? JSON.parse(readFileSync(state.store, "utf8"))
      : {},
  );
}

/** Runs `change` on the store and keeps what it left. */
function changeStore<T>(change: (store: Store) => T): T {
  const store = readStore();
  const answer = change(store);
  writeFileSync(state.store, JSON.stringify(store));
  return answer;
}

const ok = (stdout: string): RunResult => ({ exitCode: 0, stderr: "", stdout });

/** The value after `--<option>` in a helper command's words. */
function flag(args: string[], option: string): string | undefined {
  const at = args.indexOf(`--${option}`);
  return at === -1 ? undefined : args[at + 1];
}

const ASSETS = path.join(import.meta.dirname, "../../../fixtures/assets");
const DAY = 24 * 60 * 60 * 1000;

/** A day's local midnight, `days` before today. */
function daysAgo(days: number, hour = 0, minute = 0): Date {
  const day = new Date(Date.now() - days * DAY);
  day.setHours(hour, minute, 0, 0);
  return day;
}

/** Days since the latest `weekday` (0 is Sunday) before today. */
function sinceLast(weekday: number): number {
  return ((new Date().getDay() - weekday + 6) % 7) + 1;
}

/**
 * The Photos library: a few photos from the last weeks, each with the words
 * Photos' search finds it by, the caption and keywords the person gave it,
 * and the file a copy of it is made from; then the files imported into it.
 * The dog in the park is a burst: the best one, a near copy and a blurry one.
 */
function photosLibrary() {
  const { deleted, favorites, imported } = readStore();
  const photo = (
    id: string,
    taken: Date,
    file: string,
    words: string,
    source: string,
    caption: string | null = null,
    keywords: string[] = [],
  ) => ({
    caption,
    date: taken.toISOString(),
    duration: null,
    favorite: favorites.includes(`${id}/L0/001`),
    file,
    height: 1100,
    id: `${id}/L0/001`,
    keywords,
    kind: "photo" as const,
    link: null,
    location: null,
    source: path.join(ASSETS, source),
    width: 1600,
    words,
  });
  return [
    photo(
      "D41C",
      daysAgo(1, 18, 40),
      "IMG_4417.HEIC",
      "dog park grass",
      "dog.jpg",
    ),
    photo(
      "D41D",
      daysAgo(1, 18, 40),
      "IMG_4418.HEIC",
      "dog park grass",
      "dog-near.jpg",
    ),
    photo(
      "D41E",
      daysAgo(1, 18, 40),
      "IMG_4419.HEIC",
      "dog park grass",
      "dog-blurred.jpg",
    ),
    photo(
      "9B2E",
      daysAgo(sinceLast(2), 15, 12),
      "IMG_4402.HEIC",
      "whiteboard text office plan",
      "whiteboard.jpg",
    ),
    photo(
      "71F0",
      daysAgo(sinceLast(2) + 1, 12, 5),
      "IMG_4398.HEIC",
      "lunch food table",
      "image.png",
    ),
    photo(
      "C3A8",
      daysAgo(16, 19, 30),
      "IMG_4310.HEIC",
      "sunset beach sky",
      "image.png",
      "Last night in Lisbon",
      ["Lisbon", "Portugal trip"],
    ),
    ...imported.map((each) =>
      photo(
        each.id.replace("/L0/001", ""),
        daysAgo(0),
        path.basename(each.file),
        "",
        "image.png",
      ),
    ),
  ].filter((each) => !deleted.includes(each.id));
}

/** What sorting says of the library's photos, by the start of their ids. */
const JUDGED: Record<string, object> = {
  "71F0": { score: 0.41 },
  "9B2E": { score: 0.12, utility: true },
  // A photo that means something and scores low, as a dark one does.
  C3A8: { dark: true, score: -0.12 },
  D41C: { best: true, group: 1, score: 0.63 },
  D41D: { best: false, group: 1, score: 0.55 },
  D41E: { blurry: true, score: -0.31 },
};

/** The albums: two smart ones, then the person's own from the store. */
function photosAlbums() {
  const { albums, favorites } = readStore();
  return [
    {
      count: photosLibrary().length,
      id: "RECENTS/L0/040",
      link: null,
      name: "Recents",
      shared: false,
      smart: true,
    },
    {
      count: favorites.length,
      id: "FAVORITES/L0/040",
      link: null,
      name: "Favorites",
      shared: false,
      smart: true,
    },
    ...albums.map((album) => ({
      count: album.photos.length,
      id: album.id,
      link: null,
      name: album.name,
      shared: false,
      smart: false,
    })),
  ];
}

/** The person's own album `named` names by its id or name, as the helper finds it. */
function ownAlbum(store: Store, named: string | undefined) {
  return store.albums.find(
    (album) =>
      album.id === named || album.name.toLowerCase() === named?.toLowerCase(),
  );
}

/** What the helper prints for Photos' commands that change the library. */
function photosChange(args: string[]): RunResult {
  const failed = (stderr: string): RunResult => ({
    exitCode: 1,
    stderr,
    stdout: "",
  });
  const ids = flag(args, "ids")?.split(",") ?? [];
  const named = flag(args, "album");
  switch (args[0]) {
    case "make-album": {
      const title = flag(args, "name") ?? "";
      return changeStore((store) => {
        if (ownAlbum(store, title)) {
          return failed(`There is an album named ${title} already.`);
        }
        const album = {
          id: `ALBUM${store.albums.length + 1}/L0/040`,
          name: title,
          photos: [],
        };
        store.albums.push(album);
        return ok(JSON.stringify({ id: album.id, link: null, name: title }));
      });
    }
    case "add-to-album":
    case "remove-from-album": {
      return changeStore((store) => {
        const album = ownAlbum(store, named);
        if (album === undefined) {
          return failed(`There is no album named ${named ?? ""}.`);
        }
        album.photos =
          args[0] === "add-to-album"
            ? [...new Set([...album.photos, ...ids])]
            : album.photos.filter((id) => !ids.includes(id));
        return ok(
          JSON.stringify({
            album: album.name,
            count: ids.length,
            id: album.id,
          }),
        );
      });
    }
    case "import": {
      const files = (flag(args, "files") ?? "").split("\n");
      return changeStore((store) => {
        const album = named === undefined ? undefined : ownAlbum(store, named);
        if (named !== undefined && album === undefined) {
          return failed(`There is no album named ${named}.`);
        }
        const made = files.map((file, index) => ({
          file,
          id: `IMPORT${store.imported.length + index + 1}/L0/001`,
        }));
        store.imported.push(...made);
        album?.photos.push(...made.map((each) => each.id));
        return ok(
          JSON.stringify(made.map((each) => ({ ...each, link: null }))),
        );
      });
    }
    case "delete-photos": {
      const library = new Set(photosLibrary().map((each) => each.id));
      return changeStore((store) => {
        const deleted = ids.filter((id) => library.has(id));
        store.deleted.push(...deleted);
        return ok(
          JSON.stringify({
            declined: false,
            deleted,
            kept: [],
            missing: ids.filter((id) => !library.has(id)),
          }),
        );
      });
    }
    case undefined:
    default: {
      const favorite = flag(args, "favorite") !== "false";
      return changeStore((store) => {
        store.favorites = favorite
          ? [...new Set([...store.favorites, ...ids])]
          : store.favorites.filter((id) => !ids.includes(id));
        return ok(JSON.stringify({ favorite, ids }));
      });
    }
  }
}

/** A date as `find_photos` takes one: today, yesterday, a day, or a day and time. */
function parseDate(text: string, endOfDay = false): number {
  const day =
    text === "today"
      ? daysAgo(0)
      : text === "yesterday"
        ? daysAgo(1)
        : new Date(text.includes("T") ? text : `${text}T00:00`);
  return text.includes("T") || !endOfDay ? day.getTime() : day.getTime() + DAY;
}

/** What the helper prints for Photos' `photos`, `sort-photos` and `export`. */
function photosAnswer(args: string[]): string {
  const ids = flag(args, "ids")?.split(",");
  const from = flag(args, "from");
  const to = flag(args, "to");
  const words = flag(args, "words")?.toLowerCase().split(/\s+/);
  const named = flag(args, "album");
  const album = photosAlbums().find(
    (each) =>
      each.id === named || each.name.toLowerCase() === named?.toLowerCase(),
  );
  const inAlbum =
    named === undefined || album?.smart
      ? undefined
      : (ownAlbum(readStore(), named)?.photos ?? []);
  const picked = photosLibrary().filter(
    (each) =>
      (ids === undefined || ids.includes(each.id)) &&
      (inAlbum === undefined || inAlbum.includes(each.id)) &&
      (words === undefined ||
        words.every((word) =>
          [each.caption ?? "", each.file, ...each.keywords]
            .join(" ")
            .toLowerCase()
            .includes(word),
        )) &&
      ((!args.includes("--favorites") && album?.name !== "Favorites") ||
        each.favorite) &&
      (args[0] === "export" ||
        ((from === undefined ||
          new Date(each.date).getTime() >= parseDate(from)) &&
          (to === undefined ||
            new Date(each.date).getTime() < parseDate(to, true)))),
  );
  if (args[0] === "export") {
    return JSON.stringify(
      picked.map((each) => {
        const copy = path.join(
          to ?? "",
          `${path.parse(each.file).name}${path.extname(each.source)}`,
        );
        copyFileSync(each.source, copy);
        return { id: each.id, path: copy };
      }),
    );
  }
  if (args[0] === "sort-photos") {
    return JSON.stringify(
      picked.map((each) => ({
        bytes: 2_400_000,
        date: each.date,
        favorite: each.favorite,
        file: each.file,
        id: each.id,
        score: null,
        ...JUDGED[each.id.split("/")[0] ?? ""],
      })),
    );
  }
  const limit = Number(flag(args, "limit") ?? 50);
  return JSON.stringify(
    picked
      .slice(0, limit)
      .map(({ source: _source, words: _words, ...shown }) => shown),
  );
}

/** What the helper would print for `args`, from the stand-in's own store. */
function helperAnswer(args: string[]): string {
  switch (args[0]) {
    case "albums": {
      return JSON.stringify(photosAlbums());
    }
    case "photos":
    case "sort-photos":
    case "export": {
      return photosAnswer(args);
    }
    case "calendars": {
      return JSON.stringify([
        { account: "iCloud", id: "CAL-HOME", name: "Home", writable: true },
        { account: "iCloud", id: "CAL-FAMILY", name: "Family", writable: true },
        { account: "iCloud", id: "CAL-WORK", name: "Work", writable: true },
      ]);
    }
    case "lists": {
      const store = readStore();
      return JSON.stringify(
        store.lists.map((list) => listAnswer(list, store.reminders)),
      );
    }
    case "add-list": {
      return JSON.stringify(
        changeStore((store) => {
          const list = {
            id: `LIST-${store.lists.length + 1}`,
            name: flag(args, "name") ?? "",
          };
          store.lists.push(list);
          return listAnswer(list, []);
        }),
      );
    }
    case "rename-list": {
      return JSON.stringify(
        changeStore((store) => {
          const list = listNamed(store, flag(args, "list"));
          const renamed = flag(args, "name") ?? "";
          for (const reminder of store.reminders) {
            if (reminder.list === list.name) {
              reminder.list = renamed;
            }
          }
          list.name = renamed;
          return listAnswer(list, store.reminders);
        }),
      );
    }
    case "delete-list": {
      return JSON.stringify(
        changeStore((store) => {
          const list = listNamed(store, flag(args, "list"));
          const open = store.reminders.filter(
            (each) => each.list === list.name && each.completed !== true,
          ).length;
          if (open > 0) {
            throw new StandInFailure(
              `${list.name} still has ${open} reminder${open === 1 ? "" : "s"} not done; move, complete or delete them first.`,
            );
          }
          store.lists.splice(store.lists.indexOf(list), 1);
          store.reminders = store.reminders.filter(
            (each) => each.list !== list.name,
          );
          return { deleted: list.name, id: list.id };
        }),
      );
    }
    case "events": {
      return JSON.stringify(readStore().events);
    }
    case "reminders": {
      const tag = flag(args, "tag")?.replace(/^#/, "").toLowerCase();
      return JSON.stringify(
        readStore().reminders.filter(
          (each) =>
            (!args.includes("--urgent") || each.urgent === true) &&
            (!args.includes("--flagged") || each.flagged === true) &&
            (tag === undefined ||
              (Array.isArray(each.tags) &&
                each.tags.some((one) => String(one).toLowerCase() === tag))),
        ),
      );
    }
    case "contacts": {
      const search = flag(args, "search")?.toLowerCase().split(/\s+/) ?? [];
      return JSON.stringify(
        readStore()
          .contacts.filter((contact) =>
            search.every((word) =>
              JSON.stringify(contact).toLowerCase().includes(word),
            ),
          )
          .map(contactAnswer),
      );
    }
    case "groups": {
      const store = readStore();
      return JSON.stringify(store.groups.map((group) => groupAnswer(group)));
    }
    case "add-event": {
      const event = changeStore((store) => {
        const id = `E${store.events.length + 1}`;
        const made = {
          allDay: false,
          attendees: [],
          calendar: flag(args, "calendar") ?? "Home",
          end: flag(args, "end") ?? null,
          id,
          link: `ical://ekevent/20261029T210000Z/${id}?method=show&options=more`,
          location: flag(args, "location") ?? null,
          notes: flag(args, "notes") ?? null,
          ...(flag(args, "repeat") && { repeat: flag(args, "repeat") }),
          repeats: Boolean(flag(args, "repeat")),
          start: flag(args, "start") ?? null,
          title: flag(args, "title") ?? "",
          url: null,
        };
        store.events.push(made);
        return made;
      });
      return JSON.stringify(event);
    }
    case "add-reminder": {
      const reminder = changeStore((store) => {
        const id = `R${store.reminders.length + 1}`;
        const made = {
          completed: false,
          due: flag(args, "due") ?? null,
          id,
          link: `x-apple-reminderkit://REMCDReminder/${id}`,
          list: flag(args, "list") ?? "Reminders",
          notes: flag(args, "notes") ?? null,
          priority: null,
          title: flag(args, "title") ?? "",
        };
        setReminderDetails(made, args);
        store.reminders.push(made);
        return made;
      });
      return JSON.stringify(reminder);
    }
    case "update-event":
    case "complete-reminder":
    case "update-reminder": {
      const kind = args[0] === "update-event" ? "events" : "reminders";
      return JSON.stringify(
        changeStore((store) => {
          const item = itemWithId(store[kind], flag(args, "id"));
          if (args[0] === "complete-reminder") {
            item.completed = !args.includes("--undo");
          }
          const rule = flag(args, "repeat");
          if (args[0] === "update-event" && rule !== undefined) {
            delete item.repeat;
            Object.assign(item, rule && { repeat: rule }, {
              repeats: rule !== "",
            });
          }
          if (args[0] === "update-reminder") {
            setReminderDetails(item, args);
          }
          for (const field of CHANGED_FIELDS) {
            const value = flag(args, field === "allDay" ? "all-day" : field);
            if (value !== undefined) {
              item[field] =
                field === "allDay"
                  ? value === "true"
                  : value === "" || (field === "priority" && value === "none")
                    ? null
                    : value;
            }
          }
          return item;
        }),
      );
    }
    case "delete-event":
    case "delete-reminder":
    case "delete-contact": {
      const kind = (
        {
          "delete-contact": "contacts",
          "delete-event": "events",
          "delete-reminder": "reminders",
        } as const
      )[args[0]];
      return JSON.stringify(
        changeStore((store) => {
          const item = itemWithId(store[kind], flag(args, "id"));
          store[kind].splice(store[kind].indexOf(item), 1);
          return {
            deleted:
              typeof item.title === "string"
                ? item.title
                : contactAnswer(item).name,
            id: item.id,
          };
        }),
      );
    }
    case "add-contact":
    case "update-contact": {
      return JSON.stringify(
        changeStore((store) => {
          let contact: StoreItem;
          if (args[0] === "add-contact") {
            let count = store.contacts.length + 1;
            while (
              store.contacts.some((each) => each.id === `C${count}:ABPerson`)
            ) {
              count += 1;
            }
            const id = `C${count}:ABPerson`;
            contact = { birthday: null, id, link: contactsLink(id) };
            store.contacts.push(contact);
          } else {
            contact = itemWithId(store.contacts, flag(args, "id"));
          }
          for (const field of CONTACT_FIELDS) {
            const value = flag(args, field);
            if (value !== undefined) {
              contact[field] = ["emails", "phones"].includes(field)
                ? JSON.parse(value)
                : value || null;
            }
          }
          return contactAnswer(contact);
        }),
      );
    }
    case "add-to-group":
    case "remove-from-group": {
      return JSON.stringify(
        changeStore((store) => {
          const groupName = flag(args, "group") ?? "";
          let group = store.groups.find((each) => each.name === groupName);
          if (group === undefined) {
            if (args[0] === "remove-from-group") {
              throw new StandInFailure(`There is no group named ${groupName}.`);
            }
            group = { members: [], name: groupName };
            store.groups.push(group);
          }
          for (const id of (flag(args, "ids") ?? "").split(",")) {
            itemWithId(store.contacts, id);
            group.members =
              args[0] === "add-to-group"
                ? [...new Set([...group.members, id])]
                : group.members.filter((member) => member !== id);
          }
          return groupAnswer(group);
        }),
      );
    }
    case "sound-devices":
    case "set-sound-device": {
      const direction = flag(args, "direction") ?? "";
      const uid = flag(args, "uid");
      if (uid !== undefined) {
        changeStore((store) => {
          store.sound[direction] = uid;
        });
      }
      return JSON.stringify({
        devices: ["Built-in", "Headset"].map((each) => ({
          name: each,
          uid: each,
        })),
        now: readStore().sound[direction] ?? "Built-in",
      });
    }
    case "displays": {
      const mode = { height: 900, hz: 60, pixelWidth: 2880, width: 1440 };
      return JSON.stringify({
        arrangement: "extend",
        connected: 2,
        mode,
        modes: [mode],
      });
    }
    case undefined:
    default: {
      return "[]";
    }
  }
}

/** A sentence the helper would write to stderr, exiting 1. */
class StandInFailure extends Error {}

/** The helper's run of `args`: its answer, or the sentence it fails with. */
function helperRun(args: string[]): RunResult {
  try {
    return ok(`${helperAnswer(args)}\n`);
  } catch (error) {
    if (error instanceof StandInFailure) {
      return { exitCode: 1, stderr: `${error.message}\n`, stdout: "" };
    }
    throw error;
  }
}

type StoreItem = Record<string, unknown>;

function itemWithId(items: StoreItem[], id: string | undefined): StoreItem {
  const found = items.find((item) => item.id === id);
  if (found === undefined) {
    throw new StandInFailure(
      `Nothing has the id ${id ?? ""}; list them again.`,
    );
  }
  return found;
}

function listNamed(store: Store, wanted: string | undefined) {
  const found = store.lists.find(
    (list) => list.name === wanted || list.id === wanted,
  );
  if (found === undefined) {
    throw new StandInFailure(`There is no list named ${wanted ?? ""}.`);
  }
  return found;
}

/** A stored list as the helper's `lists` writes one. */
function listAnswer(
  list: Store["lists"][number],
  reminders: StoreItem[],
): StoreItem {
  const sections = [
    ...new Set(
      reminders
        .filter((each) => each.list === list.name)
        .flatMap((each) => each.section ?? []),
    ),
  ];
  return {
    account: "iCloud",
    ...list,
    writable: true,
    ...(sections.length > 0 && { sections }),
  };
}

/**
 * A reminder's details as the helper saves them, leaving out what one has
 * none of, and turning down what it would: an alarm with no time to ring at.
 */
function setReminderDetails(item: StoreItem, args: string[]) {
  const due = flag(args, "due") ?? item.due;
  const timed = typeof due === "string" && due.includes(":");
  if (flag(args, "urgent") === "true" && !timed) {
    throw new StandInFailure(
      "An urgent reminder rings at the time it is due, and this one has no time; give --due a time.",
    );
  }
  const images =
    (args.includes("--remove-images") ? 0 : Number(item.images ?? 0)) +
    (flag(args, "images")?.split("\n").length ?? 0);
  const place = flag(args, "location");
  const url = flag(args, "url");
  const tags = flag(args, "tags");
  const set: StoreItem = {
    ...(images > 0 || item.images !== undefined ? { images } : {}),
    ...(place !== undefined && {
      location: place && { radius: 100, ...JSON.parse(place) },
    }),
    ...(tags !== undefined && {
      tags: tags && tags.split("\n").map((tag) => tag.replace(/^#/, "")),
    }),
    ...(url !== undefined && { urls: url && [url] }),
    ...(timed ? {} : { urgent: false }),
  };
  for (const field of ["flagged", "urgent"]) {
    const value = flag(args, field);
    if (value !== undefined) {
      set[field] = value === "true";
    }
  }
  for (const field of ["early", "parent", "repeat", "section"]) {
    const value = flag(args, field);
    if (value !== undefined) {
      set[field] = value;
    }
  }
  const priority = flag(args, "priority");
  if (priority !== undefined) {
    item.priority = priority === "none" ? null : priority;
  }
  for (const [field, value] of Object.entries(set)) {
    if (value) {
      item[field] = value;
    } else {
      delete item[field];
    }
  }
}

/** The fields update-event and update-reminder set, by the helper's flag. */
const CHANGED_FIELDS = [
  "allDay",
  "calendar",
  "due",
  "end",
  "list",
  "location",
  "notes",
  "priority",
  "start",
  "title",
];

/** The fields add-contact and update-contact set, by the helper's flag. */
const CONTACT_FIELDS = [
  "birthday",
  "emails",
  "family-name",
  "given-name",
  "job-title",
  "nickname",
  "organization",
  "phones",
];

function contactsLink(id: string): string {
  return `addressbook://${encodeURIComponent(id)}`;
}

/** A stored contact as the helper's `contacts` writes one. */
function contactAnswer(contact: StoreItem) {
  const text = (key: string) =>
    typeof contact[key] === "string" ? contact[key] : null;
  const fullName = [text("given-name"), text("family-name")]
    .filter(Boolean)
    .join(" ");
  return {
    addresses: [],
    birthday: text("birthday"),
    emails: contact.emails ?? [],
    id: contact.id,
    jobTitle: text("job-title"),
    link: contact.link,
    name: fullName || (text("organization") ?? ""),
    nickname: text("nickname"),
    organization: text("organization"),
    phones: contact.phones ?? [],
  };
}

function groupAnswer(group: { members: string[]; name: string }) {
  const id = `G-${group.name}:ABGroup`;
  return {
    count: group.members.length,
    id,
    link: contactsLink(id),
    name: group.name,
  };
}

const US = "\u001f";
const RS = "\u001e";
const MODIFIED = "2026-10-27T09:00:00";

/** A note as the scripts' `noteLine` writes it. */
function noteLine(note: z.output<typeof NoteSchema>): string {
  return [note.id, note.name, note.folder, "iCloud", MODIFIED, "false"].join(
    US,
  );
}

/** A note's HTML body as plain lines, the first its name. */
function plainText(html: string): string {
  return html
    .replaceAll(/<br>/g, "")
    .replaceAll(/<\/div>/g, "\n")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .trimEnd();
}

/** The one message in Mail's inbox, as the scripts' `messageLine` writes it. */
const MAIL_MESSAGE = [
  "4242",
  "iCloud",
  "INBOX",
  "2026-10-27T09:00:00",
  "Sam Lee <sam@example.com>",
  "Design review Thursday?",
  "false",
  "false",
  "CAF1x=review@mail.example.com",
].join(US);

/** That message's attachments: a file Mail has yet to download, and a picture in its text. */
const MAIL_ATTACHMENTS = [
  {
    bytes:
      "1. Checkout page, Priya\n2. Search results, Omar\n3. Empty states, Lena\n",
    downloaded: false,
    id: "2",
    name: "Review agenda.txt",
  },
  { bytes: "png", downloaded: true, id: "1.2", name: "image001.png" },
];

/** Saves the message's attachments as Mail does, each at the path it is given. */
function savedAttachments([, count = "", ...values]: string[]): RunResult {
  const ids = values.slice(0, Number(count));
  const paths = values.slice(Number(count) + 1);
  return ok(
    ids
      .map((id, i) => {
        const attachment = MAIL_ATTACHMENTS.find((each) => each.id === id);
        if (!attachment) {
          return "missing";
        }
        writeFileSync(paths[i] ?? "", attachment.bytes);
        return ["saved", attachment.name].join(US);
      })
      .join("\u001e"),
  );
}

/** What one of Mail's scripts would print: one message in the inbox, which every call finds. */
function mailAnswer(script: string, values: string[]): RunResult {
  switch (script) {
    case MAIL_SCRIPTS.accounts: {
      return ok(["iCloud", "me@example.com", "true"].join(US));
    }
    case MAIL_SCRIPTS.list:
    case MAIL_SCRIPTS.search:
    case MAIL_SCRIPTS.flag:
    case MAIL_SCRIPTS.markRead: {
      return ok(MAIL_MESSAGE);
    }
    case MAIL_SCRIPTS.messageIds: {
      return ok(MAIL_MESSAGE.split(US).at(-1) ?? "");
    }
    case MAIL_SCRIPTS.read: {
      return ok(
        [
          MAIL_MESSAGE,
          "me@example.com",
          "",
          MAIL_ATTACHMENTS.map((each) =>
            [each.id, each.name, each.bytes.length, each.downloaded].join(
              "\u001c",
            ),
          ).join("\u001d"),
          "content",
          "Does Thursday at 2 work for the design review?",
        ].join(US),
      );
    }
    case MAIL_SCRIPTS.saveAttachments: {
      return savedAttachments(values);
    }
    case MAIL_SCRIPTS.reply: {
      return ok(["Re: Design review Thursday?", "sam@example.com"].join(US));
    }
    default: {
      return ok("");
    }
  }
}

/** The person's shortcuts, one of them for lights only a shortcut reaches. */
const SHORTCUTS = [
  { actions: 3, id: "5B1E0A52", name: "Living Room Lights Off" },
  { actions: 2, id: "9C44D7F0", name: "Living Room Lights On" },
  { actions: 6, id: "E20B6A13", name: "Weekly Backup" },
].map((each) => ({ ...each, takesInput: false }));

function shortcutsAnswer(script: string, values: string[]) {
  const [first = ""] = values;
  if (!script.includes("run shortcut id")) {
    const found = SHORTCUTS.filter(({ name: title }) =>
      title.toLowerCase().includes(first.toLowerCase()),
    );
    return ok(JSON.stringify({ shortcuts: found, total: found.length }));
  }
  const shortcut = SHORTCUTS.find(({ id }) => id === first);
  return shortcut === undefined
    ? {
        exitCode: 1,
        stderr: `execution error: There is no shortcut with the id "${first}". (1000)`,
        stdout: "",
      }
    : ok(JSON.stringify({ output: [], ran: shortcut.name }));
}

/** What one of Music's scripts would print: a song playing, or paused once asked to. */
function musicAnswer(script: string, values: string[]): RunResult {
  if (script === MUSIC_SCRIPTS.addToPlaylist) {
    const [playlist = "", ...songs] = values;
    return ok([playlist, String(songs.length), ""].join(US));
  }
  const playerState = values[0] === "pause" ? "paused" : "playing";
  return ok(
    [
      playerState,
      "1A2B3C4D5E6F7081",
      "River",
      "Joni Mitchell",
      "Blue",
      "200",
      "42",
    ].join(US),
  );
}

/** What a script of System Settings' would print, for the wallpaper and the preferences that are on or off, all off to begin with. */
function settingsAnswer(script: string, values: string[]): string {
  if (script.includes("desktopImageURLForScreen")) {
    return JSON.stringify(readStore().wallpapers);
  }
  if (script.includes("setDesktopImageURLForScreen")) {
    changeStore((store) => {
      store.wallpapers = store.wallpapers.map(() => values[0] ?? "");
    });
    return "";
  }
  const property = /(?:dark mode|autohide)/.exec(script)?.[0] ?? "";
  const [value] = values;
  if (value === undefined) {
    return String(readStore().settings[property] ?? false);
  }
  changeStore((store) => {
    store.settings[property] = value === "true";
  });
  return "";
}

/** What one of Notes' scripts would print for `values`, from the store. */
function notesAnswer(script: string, values: string[]): RunResult {
  const notFound: RunResult = {
    exitCode: 1,
    stderr: "execution error: An error of type 9013 has occurred. (9013)",
    stdout: "",
  };
  switch (script) {
    case NOTES_SCRIPTS.create: {
      const [, folder = "", html = ""] = values;
      const text = plainText(html);
      const note = changeStore((store) => {
        const made = {
          folder: folder || "Notes",
          id: `x-coredata://stand-in/ICNote/p${store.notes.length + 1}`,
          name: text.split("\n")[0] ?? "",
          text,
        };
        store.notes.push(made);
        return made;
      });
      return ok([note.id, note.name, note.folder, "iCloud"].join(US));
    }
    case NOTES_SCRIPTS.append: {
      const [id, html = ""] = values;
      const note = changeStore((store) => {
        const found = store.notes.find((each) => each.id === id);
        if (found) {
          found.text = `${found.text}\n${plainText(html)}`;
        }
        return found;
      });
      return note ? ok([note.id, note.name].join(US)) : notFound;
    }
    case NOTES_SCRIPTS.delete: {
      const note = changeStore((store) => {
        const at = store.notes.findIndex((each) => each.id === values[0]);
        return at === -1 ? undefined : store.notes.splice(at, 1)[0];
      });
      return note
        ? ok([note.name, note.folder, "iCloud", "Recently Deleted"].join(US))
        : notFound;
    }
    case NOTES_SCRIPTS.move: {
      const [id, , folder = ""] = values;
      const note = changeStore((store) => {
        const found = store.notes.find((each) => each.id === id);
        if (found) {
          found.folder = folder;
        }
        return found;
      });
      return note
        ? ok([note.id, note.name, note.folder, "iCloud"].join(US))
        : notFound;
    }
    case NOTES_SCRIPTS.read: {
      const note = readStore().notes.find((each) => each.id === values[0]);
      return note ? ok(`${noteLine(note)}${US}${note.text}`) : notFound;
    }
    case NOTES_SCRIPTS.list: {
      return ok(readStore().notes.map(noteLine).join(RS));
    }
    case NOTES_SCRIPTS.search: {
      const query = (values[0] ?? "").toLowerCase();
      return ok(
        readStore()
          .notes.filter((note) =>
            `${note.name}\n${note.text}`.toLowerCase().includes(query),
          )
          .map(noteLine)
          .join(RS),
      );
    }
    case NOTES_SCRIPTS.folders: {
      return ok(["iCloud", "Notes", String(readStore().notes.length)].join(US));
    }
    default: {
      return ok("");
    }
  }
}

/** Photos' helper commands that change the library, which `photosChange` answers. */
const PHOTOS_CHANGES = new Set([
  "make-album",
  "add-to-album",
  "remove-from-album",
  "import",
  "set-favorite",
  "delete-photos",
]);

const backend: MacAppBackend = {
  computer: {
    appPid: process.ppid,
    program: () =>
      Promise.resolve({ exitCode: 1, stderr: "no such program", stdout: "" }),
    // Only the time it was asked for, in the file the real one is found by.
    stayAwake: {
      start: async (until) => {
        await writeFile(stayAwakeFile(), until.toISOString());
      },
      stop: () => rm(stayAwakeFile(), { force: true }),
      until: async () =>
        existsSync(stayAwakeFile())
          ? new Date(await readFile(stayAwakeFile(), "utf8"))
          : undefined,
    },
  },
  callHistoryDatabase: path.join(
    path.dirname(stateFile),
    "CallHistoryDB/CallHistory.storedata",
  ),
  callList,
  mailAttachments,
  mailSource: () => import("../../lib/mac-apps/mail-source"),
  messagesDatabase: path.join(
    path.dirname(stateFile),
    "Library/Messages/chat.db",
  ),
  safari,
  safariFolder: path.join(path.dirname(stateFile), "Safari"),
  messagesHistory,
  voiceMemos,
  voiceMemosRecordings: path.join(path.dirname(stateFile), "Recordings"),
  helper: (args, signal) => {
    logged({ helper: args });
    if (args[0] === "try-displays") {
      // The person's question, which nobody answers here.
      return new Promise((resolve) => {
        signal?.addEventListener("abort", () => {
          resolve({ exitCode: 1, stderr: "Stopped.", stdout: "" });
        });
      });
    }
    return Promise.resolve(
      refused
        ? {
            exitCode: 2,
            stderr: `Instrument is not allowed to use your ${app.name.toLowerCase()}.`,
            stdout: "",
          }
        : PHOTOS_CHANGES.has(args[0] ?? "")
          ? photosChange(args)
          : helperRun(args),
    );
  },
  script: (script, values) => {
    logged({ script: true, values });
    if (refused) {
      return Promise.resolve({
        exitCode: 1,
        stderr: `execution error: Not authorized to send Apple events to ${app.name}. (-1743)`,
        stdout: "",
      });
    }
    if (app.changesSettings) {
      return Promise.resolve(ok(settingsAnswer(script, values)));
    }
    if (app === scripted) {
      return Promise.resolve(ok(JSON.stringify({ values })));
    }
    if (app.server === "apple-photos") {
      // Photos' one script is its search, answering ids one per line.
      const wanted = (values[0] ?? "").toLowerCase().split(/\s+/);
      return Promise.resolve(
        ok(
          photosLibrary()
            .filter((each) =>
              wanted.some(
                (word) => word.length > 2 && each.words.includes(word),
              ),
            )
            .map((each) => each.id)
            .join("\n"),
        ),
      );
    }
    return Promise.resolve(
      app.server === "apple-music"
        ? musicAnswer(script, values)
        : app.server === "apple-mail"
          ? mailAnswer(script, values)
          : app.server === "shortcuts"
            ? shortcutsAnswer(script, values)
            : notesAnswer(script, values),
    );
  },
};
if (toolName === undefined) {
  await createMacAppServer(app, backend).connect(new StdioServerTransport());
} else {
  process.exitCode = await runOneTool(app, backend, toolName, json);
}
