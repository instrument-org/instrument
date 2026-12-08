# A workspace in a backed-up iCloud Drive makes the whole app stop loading

**Status:** open, cause found in macOS's hang reports. Stop-gaps are in [the local records plan](../plans/local-workspace-records.md#stop-gaps); its main change, keeping the records on this computer, is the fix. Seen on macOS 26.7 with 2.0.13 and 3.0.4, a workspace at `~/Documents/Instrument` with Desktop & Documents sync on.

## What happened

The computer had about 11 GB free, and a code repository with its `node_modules` in Documents had left iCloud Drive about 50,000 files behind on uploads, with `bird` busy throughout. On 3.0.4 the window came up, then parts of it never loaded: the chat list or an older chat spun forever, images in a chat never drew, Help and Settings never opened, the tab groups had no previews, and sending feedback failed. Codex, open on the same computer at the same time, worked normally: its state is in the home folder, not in iCloud Drive.

On 2.0.13, Cmd-Q froze the app on exit, so the 3.0.3 install, which waits for the old app to quit before swapping it, never completed: 2.0.13 came back up about a minute later. The log has no quit lines at all for one such Cmd-Q; why its earlier lines reached the disk and those did not is not known.

Freeing space to 20 GB brought the app back briefly; it stopped loading again within minutes.

## What the hang reports show

macOS recorded three hangs, two on 2.0.13 (one the process the 3.0.3 installer was waiting on) and one on 3.0.4, with 8 to 18.5 GB free. All three are the same:

- Every one of Node's 16 file threads (9 of them in the first) sits in `pread` → `apfs_vnop_read` → `apfs_materialize_dataless_file_ext`: reading a file iCloud had evicted, waiting for a download a backed-up iCloud never made. The files were marked Keep Downloaded and were evicted anyway; a count after the computer recovered found none left.
- The main thread is quitting: `app.exit` → `node::FreeEnvironment` → `Environment::CleanupHandles` → `uv_run`, which waits for every file request under way to end before the process can exit. A read blocked in the kernel never ends and can't be canceled, so the quit never finished (131 s and 417 s before the reports were taken), and the installer, which waits for the old app to exit, never swapped it.
- The quit watchdog did not end it. It was a worker thread, and `FreeEnvironment` stops a process's worker threads before it waits on its requests. Plain Node does the same on `process.exit`, which `quit-watchdog.test.ts` reproduces with a named pipe in place of the evicted file.

Before the quit, the same 16 threads held were why nothing loaded: every file operation in the main process waited behind them while the main thread itself was idle, so its stall watchdog logged nothing.

## The mechanism

Every read the window waits on (a chat's logs, its blobs, the chat list's first update, drafts, the synced stores) goes to `.instrument/` in the workspace, through iCloud when that folder is in iCloud Drive. As free space fell, macOS evicted files there, and with iCloud thousands of uploads behind, a read of one waited in the kernel indefinitely. Several readers waited on all of a set (the list's first update on every chat, a message on every blob it names), so a few evicted files filled the 8 reads `workspace-files.ts` allows at once and Node's 16 threads.

## What this changes

Earlier rounds ([async-workspace-file-access.md](../plans/async-workspace-file-access.md), the sandboxd cap) each made one kind of read safe, and the next kind found the gap. An app whose live records sit in a folder a sync service owns depends on that service for every read. The apps that keep a folder of the person's files (Obsidian, Logseq's file graphs) keep their own state outside it, and the ones that sync (Bear, Things, Day One) keep a local database and sync it. Hence [the local records plan](../plans/local-workspace-records.md).

Moving the workspace out of iCloud Drive is no way out while iCloud is behind. A rename out of it, even on the same disk, downloads every evicted file first (a folder holding one evicted 2 MB file took 0.89 s to rename with iCloud healthy, and came out whole), and a workspace move renames `.instrument/` synchronously at launch, before any window, so with iCloud stuck the launch would hang with nothing on screen.

The same Mac's iCloud problem came from developer folders in Documents. iCloud skips a folder with the `com.apple.fileprovider.ignore#P` extended attribute (macOS 12.3 and later), which is how people keep `node_modules` out of it.
