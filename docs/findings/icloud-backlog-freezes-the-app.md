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

## The person's own files

A person's file in iCloud Drive can be evicted too, and moving the records out of the workspace does nothing for it. A Markdown note with 24 evicted pictures asked the file channel for all of them, each `createReadStream` held one of the 16 threads, and no other file opened until iCloud delivered (checked in the app with named pipes behind the reads; the finding above is the same state reached through the records).

Every read of a person's file for a window or a page waits its turn first (`downloadToRead` in `cloud-download.ts`), so four are asked for at once and the rest wait holding no thread: the file channel's GET, the `files` routes that read a whole file, Copy, a picture's size, and a `file:` request from a page in the browser (`localFileResponse`). A file past the size downloaded unasked (50 MB) is asked of the service and takes no turn, so a few films don't keep every other file waiting for gigabytes. A request waits rather than being turned away, so a viewer that asks once is answered when the file lands and needs no retry of its own. A read that has stood still for five minutes gives its turn to the next file, though it goes on holding its thread, so at most two do: with the four turns that leaves two of main's eight threads for the files already here. Once such reads hold every turn, a file still in the cloud is refused at once (a 503 from the file channel) until one of them ends. A picture in a note asks with a HEAD after half a second and says it is downloading until then. A page or note that closes takes its waiting requests out of the line: `protocol.handle` never says its reader has gone, but `webRequest.onErrorOccurred` reports each abandoned request on the same session, for `file:` and the app's own scheme alike.

Asking whether a file is there can wait as well, on a network disk whose server is gone. The downloads list and the extensions' downloads calls answer with what was last known and look in the background (`download-files.ts`), and `studio/no-sync-file-check` refuses a new synchronous look in the browser and the file channel. The ones from before the rule are counted in the package's `.oxlintrc.json` and can still freeze the windows on such a disk, the likeliest being `local-file-policy.ts`, which follows a file's links on the main thread when a page an agent has driven goes to another file, or a local page downloads one. Electron takes the answer to a navigation only in the event itself.

What this leaves: six downloads iCloud never makes hold every place there is, so no other evicted file shows until one ends, while files on the disk still open. A film whose service refuses the ask takes a turn as any file does. A file evicted between the check and the read holds a thread as before.

## What this changes

Earlier rounds ([async-workspace-file-access.md](../plans/async-workspace-file-access.md), the sandboxd cap) each made one kind of read safe, and the next kind found the gap. An app whose live records sit in a folder a sync service owns depends on that service for every read. The apps that keep a folder of the person's files (Obsidian, Logseq's file graphs) keep their own state outside it, and the ones that sync (Bear, Things, Day One) keep a local database and sync it. Hence [the local records plan](../plans/local-workspace-records.md).

Moving the workspace out of iCloud Drive is no way out while iCloud is behind. A rename out of it, even on the same disk, downloads every evicted file first (a folder holding one evicted 2 MB file took 0.89 s to rename with iCloud healthy, and came out whole), and a workspace move renames `.instrument/` synchronously at launch, before any window, so with iCloud stuck the launch would hang with nothing on screen.

The same Mac's iCloud problem came from developer folders in Documents. iCloud skips a folder with the `com.apple.fileprovider.ignore#P` extended attribute (macOS 12.3 and later), which is how people keep `node_modules` out of it.
