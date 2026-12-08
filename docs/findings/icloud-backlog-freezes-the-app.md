# A workspace in a backed-up iCloud Drive makes the whole app stop loading

**Status:** open. Stop-gaps are in [the local records plan](../plans/local-workspace-records.md#stop-gaps); its main change, keeping the records on this computer, is the fix. Seen on macOS 26.7 with 2.0.13 and 3.0.4, a workspace at `~/Documents/Instrument` with Desktop & Documents sync on.

## What happened

The computer had about 11 GB free, and a code repository with its `node_modules` in Documents had left iCloud Drive about 50,000 files behind on uploads, with `bird` busy throughout. On 3.0.4 the window came up, then parts of it never loaded: the chat list or an older chat spun forever, images in a chat never drew, Help and Settings never opened, the tab groups had no previews, and sending feedback failed. Codex, open on the same computer at the same time, worked normally: its state is in the home folder, not in iCloud Drive.

On 2.0.13, Cmd-Q froze the app on exit, so the 3.0.3 install, which waits for the old app to quit before swapping it, never completed: 2.0.13 came back up about a minute later. The log has no quit lines at all for one such Cmd-Q, so the main thread was blocked before its quit handler logged anything.

Freeing space to 20 GB brought the app back briefly; it stopped loading again within minutes.

## Why the log looked healthy

3.0.4's launch upgrade took 217 ms and its main thread reported no stall. Neither clears the workspace:

- Nearly every read of a workspace file is asynchronous, so a read that never returns holds a thread in Node's pool, not the main thread. The stall watchdog sees nothing.
- A main thread that is blocked and then force quit never gets to log its stall.

## The mechanism

Every read the window waits on (a chat's logs, its blobs, the chat list's first update, drafts, the synced stores) goes to `.instrument/` in the workspace, through macOS's File Provider when that folder is in iCloud Drive. A read there can wait on the provider: a file it evicted (Optimize Mac Storage evicts more as free space drops), an approval from `sandboxd` ([sandboxd-deadlocks-at-64-approvals.md](sandboxd-deadlocks-at-64-approvals.md)), or a provider too busy to answer. None of those reads had a time limit, and several waited on all of a set: the chat list's first update on every chat, a message's images on every blob it names. A few stuck reads then fill the 8 workspace reads `workspace-files.ts` allows at once and Node's 16 threads, and every file operation in the main process waits behind them.

The files were marked Keep Downloaded and it still happened, so eviction is not the whole cause; which of the three waits dominated is not known.

## What is not known

- Whether files under `.instrument/` were dataless at the time (`find <workspace>/.instrument -flags +dataless | wc -l`).
- Whether `sandboxd` was wedged (`log show --predicate 'process=="kernel" AND eventMessage CONTAINS "approval"'`), which would also explain other apps failing.
- What the 2.0.13 quit was blocked on. A `sample` of the frozen process answers that.
- Why the 3.0.3 install did not take: `instrument-3-install.log` in the app's data folder says.

## What this changes

Earlier rounds ([async-workspace-file-access.md](../plans/async-workspace-file-access.md), the sandboxd cap) each made one kind of read safe, and the next kind found the gap. An app whose live records sit in a folder a sync service owns depends on that service for every read. The apps that keep a folder of the person's files (Obsidian, Logseq's file graphs) keep their own state outside it, and the ones that sync (Bear, Things, Day One) keep a local database and sync it. Hence [the local records plan](../plans/local-workspace-records.md).

The same Mac's iCloud problem came from developer folders in Documents. iCloud skips a folder with the `com.apple.fileprovider.ignore#P` extended attribute (macOS 12.3 and later), which is how people keep `node_modules` out of it.
