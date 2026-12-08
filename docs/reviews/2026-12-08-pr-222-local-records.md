# PR 222: chat records in a local copy

Reviewed: `bc015e73e..1bb8ab907`

Two outside readers went over the pull request that moves chat records, the synced stores and the activity log into a local copy in the machine folder, with a copier in its own process carrying them to and from the workspace folder. Copilot read the whole diff and left five comments (A to E). Codex read the copier, chat file ownership, local writes, remote removal and Put Back, and traced the startup, draft and attachment paths, reproducing each of its four findings (F to I) with a probe against the pinned head. A third reader went over the launch order and found J.

## Findings

### A. Sent files in the local copy are refused by the viewer

- Status: fixed
- Where: [refused-files.ts:72](/apps/studio/src/electron-main/lib/refused-files.ts#L72)
- What: an upload resolves into the chat's `attachments/` in the local copy under userData, and the computer-file channel refuses everything under userData, so a sent file's thumbnail and its viewer answer 403 for every upload, old and new.

### B. A folder sent from a draft is stored by this computer's machine folder path

- Status: fixed
- Where: [write-uploaded-attachments.ts:184](/packages/workspace/src/lib/write-uploaded-attachments.ts#L184)
- What: `copyDraftFolders` answers paths in the local copy, which the message stores as they are; `portablePart` only rewrites paths in the workspace, so another computer gets a path into this computer's machine folder.

### C. A chat waits in `arriving/` until every blob and attachment has downloaded

- Status: fixed
- Where: [records-copy.ts:993](/packages/workspace/src/lib/local-records/records-copy.ts#L993)
- What: a look marks the chat behind for a blob or attachment still to come, so an otherwise readable chat stays hidden until all its media is here, and forever when one file never downloads.

### D. Hidden files a person sent never reach another computer

- Status: fixed
- Where: [chat-files.ts:88](/packages/workspace/src/lib/local-records/chat-files.ts#L88), [records-copy.ts:2041](/packages/workspace/src/lib/local-records/records-copy.ts#L2041)
- What: both filters drop every dot-name, so a sent folder's `.gitignore` or `.env` inside `attachments/` is never sent or taken in.

### E. The FIFO test for the upgrade leftovers runs on Windows

- Status: fixed
- Where: [upgrade-leftovers.test.ts:93](/packages/workspace/src/lib/upgrade-leftovers.test.ts#L93)
- What: the test calls `mkfifo` unguarded, which Windows does not have.

### F. A chat trashed on another computer loses a line this one was writing

- Status: fixed
- Where: [records-copy.ts:1052](/packages/workspace/src/lib/local-records/records-copy.ts#L1052)
- What: the copier keeps the unsent lines of a removed chat and then deletes its local copy, from another process; a line main appends between the two is lost.

### G. Trash deletes a newer folder version of this device's own file

- Status: fixed
- Where: [records-copy.ts:501](/packages/workspace/src/lib/local-records/records-copy.ts#L501)
- What: `removeGroup` takes every one of this device's files in the folder as already in the local copy, so a newer version written there by an older build or a restore is deleted with the chat and Put Back cannot bring it back.

### H. Put Back while the copier restarts never republishes the chat

- Status: fixed
- Where: [trash-chat.ts:224](/packages/workspace/src/lib/trash-chat.ts#L224)
- What: Put Back after a completed Trash is one message to the copier, dropped while it restarts; what Trash kept is never merged and other devices' files of the chat are never sent back to the workspace folder.

### I. Trashing the last chat leaves it on other computers

- Status: fixed
- Where: [records-copy.ts:1029](/packages/workspace/src/lib/local-records/records-copy.ts#L1029)
- What: removals are followed only when the folder lists some chat, a guard for a missing folder that also skips an empty one, so the last chat trashed on one computer stays on the others.

### J. Synced stores an upgrade step opens stay on the workspace folder for the session

- Status: fixed
- Where: [held-stores.ts:59](/packages/workspace/src/lib/synced-store/held-stores.ts#L59), [upgrade-workspace.ts](/apps/studio/src/electron-main/lib/upgrade-workspace.ts)
- What: `upgradeWorkspace` runs before the copier starts, and its every-launch project step opens the projects store while `recordsCopyOf` has no copy to answer, so `heldStore` opens the workspace folder's devices folder and caches it; every later read and write of the projects goes to the synced folder on the main process and past the copier.

## Not covered

Neither reader ran the packaged app, a real iCloud outage, or Windows and Linux.
