# False picture audit

Reviewed: snapshot at `5f60f7e2a`

An audit for one class of bug: the app gives the agent, a task or the person a false picture, so a sensible next step does harm. The incident that set the class was a task that could not see a shipping label draft its chat had open, started the draft again and bought the label at the wrong rate (`84ee168b9`, completed by `00c425340`). Eight readers each took one lens: tabs and pages, a failure that reads as nothing, files and the shell, apps and accounts, the context a turn is given, things done twice, approvals, and work across computers.

Every finding marked *test* was reproduced by a test that was run again by a second reader. *Traced* means read in the code and not driven. Nothing was driven in the running app, and nothing here is a count from real use.

## Findings

### A. A page whose tab outlived its chat's tab was reported gone

- Status: fixed `00c425340`
- Impact: catastrophic (the label bug's other half)
- Where: [chat-page-tabs.ts](/packages/workspace/src/lib/chat/chat-page-tabs.ts), [use-openers.ts](/apps/studio/src/client/components/window/use-openers.ts)
- What: a chat's pages were found by the tab group the chat is in. With the chat's own tab closed, or driven from a phone, its open pages were left out of what the agent, the next task and the browser bridge read. The same fix covers a popup the agent could not reach, and the status note that called every page gone when none was loaded or the window did not answer. *Test.*

### B. The shell's `mv`, `cp`, `rm` and `*/` lost files at exit 0

- Status: fixed `b3debdf0d`
- Impact: catastrophic
- Where: [lost-files-3.6.4.diff](/patches/just-bash-sources/lost-files-3.6.4.diff)
- What: files moved in a loop into a folder that does not exist each replaced the last, `*/` matched files as well as folders, two files of one name sent to one folder left one, `cp -rn` into an existing folder copied nothing, and `rm -f` hid every failure. *Test.*

### C. An app call that went through was reported as refused, failed or never sent

- Status: fixed `9b74f4427`
- Impact: catastrophic (the retry sends again)
- Where: [client.ts](/packages/workspace/src/lib/apps/mcp/client.ts), [apps.ts](/packages/workspace/src/lib/capabilities/apps.ts), [dispatch.ts](/packages/workspace/src/lib/capabilities/dispatch.ts), [request.ts](/packages/workspace/src/lib/apps/request.ts)
- What: a tool whose answer misses its own output schema read as refused arguments; a call over 60 seconds read as failed while the server finished it; a script stopped at a second app's guide was told to run again after its first sends; and the warning that a Messages send may not have gone was dropped. *Test.*

### D. A task an error cut off was reported as finished

- Status: fixed `ea46f081d`
- Impact: serious
- Where: [wake.ts](/packages/workspace/src/lib/chat/wake.ts), [task-status.ts](/packages/workspace/src/lib/chat/task-status.ts)
- What: how a turn ended was read only when it left no words, so "Pressing Send now" followed by an error reached the chat as the task's report. *Test.*

### E. A failed image or a recalculated workbook wrote over the good file

- Status: fixed `c88c0425f`
- Impact: serious
- Where: [generate-image.ts](/packages/workspace/src/tools/generate-image.ts), [office.ts](/packages/workspace/src/lib/shell-commands/office.ts)
- What: a failed generation left its half-drawn frame over the picture that was there, `logo-v1.1` and `logo-v1.2` were one file, and `office recalc` wrote over a save made while LibreOffice ran. *Test.*

### F. One message is carried out by two computers, and Stop reaches one of them

- Status: fixed `3f173c804`
- Impact: catastrophic
- Where: [message.ts:205](/packages/workspace/src/rpc/routes/message.ts#L205), [turns-elsewhere.ts:230](/packages/workspace/src/lib/chat/turns-elsewhere.ts#L230), [chats.ts:1040](/packages/workspace/src/lib/chat/chats.ts#L1040), [stopped-tool-call-model-text.ts:64](/packages/workspace/src/model-text/notes/stopped-tool-call-model-text.ts#L64)
- What: the guard for one turn at a time asks `turnElsewhere`, which knows only turns this computer asked for. While computer A works on a chat on its own account, a message typed on B starts a turn on B, and A's running turn takes the same message up at its next step. B's model reads A's running call as one that "never ran, or was interrupted", and Stop on B asks nothing of A. No flag is involved. *Test*, in three parts; not driven with two live apps.
- Fix: one lookup, `chatTurnElsewhere` with how long ago the other computer was heard from, for sends, Stop, edits and wakes. A computer that died mid-turn leaves its turn open, so it needs an age limit and a way to run here.
- Note: this is finding G of [2026-10-19-layout-merge-hunt.md](2026-10-19-layout-merge-hunt.md), declined until cross-computer use was built. It has been.

### G. A task running on another computer reads as stopped, and sending to it runs it a second time

- Status: fixed `3f173c804`
- Impact: catastrophic
- Where: [tasks-elsewhere.ts:1401](/packages/workspace/src/lib/chat/tasks-elsewhere.ts#L1401), [children.ts:52](/packages/workspace/src/lib/capabilities/task/children.ts#L52), [list.ts:136](/packages/workspace/src/lib/capabilities/task/list.ts#L136)
- What: only a task another computer was asked for counts as running elsewhere. One it started itself reads "Stopped while sending the invites", and `task send` starts it here beside the other. *Test.*
- Fix: decide who runs a task from the device that writes its log and the age of its open turn.

### H. An app signed in to as another account keeps the first one's name

- Status: fixed `d1cb4c90a`
- Impact: catastrophic where the app sends or posts
- Where: [context.ts:59](/packages/workspace/src/lib/apps/context.ts#L59), [apps.ts:169](/apps/studio/src/electron-main/lib/apps.ts#L169), [store.ts:541](/packages/workspace/src/lib/apps/store.ts#L541)
- What: the name is in the app's synced setup and is stated to the agent as "signed in as". Disconnecting, signing in again as someone else, or signing in on a second computer leaves it. *Test.*
- Fix: keep the name with each computer's own sign-in, cleared on Disconnect. A web app whose address holds the account name needs its own answer.

### I. A message sent while a long chat is being summarized is acted on twice

- Status: fixed `955e782cc`
- Impact: serious
- Where: [llm-request.ts:226](/packages/workspace/src/logic/llm-request.ts#L226), [prepare-model-messages.ts:951](/packages/workspace/src/lib/prepare-model-messages.ts#L951)
- What: the request built after the summary already holds the message, and the queued copy is then sent as new. *Test* of both requests; the timing between them is traced.

### J. `fg bg_1 && next` runs `next` while bg_1 is still running

- Status: fixed `5e1eaf71b`
- Impact: serious
- Where: [background-jobs.ts:532](/packages/workspace/src/lib/shell-commands/background-jobs.ts#L532)
- What: a wait that ends early exits 0, so an unfinished build is published. The command's own help offers this use. `5d5f66fcf` kept 0 so that a plain check would not look like an error. *Test.*
- Fix: exit 124 when the process is still running, and do not draw that as a failure.

### K. Undo can take the person's own edits with it

- Status: fixed `ea7e0efed`
- Impact: serious
- Where: [file-version-history.ts:398](/packages/workspace/src/lib/chat/file-version-history.ts#L398)
- What: a file changed by a program, rather than an edit tool or the shell's own commands, has no copy from just before. Undo goes back to the last version the chat recorded, which can be older than what the person has saved since. *Test.*
- Fix: leave such a file as it is and say so, as Undo does for one it has no copy of.

### L. A turn asked of a computer runs without a correction that has not reached it

- Status: declined. It takes three devices or a laptop closed before it uploaded, and waiting for earlier messages would delay replies asked for from a phone
- Impact: serious, rare (three devices, or a laptop closed before it uploaded)
- Where: [tasks-elsewhere.ts:1113](/packages/workspace/src/lib/chat/tasks-elsewhere.ts#L1113)
- What: the computer waits for the message it was asked to answer, not for the earlier ones the asker had read, though the asker's log names them. *Test.*

### M. A process running on one computer is called ended on another

- Status: fixed `3f173c804`
- Impact: serious
- Where: [create-background-processes-part.ts](/packages/workspace/src/lib/create-background-processes-part.ts)
- What: the second computer compares the first one's note with its own empty list, and says "Start it again if the work needs it". *Test.*

### N. The message that closes an administrator card says the card is still up

- Status: fixed `6337445cf`
- Impact: serious (always happens; nothing wrong runs)
- Where: [ask-states.ts:116](/packages/workspace/src/lib/chat/ask-states.ts#L116), [new-message.ts:565](/packages/workspace/src/lib/new-message.ts#L565)
- What: the note is written on the intent that the card stays through a message, which is often a question about it, and storing the message closes the card. *Test.*

### O. A paused or stopped schedule still runs when its computer wakes

- Status: fixed `2b2d364eb`
- Impact: serious, behind the `scheduled_chats` flag
- Where: [start-schedules.ts](/apps/studio/src/electron-main/schedules/start-schedules.ts)
- What: a run owed from sleep starts before the change made on another computer has been read. *Test.*

### P. `sed -i` damages a text file that is not UTF-8

- Status: fixed `18fb6a2ba`, by refusing the file, and since by running GNU sed, which edits the bytes and makes the `-i.bak` backup
- Impact: serious, rare
- Where: just-bash's `sed`
- What: every byte that is not UTF-8 is replaced, and the suffix in `-i.bak` is ignored. The file's earlier contents are kept in the chat's versions. *Test.*

### Q. Moderate findings

- Status: open, but for the first page of a server's tools, which is fixed
- What, *test* unless marked:
  - Pages: a form that posts to a new tab becomes a plain page load; a page the agent filled in is unloaded after hours and reloaded empty without a word; a page of a chat in no tab group is unloaded with no note (*traced*); Continue after Take over can do nothing.
  - Apps: only the first page of a server's tools is read (fixed: every page is); a POST redirected to a GET is reported as the POST's answer.
  - Cards: a question asked as the person types is never shown, and the agent is told it was; a second `window wait` on a tab keeps the first card's words; Stop during an allowed administrator command loses its result; a print queue that cannot be read is reported as printed.
  - Commands: a background command that ends quietly is never corrected; with eight running, a long command is killed partway and reads as never started; Stop discards what a command had printed; a missed scheduled run is given the wrong reason (*traced*).
  - Context: old handoff notes come back as established after the work is done; a rollover with no summary drops task results; a task sent on after its starting message was edited loses the words; an Undo after a rollover is not told.
  - Reads: a memory folder that cannot be read is "empty"; a damaged window file deletes its tab groups; a launch that cannot decrypt sign-ins deletes them; a draft's attachment still in iCloud is dropped from the message.
  - Files: `office render` replaces a PDF beside the document; a link to a folder tests as missing.

## Held

No approval was found that runs something other than what its card shows, or that one card's answer gives to another.

## Not covered

Windows and Linux behavior, exit codes through pipes, what a branched chat is told of work still running in the original, and whether the iPhone app writes what L's fix would read.
