# Plan: chats delete by a mark

Status: open. Steps 1 and 2 are built: Delete Chat writes the mark and Undo takes it back. Nothing removes a deleted chat yet.

Delete means gone. The chat leaves every list as the menu item is pressed, a toast offers Undo for half a minute at most, and then its conversation is deleted from this computer, from the workspace folder and from every other computer. The files the agent made for it go to the system Trash, since they are ordinary files and often the only copy. Keeping a chat out of the way is what Archive is for.

Up to 3.1, Delete Chat moves the chat's record folder and its work folder to the system Trash (`trashChat`), and the copier follows them there: `trashed/`, `trashed-from-folder/` and `removed/` in the local copy (`local-records/local-layout.ts`), put-back asides merged back on return, and Finder's Put Back as the way back. Every crash and every second device opens a window between a rename and a merge, and more than thirty commits since mid-November each closed one. In the Trash a chat is a folder named by its id, so the way back it offers is one nobody takes.

Paths below are under `packages/workspace/src/` unless they say otherwise.

## Today and after

| | Today (3.1) | After |
| --- | --- | --- |
| Pressing Delete on an idle chat | Its folder moves to the Trash, then the row goes. | The row goes, a mark is written, the toast offers Undo. |
| On a chat that is working | Asks first, then the row waits while the chat stops. | Asks first. The row goes at once; where stopping takes a moment the toast says so until it is done, then offers Undo. |
| Undo | Moves two folders back out of the Trash and merges what came meanwhile. | Writes one line. Offered while it can work and not a moment longer. The tabs the delete closed come back in their places. |
| The conversation, a minute later | In the Trash of the computer it was deleted on, until that is emptied. | Gone from this computer and from the workspace folder. |
| The work folder | In the Trash. | In the Trash. |
| Another computer | Finds the folder gone, moves its copy to `removed/` for 30 days, and leaves the work folder and permissions for good. | Removes its own copy, the work folder and permissions as soon as it hears. |
| The app quits or crashes on the way | Depends on which rename it was between. | The next launch finishes it. |
| The deleting computer never comes back | Whatever it had sent stands. | Another computer finishes it after a day. |
| Something typed on another computer, unread when it was deleted | Moved to the Trash, or merged back, by which copy is seen first. | Brings the chat back whole, everywhere. |
| A chat that cannot be read, a branch stopped partway | Comes back from the workspace folder at the next start. | Gone from both. |
| A project with its chats | Each chat trashed; an undo for the lot. | The same path as one chat, one Undo. |

## The life of a delete

1. **Listed.** Delete is pressed. The window drops the row and closes its tabs on the chat, and the chat refuses new messages.
2. **Marked.** The `delete` is written before anything is stopped, so a quit or crash from here on still ends in a deleted chat. Then the chat and its tasks are stopped, its background processes killed, its agent's tabs and browser sessions closed, its answers kept in the action log (`with-chat-stopped.ts`), and it leaves the index. Where a message of the person's own was still on its way into the log, a second `delete` is written that had read it.
3. **Undo is on offer** until a time the delete answers with (`undoUntil`), 30 seconds after it finished. A toast goes away after 8 seconds, and hovering, holding it or leaving the window pauses that, so the time is what ends it: the toast is taken down then whatever holds it. Undo writes `putBack`, and everything is as it was, since nothing has been touched.
4. **Removed.** Five seconds past that time, so a press just before it is never late: the `purged` entry, then the workspace folder's copy, the local one, the work folder, permissions and location, and the rows in `workspace.db` ([Removing](#removing)).

A delete whose mark cannot be written changes nothing: the row comes back and the toast says so. The chat goes on running, since nothing was stopped before the mark.

After step 2 nothing asks and nothing is shown. A removal that cannot be finished is tried again after seconds, then minutes, then at each launch, for as long as it takes.

### Who removes, and when

- **The computer it was deleted on**, once Undo has gone. At launch, at once: a chat some `delete` in this computer's own logs covers (`isDeletedBy`) and that is still here was on its way.
- **Any other computer that has read the mark**, a day after it first did, by its own clock (`chat_deletions.seen_at`; losing the row only waits longer). It is there for a computer that never comes back, and for the iPhone, which writes marks and removes nothing.
- **Every computer, as soon as a `purged` entry arrives** that had read everything in its copy.

### What brings a chat back

Only a message of the person's or an Undo that no `delete` had read. A reply, a task's result, an app's note or a turn that was still running on another computer never does. A message found once the entry is written brings the chat back whole: the computer that has it sends every device's files, its own and the ones it holds. A computer that had already removed the chat takes it in as it takes in any chat, without its work folder, which is in its Trash.

