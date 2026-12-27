# Making each file read safe did not make a synced folder safe to run from

**Lesson:** When something you do not control can block without limit, keep it off every path a person waits on, because a rule for each caller to follow fails at the first gap.

**Covers:** 2026-10-14 to 2026-12-09

## What we believed

A person can keep their Instrument folder in a cloud drive so their chats follow them between computers. We believed the app could read and write its live chat records directly there, given a format that syncs safely and careful reads.

This rested on research into how sync services behave. In the resulting format, each computer adds only to its own files. The research also named the hazard that later caught us: a cloud drive can remove a file's contents to save space, and a program reading that file then waits inside the operating system until it downloads. Its answer was a rule for readers: check for such files first.

## What happened

On October 30 we recorded a freeze of about six minutes on a computer new to a synced folder, where 280 of 414 chat files had not been downloaded. We moved most such reads off the app's main thread so a slow one would not freeze the window, but by default they still waited for the download.

On November 1 the app sent 64 file requests within about 10 milliseconds and jammed the macOS service that approves file access for every app. Two fixes had combined: the background reads, and an earlier increase to 64 file workers, each handling one request at a time, made for an unrelated problem. We cut the workers to 16.

In December a person reported that much of the app never loaded and that it would not quit. Their disk was low on space and their cloud drive about 50,000 uploads behind. Another app there kept its data elsewhere and worked normally.

The plan written on December 7 counted three rounds of making one kind of read safe, and rejected putting a limit on every read as a fourth. Time limits shipped only as a stopgap. Live records moved to a local copy, which a separate process carries to and from the synced folder.

macOS's hang reports, written up the next day, showed the cause. In all 3, file workers were stuck reading removed files: all 16 in two reports, 9 of 16 in the first. Such a read cannot be canceled and holds its worker even in the background.

## What we would do next time

When research finds that a dependency can stall us, ask whether anyone needs to wait on it before writing rules for using it. The same research noted that comparable apps keep their database on the computer. We appear to have applied that only to our own database, which is an inference.

## What this does not show

- The December failure comes from one computer, and we have no record that it was confirmed fixed. The new design was tested with simulated stalls; when it landed, Windows, Linux and other cloud drives were untested.
- That the stuck workers also stopped the app loading is an inference, since the reports captured it quitting.
- Some files stay in the synced folder on purpose, including drafts, memories and skills. The app skips a memory or skill file that is not downloaded or takes over 3 seconds to read.
- Heavy disk writing by the copying process on one computer is still unexplained.

## Sources

- Commits: `ad7868f11` (more reads at once), `0e2063521` (the first freeze), `f84796a1e` (reads wait for the download), `faaf4c6a4` (the cut to 16), `fd2061e9c` (the plan to move the records), `010dc8035` and `43f090edc` (time limits), `5c3ef8362` (what the hang reports showed), `6c93af9fa` and `48fc15290` (the local copy and the separate process), `d2bf05f3e` (memory and skill files).
- [The research on sync services](../findings/syncing-a-data-folder-through-file-sync.md) and [the chat records plan](../plans/chat-records.md)
- [The plan to move reads off the main thread](../plans/async-workspace-file-access.md)
- [The jammed approval service](../findings/sandboxd-deadlocks-at-64-approvals.md)
- [The app that stopped loading](../findings/icloud-backlog-freezes-the-app.md) and [the local records plan](../plans/local-workspace-records.md)
- [The open question about disk writing](../follow-ups/records-copier-disk-writes.md)
