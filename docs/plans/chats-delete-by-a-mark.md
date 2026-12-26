# Plan: chats delete by a mark

Status: open. Steps 1 to 3 are built: Delete Chat writes the mark, Settings, search and a tab put a chat back, and nothing removes a deleted chat for good.

Until step 2, Delete Chat moved the chat's record folder and its work folder to the system Trash (`trashChat`, `lib/trash-chat.ts`), as every older build does, and the copier follows them there: `trashed/`, `trashed-from-folder/` and `removed/` in the local copy (`local-records/local-layout.ts`), put-back asides merged back on return (`local-records/chat-files.ts`, `records-copy.ts`), and Finder's Put Back as the way back. Every crash and every second device opens a window between a rename and a merge, and more than thirty commits since mid-November each closed one. In the Trash a chat is a folder named by its id, so the Put Back it offers is one nobody takes.

This plan deletes a chat by writing a mark in its records and moving nothing. The chat leaves every list at once, Settings › Storage lists it for 30 days with Put Back, and then one purge removes its folders for good.

It is built on the workspace running in its own process, the host ([workspace-in-its-host-process.md](workspace-in-its-host-process.md)), with the copier a process of its own. Paths below are under `packages/workspace/src/` unless they say otherwise; **(host)** marks one that exists only once that split is in.

## The mark