## The mark

- **Two record types, `delete` and `putBack`** (what Undo writes), in this device's log of the chat's own session. Not a setting: the newer of two settings lines wins by `at`, and [no clock should decide this](#why-not-the-newest-mark-by-time).
- **The rule.** A chat is deleted when it has a `delete`, and every message of the person's and every `putBack` in its own session had been read by some `delete`. A purge's entry counts as a delete here, since the delete it carried out may be gone with the files. Anything no delete had read brings the chat back.
- **What a `delete` had read** is on it: `read`, the last `seq` its writer had itself folded of each other log of the session (`ChatFold.seqsRead`), and the lines before it in its own. A delete catches up (`ChatRecords.catchUp`) and then appends. Its log's header says nothing here ([why](#why-a-delete-says-what-it-had-read)). No time is compared.
- **A message of the person's** is one `isTypedByUser` accepts, not retracted, placed by the first record of its id. A task finishing, an app's note, or a later snapshot of a message the delete had read does not count.
- **An undo and a delete made without seeing each other** come to the undo. So do a delete and a message. Deleting again is one click; the other way loses something nobody chose to lose.
- **Archived as well, for older builds**, which skip both record types. The `delete` names the `archived` line it stands on by its `at`, and says whether it wrote it; where the chat is not archived, that `archived: true` is written straight after. The record goes first so one synced line deletes the chat: a crash or a full disk leaves it deleted or as it was, never moved to Archived with nothing said. Where a crash falls between the two, the next launch writes the `archived` line (`finishDelete`), and until then only an older build on another computer still lists the chat. Undo writes `putBack`, then `archived: false` only where the delete had set it.
- **An older build's Unarchive is a put back:** the standing `archived` line is false and newer than every line the deletes name. This compares `at`, safely, since `ChatRecords.setting` stamps a change after the value it replaces.
- **An older build's reply is a message no delete had read**, so it brings the chat back everywhere. Newer builds then read the delete's own `archived` line as not archived. The older one keeps the chat under Archived until somebody unarchives it.

### Why a delete says what it had read

A log's header already names what its writer had read, in `continues`, and that is not enough to delete by. `continues` is there to place records after the ones their writer had seen, so `ChatFold.continuesFor` adds what the headers a computer has read say to what it has read itself, and a header can name records that have not arrived. Where a computer's second log of a session overtakes the end of its first, another computer that deletes the chat then writes a header saying it had read the first to its end. Judged by that, a message there that nobody at that computer saw would be hidden and then removed, and no reader could tell.

In 25,000 seeded rounds of two computers, the header hid such a message in 4 of 7,210 deleted chats, and `read` in none of 7,206. `deletion.test.ts` has the case. `read` is required and in the first release that reads a `delete`, since a build without it would judge by the header.

### Why not the newest mark by time

Computers' clocks can be an hour or more apart. With `deleted: { at }`, the newest line winning, and a message newer than `at` taking it off:

- A message from a computer whose clock is ahead, read before deleting, is newer than the mark, so the delete undoes itself.
- A message or an undo the deleting computer had not received can be older than the mark, so it is hidden and then removed. This one needs no clock skew, only delay.

Stamping past the value replaced fixes only changes whose writer had seen each other. Clocks still order two settings written apart, and say when a chat was deleted on screen.

## One place that answers

The index, `lib/record-folders.ts`. A deleted chat leaves `chatIds`, `resolveChat`, `chatDir` and `sessionOfChat`, so every reader leaves it out without asking and a new list cannot forget. `discover` must not find it again on disk.

- `isChatDeleted(id)` and `deletedChats()` are for the few that need one: Undo, arrivals, the removal, the sandbox's rules, and the ids a problem report redacts.
- The fold works the answer out, and a table beside the chat's digest keeps it (`chat_deletions` in `lib/workspace-index.ts`). `loadChatIndex` reads it before anything lists; with no row, or one read from other files, the chat is judged from its files before it is listed.
- An arrival can change the answer either way. A chat found newly deleted is stopped the same way as one deleted here.
- `chatIdTaken` counts deleted and purged ids.

One test deletes a chat and asks every reader: the lists, the agent's own commands, what acts by itself (schedules, wakes, asks, apps' events), and what goes by id. These read folders and leave a deleted chat out themselves:

- `lib/workspace-fs-layout.ts`: `$INSTRUMENT_CHATS` opens every chat's records to the agent, so `layoutRules` closes both folders of each deleted chat still on disk. That is seconds here and a day at most elsewhere, so it closes the hundred deleted last and no more: past some hundreds, macOS and Linux refuse to start any program at all.
- `lib/invalid-chat-folders.ts`: a deleted chat is not a folder it cannot read.
- `lib/drafts/send.ts` (`settleSentDrafts`): a draft whose message is in a deleted chat was sent.
- The iPhone app reads the records itself, so it is an older build until it learns the two types. `lib/records/fixtures/phone/` has a deleted chat.

