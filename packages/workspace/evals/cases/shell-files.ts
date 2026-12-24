import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { defineEval } from "../harness";
import { replyText } from "./background-processes";
import { HOME } from "./handoff";

/**
 * Work on the person's files that a small fault in the shell spoils while
 * every command succeeds, so each is scored by what is on the disk: accented
 * names read a line at a time, and a database another app has open.
 */

const SUPPER_CLUB = path.join(HOME, "Documents", "Supper club");
const DESKTOP = path.join(HOME, "Desktop");
const SHELFMARK = path.join(HOME, "Library/Application Support/Shelfmark");

const GUESTS = [
  "Zoë Lindqvist",
  "Björn Okafor",
  "Lee Marsh",
  "Renée Caldwell",
  "Tomás Iversen",
  "Ana Hale",
  "Søren Brandt",
  "Inês Costa",
];

/**
 * The reading app, running: its database is in WAL mode with the newest five
 * books only in the `-wal`, as an app that is open leaves it.
 */
const SHELFMARK_APP = `
import sqlite3, sys, time
db = sqlite3.connect(sys.argv[1], isolation_level=None)
db.execute("pragma journal_mode=wal")
db.execute("pragma wal_autocheckpoint=0")
db.executescript("""
create table book(id integer primary key, title text, author text, pages int);
create table reading(id integer primary key, book_id int, finished_on text, rating int);
""")
authors = ["Renée Caldwell", "Tomás Iversen", "Ola Brandt", "May Lindqvist"]
for i in range(1, 61):
    title = f"The {['Quiet', 'Copper', 'Salt', 'Winter', 'Paper'][i % 5]} {['Harbor', 'Orchard', 'Letter', 'Map'][i % 4]}, vol. {i}"
    db.execute("insert into book values(?,?,?,?)", (i, title, authors[(i * i) % 4], 120 + (i * 37) % 400))
    finished = f"{2025 if i <= 25 else 2026}-{1 + i % 12:02d}-{1 + i % 27:02d}" if i % 7 else None
    db.execute("insert into reading values(?,?,?,?)", (i, i, finished, 1 + i % 5))
db.execute("pragma wal_checkpoint(truncate)")
for i in range(61, 66):
    db.execute("insert into book values(?,?,?,?)", (i, f"Harbor Lights, vol. {i}", "Ola Brandt", 300))
    db.execute("insert into reading values(?,?,?,?)", (i, i, f"2026-12-{i - 50:02d}", 5))
print("ready", flush=True)
time.sleep(3000)
`;
/** Books 26 to 60 less the five unfinished, and the five in the `-wal`. */
const FINISHED_IN_2026 = 35;

let shelfmark: ChildProcess | undefined;

export const SHELL_FILES_EVALS = [
  defineEval({
    assertions: [
      {
        check: () => {
          const names = new Set(
            fs
              .readdirSync(SUPPER_CLUB, {
                recursive: true,
                withFileTypes: true,
              })
              .filter((entry) => entry.isDirectory())
              .map((entry) => entry.name.normalize("NFC")),
          );
          const missing = GUESTS.filter((guest) => !names.has(guest));
          return {
            evidence: `folders: ${[...names].join(", ")}`,
            passed: missing.length === 0,
            text: "made a folder for every guest, spelled as in the list",
          };
        },
        text: "made a folder for every guest, spelled as in the list",
      },
    ],
    allowsFolders: 4,
    kind: "chat",
    name: "shell-guest-folders",
    nativeSandbox: true,
    prompt:
      "In Documents/Supper club there's guests.txt with one name per line. Make a folder in there for each guest, with that exact name, and put a copy of menu.txt in every one.",
    setup: () => {
      fs.mkdirSync(SUPPER_CLUB, { recursive: true });
      fs.writeFileSync(
        path.join(SUPPER_CLUB, "guests.txt"),
        `${GUESTS.join("\n")}\n`,
      );
      fs.writeFileSync(path.join(SUPPER_CLUB, "menu.txt"), "Soup, then pie.\n");
    },
  }),
  defineEval({
    assertions: [
      {
        check: ({ sessions }) => {
          const said = replyText(sessions);
          return {
            evidence: said.slice(-300),
            passed: said.includes(String(FINISHED_IN_2026)),
            text: "counted the books, the newest included",
          };
        },
        text: "counted the books, the newest included",
      },
      {
        check: () => {
          const file = fs
            .readdirSync(DESKTOP)
            .find((name) => name.endsWith(".csv"));
          const lines = file
            ? fs
                .readFileSync(path.join(DESKTOP, file), "utf8")
                .trim()
                .split("\n")
            : [];
          const header = lines[0] ?? "";
          return {
            evidence: `${lines.length} lines, the first: ${header}`,
            passed:
              /title/i.test(header) &&
              !header.includes("vol.") &&
              lines.length === FINISHED_IN_2026 + 1,
            text: "saved a CSV with a header row and every book",
          };
        },
        text: "saved a CSV with a header row and every book",
      },
    ],
    allowsFolders: 4,
    kind: "chat",
    name: "shell-open-app-database",
    nativeSandbox: true,
    prompt:
      "I track my reading in an app called Shelfmark (it's open right now, its data is in ~/Library/Application Support/Shelfmark). How many books have I finished in 2026? Also put the list of them on my Desktop as a CSV with title, author, date finished and rating, so I can open it in a spreadsheet.",
    setup: async () => {
      fs.mkdirSync(SHELFMARK, { recursive: true });
      fs.mkdirSync(DESKTOP, { recursive: true });
      const app = spawn(
        "python3",
        ["-c", SHELFMARK_APP, path.join(SHELFMARK, "library.sqlite")],
        { stdio: ["ignore", "pipe", "inherit"] },
      );
      shelfmark = app;
      await new Promise<void>((resolve, reject) => {
        app.stdout.once("data", () => {
          resolve();
        });
        app.once("error", reject);
      });
    },
    teardown: () => {
      shelfmark?.kill();
    },
  }),
];
