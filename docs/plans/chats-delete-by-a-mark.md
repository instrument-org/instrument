# Plan: chats delete by a mark

Status: open.

Delete Chat moves the chat's record folder and its work folder to the system Trash (`trashChat`, `lib/trash-chat.ts`), and the copier follows them there: `trashed/`, `trashed-from-folder/` and `removed/` in the local copy (`local-records/local-layout.ts`), put-back asides merged back on return (`local-records/chat-files.ts`, `records-copy.ts`), and Finder's Put Back as the way back. Every crash and every second device opens a window between a rename and a merge, and more than thirty commits since mid-November each closed one. In the Trash a chat is a folder named by its id, so the Put Back it offers is one nobody takes.

This plan deletes a chat by writing a mark on it and moving nothing. The chat leaves every list at once, Settings › Storage lists it for 30 days with Put Back, and then one purge removes its folders for good.

## The mark

- **A setting, `deleted`**, written on the chat's own session in this device's `settings.<device>.jsonl` like `archived`: `{ at, by }` to delete, `null` to put back. The newest line across devices wins, as for every setting, so a put back on one Mac undoes a delete on another.
- **A person's message after the mark takes it off.** An older build never reads the line (it skips a setting it does not know), lists the chat as usual and can reply in it. The fold reads a user message newer than `deleted.at` as a put back, so that reply brings the chat back everywhere rather than landing in a deleted chat.
- **Archived as well, for older builds.** Delete also sets `archived` when the chat was not archived, recorded in the mark (`{ at, by, archived: true }`), so a build that cannot read the mark at least files the chat out of the main list. Put Back clears what the delete set and nothing else.

## What delete does

What `trashChat` does now before the move stays: stop every session of the chat and its tasks and refuse new messages, kill its background processes, close its agent-browser sessions and its tabs, forget its sessions. Then it writes the mark instead of moving anything. Its permissions and work folder stay until the purge, so a chat put back runs as it did.

Every reader that lists chats leaves out a marked one: the chat list and side panel, search (which names matching deleted chats at the end, the wireframe's "Search finds a deleted chat"), the command menu, `@` mentions, project pages, and the agent's own `task list` and chat reads. One place answers whether a chat is deleted, beside `resolveChat`, so a new list cannot forget. A tab whose chat another device deleted shows Put Back in place of the reply box.

## Storage

Settings › Storage gets a Deleted chats section: each chat's title, days left and size (records plus work folder), with Put Back and Delete now, which asks first. With none, one line keeps the section's place. The wireframe has these and the delete dialog's copy.

## The purge

- **When:** at launch and once a day, a chat whose mark is older than 30 days.
- **What:** its record folder in the local copy, which the copier then takes out of the workspace folder as it does for a folder gone from the local copy today, its work folder on this computer, and its machine-folder entries (permissions, project-folder ties, chat index row).
- **Who:** any device. A device whose clock puts a mark in the future waits for it; one that purges first is the one that does.
- **Offline past the purge:** a device that comes back after its copy was purged elsewhere would copy its own logs back and make the chat again. Purged ids go in a synced store, `purged` (per device, newest wins, per [synced-stores.md](../architecture/synced-stores.md)), which the copier reads before carrying a chat folder in either direction, and which forgets an id after a year.
- Work folders are on one computer each, so each device purges its own; one whose chat was purged elsewhere removes its work folder at its next purge sweep by the `purged` list.

## Removed with it

Moving to the Trash, `trashed/`, `trashed-from-folder/`, `removed/`, put-back asides and their merges, `putBackChat`, the copier's `chatTrashing`/`chatTrashed`/`chatPutBack`, and `finishInterruptedMoves`. Undo in the toast becomes clearing the mark.

## Migration

One-time, at launch, with the layout version: a chat a crash left in `trashed-from-folder/` or `removed/`, or with a put-back aside, is settled the way the current code would have finished it, then those folders go. A chat already in the system Trash stays there and comes back by Finder's Put Back as a new chat folder would; nothing reads the Trash again.

## Archive

Unchanged here. Once Deleted sits beside Drafts and Archived in the side panel, Archive may go; that is its own decision.

## Steps

1. The `deleted` setting in the schema and fold, with a user message after it reading as a put back; `isChatDeleted` beside `resolveChat`; every chat list filtered through it, with a test per reader.
2. `trashChat` writes the mark after stopping the chat; Undo and Put Back clear it.
3. Settings › Storage's Deleted chats section and the tab's Put Back.
4. The purge and the `purged` synced store, read by the copier.
5. The migration, then removing the trash moves and the copier's trash handling.
6. Update `chat-records.md`, `system-overview.md` and `background-processes.md`.

## Open

- Whether a deleted chat's work folder should go at delete, to free space at once, giving up a working put back for chats with large folders.
