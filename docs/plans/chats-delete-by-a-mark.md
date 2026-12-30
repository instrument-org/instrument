# Plan: chats delete by a mark

Status: open. Steps 1 to 5 are built, and the iPhone app writes and reads the same records: Delete Chat writes the mark, Undo takes it back, and once Undo has gone the chat and its work folder are removed for good on every computer. 3.1.19 was the first release with steps 1 to 4. Of step 6, nothing here moves a chat to the Trash; what settles the leftovers of a build that did (3.1.18, 3.2.0-alpha.4 and earlier) stays while one is in use ([follow-up](../follow-ups/old-trash-leftovers.md)). Tried on two Macs over iCloud Drive: delete, Undo, delete on both at once, and delete while the other works all held. Not tried: a reply on a computer that is offline, a computer on 3.1.18 or earlier beside this build, and a removal on Windows with a file of the chat held open.

Delete means gone. The chat, its tabs and its bookmarks go as the menu item is pressed, a toast offers Undo for as long as it is up, and then the chat is deleted from this computer, from the workspace folder and from every other computer. Nothing of it waits in the app, and there is no list of deleted chats. Keeping a chat out of the way is what Archive is for.

Up to 3.1, Delete Chat moves the chat's record folder and its work folder to the system Trash (`trashChat`), and the copier follows them there: `trashed/`, `trashed-from-folder/` and `removed/` in the local copy (`local-records/local-layout.ts`), put-back asides merged back on return, and Finder's Put Back as the way back. Every crash and every second device opens a window between a rename and a merge, and more than thirty commits since mid-November each closed one. In the Trash a chat is a folder named by its id, so the way back it offers is one nobody takes.

Paths below are under `packages/workspace/src/` unless they say otherwise.

## Today and after

| | Today (3.1) | After |
| --- | --- | --- |
| Pressing Delete on an idle chat | The row goes. Its tab and the toast wait for its folder to reach the Trash. From some places the tab stays, on a chat that no longer exists. | The row, its tabs and the toast change together, whichever button was pressed. |
| On a chat that is working | Asks first. The tab and the toast wait up to about 8 seconds for it to stop. | Asks first, then the same as an idle one. The mark is written first and the work is stopped behind it. |
| Undo | Moves two folders back out of the Trash and merges what came meanwhile. The tab, what its agent had open and its permissions stay gone. | Writes one line. Nothing else was touched yet, so its permissions, schedule, bookmarks and work folder are as they were, and its tabs come back in their places. The turn that was stopped stays stopped. |
| How long Undo works | While the toast is up. | The same, and main decides: it removes nothing until the toast has gone. |
| The conversation after that | In the Trash of the computer it was deleted on, until that is emptied. | Gone from this computer and from the workspace folder. |
| Files in the person's folders, whoever made or edited them | Stay. | Stay, and Delete says nothing of them. |
| The work folder | In the Trash. | Deleted for good with the chat, with nothing asked. |
| What led to the chat | A bookmark opens a dead page, and Reopen Closed Tab brings back a dead tab. | Bookmarks go with the chat, Reopen Closed Tab passes over it, and a tab brought back on a chat that is gone closes itself. |
| Another computer | Finds the folder gone, moves its copy to `removed/` for 30 days, and leaves the work folder and permissions for good. | Removes its own copy, the work folder and permissions as soon as it hears. |
| The app quits or crashes on the way | Depends on which rename it was between. | The next launch finishes it. |
| The deleting computer never comes back | Whatever it had sent stands. | Another computer finishes it after a day. |
| Something typed on another computer, unread when it was deleted | Moved to the Trash, or merged back, by which copy is seen first. | Brings the chat back whole, everywhere. |
| A chat that cannot be read, a branch stopped partway | Comes back from the workspace folder at the next start. | Gone from both. |
| A project with its chats | Each chat trashed in turn, then one toast. | One delete for all of them, one toast at the press, one Undo. |

## The life of a delete

