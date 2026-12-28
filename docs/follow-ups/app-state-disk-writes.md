# Which of the app's own state files it writes the most

**Status:** open · **Check after:** 2027-01-18, once a build that logs its writes has been in daily use for two weeks · **Last checked:** never

## What we're waiting to learn

Whether macOS still reports the app's main process for heavy writing, and of which file. On one Mac with about 200 tabs it was reported in four runs of the app in five days, 2.1 GB in between one and three quarters and six hours. The reports name no file. What is known of them:

- **The tabs' histories and the window's tabs.** One 1.1 MB file has every tab's history, and one 320 KB file a window's tabs and its closed list. Each was written whole every time a page changed its own address, which a page with numbered frames does at every arrow key. With two pictures of the tab, that came to about 1.6 MB a step. In the one report whose stacks tell small files from large, the writes are split about evenly between them, as those would be. How many steps there were is not known, so this is the likely cause of that report and not a proven one.
- **The list a phone reads** (`chat/chat-list-file.ts`), about 600 KB, written every ten seconds while any computer's chat was at work, in the builds before it waited a minute for a turn's steps. That fits a report that began overnight, hours before anyone used the computer, and accounts for up to about half of it.
- **An extension's database.** One report is mostly Chromium compacting a LevelDB database. A password manager's was the only one there with thousands of files behind it, so it is the likely one. The app does not write it and counts nothing for it.

The histories and a tab's address are written at most every 30 seconds (`WRITES_APART_MS`, `STANDING_WRITES_APART_MS`), and `lib/state-writes.ts` counts what is written.

## The signal

**`App state: wrote … in 10m: …`** in the main log, said only for ten minutes with 20 MB or more. It lists what was written, the most first: `tab histories`, `window state (window)` for a window's own tabs, `window state (groups)`, `tab pictures`. The list a phone reads is in the copier's line instead, `Records copier: wrote …`, as `whole chat-list.json` ([records-copier-disk-writes.md](records-copier-disk-writes.md)).

## Where to look

The app log of a Mac with a couple of hundred tabs, and `/Library/Logs/DiagnosticReports` there for new `Instrument_*.diag` files that report writes.

## What each answer means

- **`tab histories` leads, near 20 times:** the limit is what holds it down. Write only the tabs that changed, a file for each.
- **`window state (window)` leads, more than 20 times:** something other than a tab's address keeps changing it. Find the change, and consider keeping the closed list in a file of its own.
- **`tab pictures` leads:** a picture is taken at each step of a page. Wait for the page to rest, or take the tab's and the group's once.
- **No line, and no new reports:** the limits fixed it. Close this.
- **No line, and macOS still reports heavy writing:** it is a file nothing counts. Symbolicate the report's stacks with Electron's symbols first: `leveldb` or `disk_cache` in them is Chromium's own.