A tab open on a chat deleted on another computer closes with “The chat was deleted”, as it does today for one whose folder went.

## Removing

One function, `removeChatFolders` (`lib/remove-chat-folders.ts`), takes a chat's folders away: for a delete, for one another computer purged, for a chat that cannot be read, for a branch stopped partway, and for a new chat with nothing sent in it. Nothing else removes a folder under `chatsDir()`, which a test that reads the source checks.

In order, each safe to run again:

1. **Judge again** from the files, in the chat's own queue. Something new and unread ends it here, with the chat listed.
2. **The entry.** `purged` is a synced store (`SYNCED_DOMAINS`), a key per chat per device, holding what the deletes had read (`read`, and the `archived` line they stand on). The key is a hash of the chat's id, since an id carries the chat's opening words. Entries are only added and are kept for good; one is a short line.
3. **A note, `removing/<id>/`** in the local copy. While it is there the copier neither takes in, places, sends nor follows the chat, and the index leaves it out. It is what the next launch finishes by, and goes last.
4. **The workspace folder's copy**, by the copier, which sends the entry first. It compares each log and settings file there with what this computer took in: one with more in it is answered as changed, the note goes, the copier takes it in, and it starts again from 1. A file still downloading, or a folder that is missing or not answering, waits. The copier's own leavings go with it: `arriving/`, `removed/`, `trashed-from-folder/`, `asides/chats/` and its rows.
5. **The local copy**, renamed into the note's folder in one step and deleted there, so no half of it is ever read as a chat. A file something holds open, as on Windows, fails the rename and is tried again.
6. **The work folder**, to the system Trash (checked by `ownWorkFolder`), or deleted where it has no files.
7. **What names the chat on this computer**: its permissions and location, its rows in `workspace.db`, a reply waiting in its box.
8. **The note.**

**On another computer** the entry starts the same steps from 3. The copier holds a chat with an entry (`held-chats.ts`), taking its files in and doing nothing else with it, until the index has judged it. Where the entries alone had read every message of the person's and every put back, it is removed. Where that takes a delete still in the copy as well, the chat stays deleted there until that delete is carried out. Otherwise the chat stays and is sent whole.

**A chat that cannot be read** has no log to put a mark in, and an entry could not say what it had read, so it has steps 3 to 8 alone. Its records go to the system Trash, since nobody can say what is in them. Another computer finds the folder gone and follows that, as today. A folder whose name no chat can have is the copier's to skip, so only the local one goes.

**A new chat with nothing sent in it, one whose only message was taken back, and a branch stopped partway** go at once: the mark where there is a log to put it in, then the steps, with no Undo.

A list of purged ids alone, or one that forgets after a year, would lose a reply made on a computer that was offline past the removal.

## What stays

- **History's action log** is its own feature and keeps its lines: what the person did in the app, with the chat's title at the time. [`action-log.md`](../architecture/action-log.md) says what is in it.
- **The `purged` entry**, a hash and numbers.
- **The work folder** in the system Trash, until that is emptied.
- **Copies outside the app**: a sync service's own trash and version history, Time Machine, and a page or file the chat made elsewhere.

`chat-leaves-nothing.test.ts` puts a string of its own in a chat's title, messages, task, attachment and work file, removes the chat, and searches the workspace folder, the machine folder and the local copy for it.

## Limits

An older build cannot be taught, so while one is in use:

- **It replies in a deleted chat while offline and comes back after the removal.** It follows the folder's absence and moves its copy, reply included, to its own `removed/`, which it empties after 30 days. Updating it within that time brings the chat back (Migration). Otherwise the reply is lost.
- **It deletes its own way**, by taking the folder out, which says nothing about what it had read. A newer build follows that as today, moving its copy to `removed/`.

These hold for every build:

- A computer that brings a chat back after a removal can send only what it had, so lines it never received are gone.
- A message typed on a computer that never syncs again was never anywhere else.
- A sync engine's conflict copy of a log shares its original's name and `seq`s, so a message only the copy has counts as read by a delete made before the copy arrived.
- The same goes for a copy the copier sets aside. A computer that goes back to 3.0.4 or before, which keeps no local copy, writes past the end of its log in the workspace folder. Until the copier can read that file again, which a cloud service keeping it by name only delays, the newer build gives its next lines the same numbers, and a delete that had read those counts the older build's message as read. Once the copier has read it, `openLog` starts the device's next log.

