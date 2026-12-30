# A memory edited on two computers at once keeps one edit

**Status:** open, seen in all five tries on two Macs sharing an iCloud Drive workspace, recorded 2026-12-29.

A memory's text is one Markdown file in `Memory/` that every computer writes (`rewriteFileSync` in [`memory/store.ts`](../../packages/workspace/src/lib/memory/store.ts)). When two computers change the same memory before either has the other's change, iCloud Drive makes one of the two files the file on both and keeps the other as a hidden conflict version of it (`NSFileVersion`, [syncing a data folder](syncing-a-data-folder-through-file-sync.md)). It makes no second file, so nothing in the app or in Finder's list of the folder shows there were two. The losing edit is still in iCloud Drive, readable with `NSFileVersion.unresolvedConflictVersionsOfItem(at:)`, and the person who made it sees their memory go back to other words.

A new memory on each computer at the same moment is safe, since each is a file of its own. The `memory` synced store keeps when a memory was saved and in which chat, one file per computer, so it loses nothing, but it has none of the text. With a 3.1.18 build on one of the two, an edit was lost the same way.

## What would fix it

- **Read the conflict versions.** On macOS, ask for the unresolved versions of each file in `Memory/` through the native bridge, write each beside the file as a memory of its own, then mark the version resolved. Both texts are then listed and the person, or a clean-up, joins them. It does nothing for a service that has no such versions, and those (OneDrive, Dropbox) already make a visible second file.
- **Keep the text in the synced store too**, as each computer's own line. The app could then tell that a file no longer has what this computer last saved and that no later save replaced it, on any service. It writes every memory twice and has to tell such a loss from an edit made by hand in the file.