1. **Pressed.** The window takes away the row, the chat's tabs in every group, its tasks' tabs and those its agent opened, its bookmarks and what the closed list has of it, and raises the toast. The main process has not answered yet, and there is no state in between to show: the next step is one line written.
2. **Marked.** The `delete` is written before anything is stopped, so a quit or crash from here on still ends in a deleted chat, and the chat leaves the index, which refuses it new messages. The answer goes back with the id of the Undo on offer. Every other window hears of the delete and closes its own tabs on the chat.
3. **Stopped, behind it** (`stopDeleted`). The chat's turn and its tasks' are cut off, its processes killed and its agent's browser sessions closed (`with-chat-stopped.ts`). What a cut-off turn writes is no message of the person's, so it brings nothing back. Where a message of theirs was still on its way into the log, a second `delete` is written that had read it.
4. **Undo is on offer** (`undo-offers.ts`). The window holds the offer open for as long as the toast is up, so a toast that ran out, was closed or was pushed out, a window that closed and a renderer that crashed all end it the same way. Hovering and a hidden window pause a toast, so an offer ends after a minute whatever holds it. Main takes it off the screen first and removes the chats two seconds later, so an Undo that can be pressed always works. A project's chats share one offer. Undo writes `putBack`.
5. **Removed**, once the offer is over ([Removing](#removing)). A quit ends the offer too, and the next launch removes the chat: quitting is not made to wait for it.

A delete whose mark cannot be written changes nothing: the row and the tabs come back and a toast says the chat could not be deleted, with Try again. The chat goes on running, since nothing was stopped before the mark.

After step 5 begins nothing asks and nothing is shown. A removal that cannot be finished is tried again after seconds, then minutes, then every ten minutes and at each launch, for as long as it takes, and the first failure is logged.

### What it asks

Delete is one press, but for the one thing Undo can't bring back:

| The chat | Title | Line | Buttons |
| --- | --- | --- | --- |
| Is at work | Stop and delete “<title>”? | It’s still working. Undo restores the chat, but the work won’t start again. | Cancel, Stop and Delete Chat |

It says nothing of the work folder. What is in it is nearly always the agent's own working files, and a question about them stopped a person over something they don't need. Delete Project's chats box takes the project's archived chats with the rest and says how many there are.

Delete does not offer the files a chat made in the person's own folders. A program the agent ran can make a file with nothing recorded, and one the chat only edited looks much the same, so the app cannot say which are the chat's.

### Who removes, and when

- **The computer it was deleted on**, once Undo has gone. At launch, at once: a chat some `delete` in this computer's own logs covers (`isDeletedBy`) and that is still here was on its way.
- **Any other computer that has read the mark**, a day after it first did, by its own clock (`lib/deleted-chats-seen.ts`; losing the note only waits longer). It is there for a computer that never comes back, and for the iPhone, which writes marks and removes nothing.
- **Every computer, as soon as a `purged` entry arrives** that had read everything in its copy.

### What brings a chat back

Only a message of the person's or an Undo that no `delete` had read. A reply, a task's result, an app's note or a turn that was still running on another computer never does. A message found once the entry is written brings the chat back whole: the computer that has it sends every device's files, its own and the ones it holds. A computer that had already removed the chat takes it in as it takes in any chat, without its work folder or its bookmarks.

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

- `lib/workspace-fs-layout.ts`: `$INSTRUMENT_CHATS` opens every chat's records to the agent, so `layoutRules` closes both folders of each deleted chat still on disk. That is a minute here and a day at most elsewhere, so it closes the hundred deleted last and no more: past some hundreds, macOS and Linux refuse to start any program at all.
- `lib/invalid-chat-folders.ts`: a deleted chat is not a folder it cannot read.
- `lib/drafts/send.ts` (`settleSentDrafts`): a draft whose message is in a deleted chat was sent.
- The iPhone app reads the records itself, so it is an older build until it learns the two types. `lib/records/fixtures/phone/` has a deleted chat.

In a window, `deletedChatsAtom` is that one place: Delete sets it at the press, and `live.deletions` for a delete made in another window or on another computer. `useDeletedChatTabs` closes and brings back the tabs by it, and the bookmarks and the closed list are read through it, so no caller of Delete has anything of its own to tidy up. A tab open on a chat deleted anywhere else closes with “The chat was deleted”.

## Removing

One function, `removeChatFolders` (`lib/remove-chat-folders.ts`), takes a chat's folders away: for a delete, for one another computer purged, for a chat that cannot be read, for a branch stopped partway, and for a new chat with nothing sent in it. Nothing else in the app removes a folder in the chats folder, but for the copier following an older build's delete.

In order, each safe to run again:

1. **Judge again** from the files, in the chat's own queue. Something new and unread ends it here, with the chat listed.
2. **The entry.** `purged` is a synced store (`SYNCED_DOMAINS`), a key per chat per device, holding what the deletes had read (`read`, and the `archived` line they stand on). The key is a hash of the chat's id, since an id carries the chat's opening words. Entries are only added and are kept for good; one is a short line.
3. **A note, `removing/<id>/`** in the local copy. While it is there the copier neither takes in, places, sends nor follows the chat, and the index leaves it out. It is what the next launch finishes by, and goes last. The copies are judged once more when it is there and the copier has done all it had begun with the chat, since a message can come in after the entry was written. One that did takes the note away again, and the chat stays.
4. **The workspace folder's copy**, by the copier, which sends the entry first. It compares each log and settings file there with what this computer took in: one with more in it is answered as changed, the note goes, the copier takes it in, and it starts again from 1. A file still downloading, or a folder that is missing or not answering, waits. The copier's own leavings go with it: `arriving/`, `removed/`, `trashed-from-folder/`, `asides/chats/` and its rows.
5. **The local copy**, renamed into the note's folder in one step and deleted there, so no half of it is ever read as a chat. A file something holds open, as on Windows, fails the rename and is tried again.
6. **What this computer keeps of the chat**: its permissions and location, the videos still being made for it, its rows in `workspace.db`.
7. **The work folder**, deleted, with the copies of the person's files in its `Versions/`, which only the chat offers. A folder reached through a link is not the chat's and is left. One that will not go yet, with a file in it held open, stays noted in `removing/.work/`, and the chat itself is gone all the same.
8. **What the app keeps elsewhere that leads to it** (`onChatRemoved`): its bookmarks.
9. **The note.** Windows hear that the chat is gone, and drop what their closed lists have of it.

**On another computer** the entry starts the same steps from 3. The copier holds a chat with an entry (`held-chats.ts`), taking its files in and doing nothing else with it, until the index has judged it. Where the entries alone had read every message of the person's and every put back, it is removed. Where that takes a delete still in the copy as well, the chat stays deleted there until that delete is carried out. Otherwise the chat stays and is sent whole.

**A chat that cannot be read** has no log to put a mark in, and an entry could not say what it had read, so it has steps 3 to 9 alone. Its records and its whole work folder go to the system Trash, since nobody can say what is in them, and the button in Settings › Storage says Move to Trash. Another computer finds the folder gone and follows that, as today. A folder whose name no chat can have is the copier's to skip, so only the local one goes.

**A new chat with nothing sent in it, one whose only message was taken back, and a branch stopped partway** go at once (`chats.discard`): steps 3 to 9, with no Undo and no entry, since no other computer has anything of the person's in one.

A list of purged ids alone, or one that forgets after a year, would lose a reply made on a computer that was offline past the removal.

## What stays

- **History's action log** is its own feature and keeps its lines: what the person did in the app, with the chat's title at the time. [`action-log.md`](../architecture/action-log.md) says what is in it.
- **The `purged` entry**, a hash and numbers.
- **The chat's id, in lines other features only append to.** An id has up to 24 characters of the chat's first words. The AI usage record counts by it (`activity/<month>.jsonl`, and its index in `workspace.db`), a removed bookmark's old line has it and the chat's title, and another chat's log has it where that chat's agent was told which tabs were open.
- **Files in the person's own folders**, whoever made them.
- **A reply written in the chat's box and never sent**, which stays in Drafts.
- **Copies outside the app**: a sync service's own trash and version history, Time Machine, and a page or file the chat made elsewhere.

`chat-leaves-nothing.test.ts` puts a string of its own in a chat's title, messages, task, attachment and work file, removes the chat, and searches the workspace folder, the machine folder and the local copy for it.

## Limits

An older build cannot be taught, so while one is in use:

- **It replies in a deleted chat while offline and comes back after the removal.** It follows the folder's absence and moves its copy, reply included, to its own `removed/`, which it empties after 30 days. Updating it within that time brings the chat back (Migration). Otherwise the reply is lost.
- **It deletes its own way**, by taking the folder out, which says nothing about what it had read. A newer build follows that, moving its copy to `removed/`, unless it has a message or an undo it never sent, which sends the chat whole again. Where the copy is also deleted by a mark that had read all of it, as when both computers delete the chat at about the same time, the newer build removes it from there for good (`removeSetAside`), with its work folder.

These hold for every build:

- A computer that brings a chat back after a removal can send only what it had, so lines it never received are gone.
- A message typed on a computer that never syncs again was never anywhere else.
- A sync engine's conflict copy of a log shares its original's name and `seq`s, so a message only the copy has counts as read by a delete made before the copy arrived.
- The same goes for a copy the copier sets aside. A computer that goes back to 3.0.4 or before, which keeps no local copy, writes past the end of its log in the workspace folder. Until the copier can read that file again, which a cloud service keeping it by name only delays, the newer build gives its next lines the same numbers, and a delete that had read those counts the older build's message as read. Once the copier has read it, `openLog` starts the device's next log.

## A folder an older build took away

A chat this computer had in step whose folder is gone, with no `purged` entry, is a delete made by an older build, with nothing said of what it had read.

- Where the local copy has a message of the person's or an undo never sent, in the chat's own session, the copier sends the chat whole instead (`staysFor` in `chat-files.ts`).
- Otherwise the chat leaves the lists at once, its copy moved whole to `removed/`, and is kept for 30 days (`TAKEN_OUT_KEPT_MS`), in case the older build's own Undo or Finder's Put Back brings the folder back, and then goes by `removeChatFolders`. No `purged` entry is written: with one, that Put Back would be cleared away again. The copy may be the last there is, so it stays while the workspace folder is missing, and where more chats went at once than are left here.
- A workspace folder that is missing or not signed in is not a chat gone, as the copier already tells apart.

## Removed with it

Gone: `chatTrashing`, `chatTrashed` and `chatPutBack`, with their messages to the copier and through the host.

Still here, for what the table below settles: `removeGroup`, `putBackGroup`, `trashed/`, `trashed-from-folder/`, put-back asides and their merges, and `finishInterruptedMoves`. They go once no build that wrote them is in use, and the sync simulation's `known-trash-races.ts` with them. It allows nothing between two computers that delete by a mark.

## Migration

There is no step of its own for this: the copier settles each row at every start and look, as it did for the build that wrote them, in this computer's machine folder only, so other computers on older builds are not affected. Each step is one rename or removal and safe to run again.

| Found | Becomes |
| --- | --- |
| A chat in the system Trash | Left there. Put back in Finder, it is a new chat folder and is sent whole. |
| A note in `trashed/`, local copy gone | The removal from the workspace folder is finished as today (`removeTrashed` in the copier), what only that folder had going to `trashed-from-folder/`. Then the note goes. |
| A note in `trashed/`, local copy still there | The app ended before the move. The note goes and the chat is listed again. |
| `trashed-from-folder/` | Merged into the local copy where the chat is there. Otherwise its chat is in the system Trash: kept until its 30 days are up, and merged if the chat's folder comes back meanwhile. |
| `removed/` | Left there, with the days it has left. What was sent of it was forgotten as it was moved, so nothing says whether it has a message never sent. |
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
3. **Done.** **Remove the chat.** *Proof:* the simulation with a computer offline past it, a day passing and a crash between any two steps; copier tests that end it mid-removal; a chat that cannot be read, and a branch stopped partway, each gone from both folders after the copier starts again; the search for what is left.
4. **Done.** **Delete, Undo and the working chat in the window.** *Proof:* one session in the app.
5. **Done.** **A folder an older build took away, and the migration.** *Proof:* the simulation with one computer on the previous release's copier; a machine folder holding every row of the table, settled by two starts in a row.
6. **Done but for the leftovers.** **Remove the trash moves.** *Proof:* the simulation with no trash allowance between two newer builds.

Before a release, one session with two computers on a real cloud drive: delete, undo, reply on the other while offline, and a removal on Windows with a file of the chat held open.