- **Two new record types, `delete` and `putBack`**, in this device's log of the chat's own session. Not a setting: the newer of two settings lines wins by `at`, and [no clock should decide this](#why-not-the-newest-mark-by-time).
- **The rule.** A chat is deleted when it has a `delete`, and every message of the person's and every `putBack` in its own session had been read by some `delete`. A purge's entry counts as a delete here, since the delete it carried out may be gone with the files. Anything no delete had read brings the chat back.
- **What a `delete` had read** is on it: `read`, the last `seq` its writer had itself folded of each other log of the session (`ChatFold.seqsRead`), and the lines before it in its own. A delete catches up (`ChatRecords.catchUp`) and then appends. Its log's header says nothing here ([why](#why-a-delete-says-what-it-had-read)). No time is compared.
- **A message of the person's** is one `isTypedByUser` accepts, not retracted, placed by the first record of its id. A task finishing, an app's note, or a later snapshot of a message the delete had read does not count.
- **A put back and a delete made without seeing each other** come to put back. So do a delete and a message. Deleting again is one click; the other way loses something nobody chose to lose.
- **Archived as well, for older builds**, which skip both record types. The `delete` names the `archived` line it stands on by its `at`, and says whether it wrote it; where the chat is not archived, that `archived: true` is written straight after. The record goes first so one synced line deletes the chat: a crash or a full disk leaves it deleted or as it was, never moved to Archived with nothing said. Where a crash falls between the two, the next launch writes the `archived` line (`finishDelete`), and until then only an older build on another computer still lists the chat. Put Back writes `putBack`, then `archived: false` only where the delete had set it.
- **An older build's Unarchive is a put back:** the standing `archived` line is false and newer than every line the deletes name. This compares `at`, safely, since `ChatRecords.setting` stamps a change after the value it replaces.
- **An older build's reply is a message no delete had read**, so it brings the chat back everywhere. Newer builds then read the delete's own `archived` line as not archived. The older one keeps the chat under Archived until somebody unarchives it.

### Why a delete says what it had read

A log's header already names what its writer had read, in `continues`, and that is not enough to delete by. `continues` is there to place records after the ones their writer had seen, so `ChatFold.continuesFor` adds what the headers a computer has read say to what it has read itself, and a header can name records that have not arrived. Where a computer's second log of a session overtakes the end of its first, another computer that deletes the chat then writes a header saying it had read the first to its end. Judged by that, a message there that nobody at that computer saw would be hidden, and later purged, and no reader could tell.

In 25,000 seeded rounds of two computers, the header hid such a message in 4 of 7,210 deleted chats, and `read` in none of 7,206. `deletion.test.ts` has the case. `read` is required and in the first release that reads a `delete`, since a build without it would judge by the header.

### Why not the newest mark by time

Computers' clocks can be an hour or more apart. With `deleted: { at }`, the newest line winning, and a message newer than `at` taking it off:

- A message from a computer whose clock is ahead, read before deleting, is newer than the mark, so the delete undoes itself.
- A message or put back the deleting computer had not received can be older than the mark, so it is hidden and then purged. This one needs no clock skew, only delay.
- A purge compares another computer's clock with its own, so 30 days is not 30 days.

Stamping past the value replaced fixes only changes whose writer had seen each other. Clocks still order two settings written apart, and say when a chat was deleted on screen.

## One place that answers

The index, `lib/record-folders.ts`. A deleted chat leaves `chatIds`, `resolveChat`, `chatDir` and `sessionOfChat` as one in the Trash does through `chatGone`, so every reader leaves it out without asking and a new list cannot forget. `discover` must not find it again on disk.

- `isChatDeleted(id)` and `deletedChats()`, the last deleted first, beside `resolveChat` are for the few that want one: Deleted chats, search's last group, a tab's Put Back, arrivals, the purge, the sandbox's rules, and the ids a problem report redacts.
- `ChatRecords`, `workDir` and the export of a chat resolve through the index, so Put Back, the size, the purge and a tab still on the chat take its folder and session from lookups that include deleted ones (`recordsDir`, `sessionInRecords`), never by loosening `chatDir` and `sessionOfChat`, which what runs in a chat or writes to it goes by.
- The fold works the answer out, and when the chat was deleted, and a table of its own beside the chat's digest keeps both (`chat_deletions` in `lib/workspace-index.ts`), since a digest is read by the id of a listed chat and `loadChatIndex` runs before the workspace's config is published. `loadChatIndex` reads it before anything lists; with no row, or one read from other files, the chat is judged from its files before it is listed.
- An arrival can change the answer either way. `takeArrival` (`lib/records/take-arrivals.ts`) drops what it cannot resolve today, so it has to fold a deleted chat's too. A chat found newly deleted goes through the same stop as one deleted here.
- `chatIdTaken` counts deleted and purged ids.

### Readers

Left out by the index with no change of their own, each with a case in one test that deletes a chat and asks every one:

- **Lists:** `lib/chat/live-chat-list.ts` (every window's lists: side panel, command menu, `@` mentions, project pages, tab groups; and the phone's `chat-list.json`), `lib/chat/chats.ts`, `lib/chat/chat-records.ts`, `lib/chat-info.ts`, `lib/working-files.ts`, `rpc/routes/chats.ts`, `rpc/routes/activity.ts`.
- **The agent:** `lib/capabilities/chats.ts` (list, history, one by id), `lib/capabilities/window.ts`, `lib/chat/chat-name.ts`, `lib/chat/branch-chat.ts`, `lib/chat/chat-for-agent.ts`, `lib/broken-links.ts`, `lib/chat/organize.ts`.
- **What acts by itself:** `lib/schedule/run-schedules.ts` (host), `lib/workspace-host/internal/schedules.ts` (host; the menu bar), `lib/chat/wake.ts`, `lib/chat/wake-queue.ts`, `lib/chat/drive-asks.ts`, `lib/chat/tasks-elsewhere.ts`, `lib/chat/running-on.ts`, `lib/chat/video-jobs.ts`, `lib/apps/events.ts`, `lib/new-message.ts`.
- **By id:** `lib/chat/children.ts`, `lib/chat/left-open.ts`, `lib/chat/tab-cap.ts`, `lib/chat/chat-tabs.ts`, `lib/chat/chat-page-tabs.ts`, `lib/chat/person-used-tabs.ts`, `lib/chat/work-dir-reap.ts`, `lib/handoff-notes.ts`, `lib/bash-worker/client.ts`, `logic/server/routes/cdp-task-bridge.ts`, `rpc/routes/message.ts`, `rpc/routes/window.ts`, `rpc/routes/debug.ts`, `rpc/routes/chat/index.ts`, `rpc/routes/chat/export.ts`.

These read folders and need a change:

- `lib/workspace-fs-layout.ts`: `$INSTRUMENT_CHATS` opens every chat's records to the agent, and every work folder is open too. `layoutRules` gets a `never` rule for each deleted chat's two folders, marked as the app's own data so `rg` over every chat leaves them out rather than failing at each, and the shell's listings leave them out ([what it costs](#what-a-closed-folder-costs)).
- `lib/workspace-host/internal/activity.ts` (host): hands main every chat id to redact a problem report with, so it adds the deleted ones back.
- `lib/invalid-chat-folders.ts`: must not list a deleted chat as a folder it cannot read.
- `lib/drafts/send.ts` (`settleSentDrafts`): a draft whose message is in a deleted chat was sent.
- `chatsOnThisComputer` in `lib/launch/workspaces.ts` (host) and `apps/studio/src/electron-main/lib/tested-before.ts` count folders to tell whether the app has been used. A deleted chat still says so; no change.
- The iPhone app reads the records itself, so it is an older build until it learns the two types. `lib/records/fixtures/phone/` gets a deleted chat.

### What a closed folder costs

Each platform's sandbox closes only the chats deleted last: 300 on macOS, 100 on Linux and on Windows (`DELETED_CHATS_CLOSED` beside each builder). Past some number macOS and Linux refuse to start any program at all. Measured with both folders of every deleted chat on disk, on a Mac Studio and on Linux in a virtual machine there:

| Deleted chats | macOS: profile compiled, once per set of rules | macOS: first command of each shell call | macOS: each command after it | Linux: `bwrap` arguments | Linux: each command |
| --- | --- | --- | --- | --- | --- |
| 0 | 71 ms | 48 ms | 3 ms | 232 | 10 ms |
| 100 | 88 ms | 48 ms | 5 ms | 1,432 | 61 ms |
| 300 | 113 ms | 60 ms | 7 ms | 1,432 | 59 ms |
| 1,000 | as at 300 | 60 ms | 7 ms | 1,432 | 60 ms |
| 3,000 | as at 300 | 81 ms | 7 ms | 1,432 | 64 ms |

- **macOS:** the profile names many chats to a pattern, since a rule for each compiles in 866 ms at 300. Seatbelt refuses a profile whose data passes 65,535 bytes, which the profile of an ordinary set of rules does at about 900 deleted chats with the longest names, and at 450 where the home folder is reached through a link.
- **Linux:** `bwrap` makes every mount again for each command, 250 ms of it at 300 chats, and refuses more than 9,000 arguments, which is about 720 chats.
- **Windows:** each folder adds about a third of a millisecond to a program's start. The number MXC refuses is not known, and none of this has run there.

Past the limits a program that names an older deleted chat's folder reads it until the purge. The shell's own commands go by the rules themselves, so they leave out every one: `cat`, `ls`, a glob, `du`, and `rg`, which gets the names in globs of its own. On Windows a command line is too short for more than 100 names, so `rg` goes through the older ones there.

A folder's name has its chat's opening words. The shell leaves deleted chats out of a listing (`rulesFs`), while a program listing the folder itself, as a Python script does, still sees their names. Only the purge ends that.

## Who does what

- **The host** does everything but carry files: stops the chat, writes the marks, answers who is deleted, runs the sweep, writes `purged`, and removes the local copy, the work folder, the machine-folder entries and the rows in `workspace.db`. It alone writes chat records and synced stores.
- **The copier** carries the marks as it carries any line, and alone touches `.instrument/chats/` in the workspace folder. The host says when a purged chat's folder may go and the copier removes it.
- **Main** has no part of its own. It passes the host's calls to the copier, whose one client it is, and closes the tabs and pages the host names. Nothing about a chat goes to the system Trash, so `trashItemUndoably` and `putBackFromTrash` stay only for what else uses them.

## What delete does

What `trashChat` does before its move stays, in the host (`with-chat-stopped.ts`): refuse new messages, stop every session of the chat and its tasks, kill its background processes, close its agent-browser sessions and its tabs, keep its answers in the action log, forget its sessions. Then it writes the mark. A crash before the mark leaves a stopped chat that is still listed.

Its permissions and work folder stay until the purge, so a chat put back runs as it did. The files the agent made for it are often in the work folder and nowhere else. Only its `node_modules` goes at delete, since it can be installed again, and Delete now in Settings › Storage frees the rest sooner; both wait for step 4, and until then nothing of the chat goes. A chat another computer deleted is stopped here the same way when the mark arrives, and a turn under way ends. A tab open on it shows Put Back in place of the reply box. Search names matching deleted chats at the end. A project deleted with its chats marks each.

A new chat discarded with nothing sent in it (`unsent`) is purged at once and never listed. So is a branch that stopped partway (`removeBranch`, `lib/chat/branch-chat.ts`), which is removed today without the copier hearing of it.

## A chat that cannot be read

It has no log to put a mark in, and a purge could not say what it had read. Settings › Storage sends its folder to the system Trash (`trashInvalidChatFolder`, `lib/invalid-chat-folders.ts`) and never tells the copier, so the copy in the workspace folder comes back at the copier's next start, and the person can never be rid of it.

- **One function takes a chat's folders away**, `removeChatFolders`, for the purge, `removeBranch` and this. It refuses new writes (`ChatRecords.refuse`), has the copier remove the workspace folder's copy and hold the chat until that is done, then removes the local one, or moves it to the Trash for a chat that cannot be read. Nothing else removes a folder under `chatsDir()`, which a test that reads the source checks.
- **The removal is noted in `workspace.db` before any folder goes**, so a crash partway is finished at the next launch rather than undone by the copier's look.
- **No `purged` entry is written**, since nothing can say what was read. Another computer then finds the folder gone and does as below for [a folder an older build took away](#a-folder-an-older-build-took-away): where it can read the chat and holds something never sent, the chat comes back whole and readable, which is the better end.
- A folder whose name no chat can have is the copier's to skip, so only the local one goes.

## Storage

Settings › Storage has a Deleted chats section: each chat's title, when it was deleted and its size (records plus work folder), with Put Back. With none, one line keeps the section's place. With the purge (step 4) each row says the days it has left and gets Delete now, which asks first.

## The purge

- **When:** in the host, at launch once the copier has looked once, and daily. A chat is due 30 days after this computer first read it as deleted, by this computer's own clock. That date is a row in `workspace.db`; losing it only waits longer. Each computer counts its own days, so the first one due purges for all.
- **First a look.** The copier reads that chat's folder. Anything not yet taken in, or a file still downloading, waits for the next sweep. Then the host judges again under `ChatRecords.refuse`.
- **Then the entry, before any folder goes.** `purged` is a synced store (`SYNCED_DOMAINS`), a key per chat per device, holding **what the purger had read**, as a `delete` says it (`read`): the last `seq` of every log, and the standing `archived` line. The key is a hash of the chat's id, since an id carries the chat's opening words. Entries are only added and are kept for good; one is a short line.
- **Then the folders:** the local copy, the workspace folder's, the work folder (checked by `ownWorkFolder`, removed by `rmrf`'s retries), permissions and location, and the rows in `workspace.db`. A crash anywhere is finished by the next sweep, which judges every folder it finds with an entry the same way.
- **Another computer's copy**, or a folder that turns up later, goes at once where the entries alone had read every message of the person's and every put back in it. Where that takes a delete still in the copy as well, the chat stays deleted there until its own 30 days are up. Otherwise the chat comes back whole: that computer sends every device's files, its own and the ones it holds, and stops following their absence. The copier neither places, sends nor clears a chat with an entry until the host has judged it, and clears one only after a day unchanged, since its files can arrive in any order.

A list of purged ids alone, or one that forgets after a year, loses a reply made on a computer that was offline past the purge.

## What the check showed

A model of two computers, with every send and take of one file its own step (so any file can be late or overtake another), clocks apart, a drive that lets a deletion beat an edit, a crash at any point of a purge, and a purge after 30 days. The first design's runs have no crash inside a purge, and the first row no purge. Every run tried every order.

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

## Limits

An older build cannot be taught, so while one is in use:

- **It replies in a deleted chat while offline and comes back after the purge.** It follows the folder's absence and moves its copy, reply included, to its own `removed/`, which it empties after 30 days. Updating it within that time brings the chat back (Migration). Otherwise the reply is lost.
- **It deletes its own way**, by taking the folder out, which says nothing about what it had read. A newer build then hides the chat and lists it in Deleted chats, as below, so a message the older one had not read waits there for 30 days.

These hold for every build:

- A computer that brings a chat back after a purge can send only what it had, so lines it never received are gone.
- A message typed on a computer that never syncs again was never anywhere else.
- A sync engine's conflict copy of a log shares its original's name and `seq`s, so a message only the copy has counts as read by a delete made before the copy arrived.
- The same goes for a copy the copier sets aside. A computer that goes back to 3.0.4 or before, which keeps no local copy, writes past the end of its log in the workspace folder. Until the copier can read that file again, which a cloud service keeping it by name only delays, the newer build gives its next lines the same numbers, and a delete that had read those counts the older build's message as read. Once the copier has read it, `openLog` starts the device's next log.

## A folder an older build took away

Replaces `removed/` and the copier's following of absences. A chat this computer had in step whose folder is gone, with no `purged` entry, gets a row in `workspace.db` saying so and is a deleted chat to the index. Nothing moves.

- Where the local copy holds a message or put back never sent, the copier sends the chat whole instead.
- The folder coming back clears the row. So does Put Back, which sends the chat whole.
- After 30 days, if the folder is still gone, the local copy and work folder go. No `purged` entry is written: with one, the older build's own Undo or Finder's Put Back would be cleared away again.
- A workspace folder that is missing or not signed in is not a chat gone, as the copier already tells apart.

## Removed with it

`toTrash` for chats, `putBackChat`, `trashed/`, `trashed-from-folder/`, `removed/`, put-back asides and their merges, `finishInterruptedMoves`, and `chatTrashing`, `chatTrashed` and `chatPutBack` in the copier, its protocol and main's relay of them (`lib/workspace-host/main-contract/copier.ts`, host). Undo in the toast writes `putBack`. The Trash route for working files stays, and so does the one for [a chat that cannot be read](#a-chat-that-cannot-be-read), which goes through `removeChatFolders` and never the copier's trash messages. The sync simulation's `known-trash-races.ts` goes too, so a round may then end with nothing wrong.

## Migration

Once, in the copier before its first look, in this computer's machine folder only, so other computers on older builds are not affected. Each step is one rename or removal and safe to run again.

| Found | Becomes |
| --- | --- |
| A chat in the system Trash | Left there. Put back in Finder, it is a new chat folder and is sent whole. |
| A note in `trashed/`, local copy gone | The removal from the workspace folder is finished as today (`removeTrashed` in the copier), what only that folder had going to `trashed-from-folder/`. Then the note goes. |
| A note in `trashed/`, local copy still there | The app ended before the move. The note goes and the chat is listed again. |
| `trashed-from-folder/` | Merged into the local copy where the chat is there. Otherwise its chat is in the system Trash: kept until its 30 days are up, and merged if the chat's folder comes back meanwhile. |
| `removed/` | Moved back into the local copy. One with a message never sent is sent whole; any other gets the row above with the days it has left. |
| A put-back aside | Merged by `finishPutBackAsides`, as at launch today. |

A computer that goes back to an older build finds nothing it needs in these folders and shows a marked chat under Archived. The code goes once no supported build writes them.

## Archive

Unchanged here. Once Deleted sits beside Drafts and Archived in the side panel, Archive may go; that is its own decision.

## Steps

Each lands alone. The seeded simulation of two whole computers (real records, real copier; clocks, crashes and builds chosen by the seed) is the main check from step 2 on. Its allowance for today's trash races narrows to runs with an older build in step 6.

1. **Done.** **Read the marks.** The record types, the rule in the fold, the kept answer, the index, arrivals, `layoutRules`, and `purged` with the copier's hold and judging. Nothing writes either. *Proof:* `fold-sync.test.ts` and `chat-records-sync.test.ts` with marks in any file order, the readers test, a phone fixture, and logs with marks folded by the previous release's build. Best released before step 2, so fewer computers are older builds.
2. **Done.** **Write the marks.** Delete, Undo, a project's delete, and stopping a chat another computer deleted. The purge is not there yet, so nothing is lost if this is wrong. *Proof:* the simulation with clocks hours apart, checking that a chat is deleted exactly when some delete had read everything in it; delete during a running turn in the app.
3. **Done.** **Deleted chats, the tab's Put Back, search's last group.** *Proof:* route tests, and one session in the app.
4. **The purge.** *Proof:* the simulation with a computer offline past it and a crash between any two steps; copier process tests that kill it mid-removal; removal on Windows with a file held open; a chat that cannot be read, and a branch stopped partway, each gone from both folders after the copier starts again.
5. **A folder an older build took away, and the migration.** *Proof:* the simulation with one computer on the previous release's copier; a machine folder holding every row of the table, migrated twice.
6. **Remove the trash moves.** *Proof:* the simulation with no trash allowance between two newer builds.
7. **Docs:** `chat-records.md`, `synced-stores.md`, `system-overview.md`, `background-processes.md`, `workspace-host.md` (host) and its generated wire list.

Before step 4 is released, one session with two computers on a real cloud drive: delete, put back, reply on the other while offline, and Delete now.