## A folder an older build took away

Not built. Replaces `removed/` and the copier's following of absences. A chat this computer had in step whose folder is gone, with no `purged` entry, is a delete made by an older build, with nothing said of what it had read.

- Where the local copy has a message or an undo never sent, the copier sends the chat whole instead.
- Otherwise the chat leaves the lists at once and is kept for 30 days, in case the older build's own Undo or Finder's Put Back brings the folder back, and then goes by `removeChatFolders`. No `purged` entry is written: with one, that Put Back would be cleared away again.
- A workspace folder that is missing or not signed in is not a chat gone, as the copier already tells apart.

## Removed with it

Not built. `putBackGroup`, `trashed/`, `trashed-from-folder/`, `removed/`, put-back asides and their merges, `finishInterruptedMoves`, and `chatTrashing`, `chatTrashed` and `chatPutBack` in the copier and its protocol. The sync simulation's `known-trash-races.ts` goes too, so a round may then end with nothing wrong.

## Migration

Not built. Once, in the copier before its first look, in this computer's machine folder only, so other computers on older builds are not affected. Each step is one rename or removal and safe to run again.

| Found | Becomes |
| --- | --- |
| A chat in the system Trash | Left there. Put back in Finder, it is a new chat folder and is sent whole. |
| A note in `trashed/`, local copy gone | The removal from the workspace folder is finished as today (`removeTrashed` in the copier), what only that folder had going to `trashed-from-folder/`. Then the note goes. |
| A note in `trashed/`, local copy still there | The app ended before the move. The note goes and the chat is listed again. |
| `trashed-from-folder/` | Merged into the local copy where the chat is there. Otherwise its chat is in the system Trash: kept until its 30 days are up, and merged if the chat's folder comes back meanwhile. |
| `removed/` | Moved back into the local copy. One with a message never sent is sent whole; any other gets the row above with the days it has left. |
| A put-back aside | Merged by `finishPutBackAsides`, as at launch today. |

A computer that goes back to an older build finds nothing it needs in these folders and shows a marked chat under Archived. The code goes once no supported build writes them.

## What the check showed

A model of two computers, with every send and take of one file its own step (so any file can be late or overtake another), clocks apart, a drive that lets a deletion beat an edit, a crash at any point of a purge, and a removal some time after the delete. The first design's runs have no crash inside a purge, and the first row no purge. Every run tried every order.

| Design | Actions | States | Violations |
| --- | --- | --- | --- |
| Newest time wins, equal clocks | 2 | 143 | 18: an unseen message hidden |
| Newest time wins, one clock ahead | 3 | 16,411 | 6,186: messages hidden or gone, put backs and deletes undone |
| What was read, `purged` as bare ids | 3 | 33,170 | 8,260: messages gone, put backs undone |
| **What was read, entries say what the purger read** | 3 | 35,075 | 0 |
| The same | 4 | 365,410 | 0 |
| The same, two months, deletion beats edit | 3 | 176,248 | 0 |
| The same, plus a computer on an older build | 2 | 251,225 | 9,840, all the first limit below |

An action is a message, a delete, a put back or an unarchive. With an entry not counted as a delete, three actions held and four did not (872 deletes undone), so the simulation needs runs at least that long.

Not in it: tasks, attachments and blobs, torn lines, conflict copies, a folder replica per computer, two older builds, the day's wait before clearing, and the real code.

## Archive

Unchanged, and the answer for a chat to keep out of the way.

## Steps

The seeded simulation of two whole computers (real records, real copier, real removal; clocks, crashes and builds chosen by the seed) is the main check.

1. **Done.** **Read the marks.** The record types, the rule in the fold, the kept answer, the index, arrivals, and `purged` with the copier's hold and judging.
2. **Done.** **Write the marks.** Delete, Undo, a project's delete, and stopping a chat another computer deleted.
3. **Remove the chat.** *Proof:* the simulation with a computer offline past it, a day passing and a crash between any two steps; copier tests that end it mid-removal; a chat that cannot be read, and a branch stopped partway, each gone from both folders after the copier starts again; the search for what is left.
4. **Delete, Undo and the working chat in the window.** *Proof:* one session in the app.
5. **A folder an older build took away, and the migration.** *Proof:* the simulation with one computer on the previous release's copier; a machine folder holding every row of the table, migrated twice.
6. **Remove the trash moves.** *Proof:* the simulation with no trash allowance between two newer builds.

Before a release, one session with two computers on a real cloud drive: delete, undo, reply on the other while offline, and a removal on Windows with a file of the chat held open.
