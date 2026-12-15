# Prototype genesis

Reviewed: snapshot at `e05b0bc25`

The app was built three times: the 1.x app (tasks), the 2.0 orchestrator prototype (spike merged 2026-09-05, made the app window 2026-09-30), and the 3.0 tab-groups shape (merged 2026-11-27). This review looked for choices that were right for the product of their day, where the product then changed shape and later commits added side fields and special cases around the choice instead of revisiting it. The model case is the tab id (a tab's id is its current visit's, tied on 2026-09-05 in `8888ceaf0` to the browser target a task could be handed; patched with `stripKey`, `reopenedFrom`, `agentId`), rebuilt in `docs/plans/tab-identity.md` and so not a finding here. Five readers took chats and records, windows and groups, the browser and pages, drafts and stores, and a history-first sweep of commit clusters; each dated a structure's origin with `git log -S`, counted the patches since, and checked today's code. Live bugs marked verified were read again at the cited lines before they went in here.

## Findings

### A. A page drawn inside a file tab is a fake tab group named after its host tab

- Status: fixed
- Note: a page drawn inside a surface has no group and names where it is drawn (`drawnIn`: the file tab by its id, or Quick Look's or a folder preview's surface by name, which no tab owns); readers ask `ownerOfDrawnPage` and `isDrawnInTab`. It is still kept as a member `page:<name>` of the window's file, the name earlier builds read as its group, with `drawnIn` on the page; one an earlier build kept without it is read from the name (`drawnInOfMember`). An agent's close counts the person's use of a file tab's drawn page (`pagesOfTab`).
- Where: `apps/studio/src/shared/kept-state.ts` (`HOSTED_PAGE_GROUP_PREFIX`, `hostGroupOf`, `ownerOfHostGroup`), [tab-model.ts:1018](/apps/studio/src/client/components/window/tab-model.ts#L1018)
- Origin: `a22827a39` and `e9857d632` (2026-10), when a group was a bucket of the window's browser tabs; the file tab became agent-driven in `bb3746b57` (2026-11-19).
- What: every reader of groups or tabs filters the `page:` groups out, and every fact about a page (pressed, presence, `openedBy`, close, naming) is mapped by hand from the file tab to its hidden page; about 12 patches through `269f7c4dd`. Quick Look and folder previews reuse the prefix, so `ownerOfHostGroup` returns `quick-look` as a tab id. Verified bug: `agentCloseKeeps` counts the person's input only on `kind === "page"`, so an agent can close a file tab showing an HTML page the person typed into with no refusal and no Undo.

### B. A chat's state lives on its first session, so code translates between two ids

- Status: open
- Where: `packages/workspace/src/lib/record-folders.ts:42`, `lib/records/fold.ts`, `lib/chat-settings.ts`
- Origin: the orchestrator's thread was a session (`chat-<session ulid>` folders); chat ids became the record id in `6b931a000` (2026-10-10) but chat-wide settings stayed keyed by the first session.
- What: 76 `sessionOfChat`/`chatOfSession` call sites; new chats use a made-up session id as their idempotency key; the chat screen waits on a session id from one of three sources. Finding J of the 2026-12-12 review was this shape. Risk only now.

### C. A task reads its chat's history as its own

- Status: fixed
- Note: `historyOf` returns `SessionHistory` (`inherited`, `own`, the stored `rollover`), and `ChatReads.history` hands it out, so each reader picks a part; where a window starts is the stored rollover alone. Two readers still key on a part's session: rendering a state note (`state-notes.ts`, which sees only the flat list it converts) and `retractKeepingRollover` finding the mark to move.
- Where: [fold.ts:586](/packages/workspace/src/lib/records/fold.ts#L586) (`historyOf`), `lib/last-told.ts`, `prepare-model-messages.ts`
- Origin: rollover marks from 1.x (`63244d96b`), when a task's log was its own; `b834385c7` (2026-10-10) made a task read its chat's prefix.
- What: each "what was this session told" reader decides by hand which inherited parts are its own; ten fixes (`21b21b095` through `273c9a98b`), one where a task wrote over the chat's handoff notes. Risk only now.

### D. A group exists while some window's list names it, with three "next window" mailboxes

- Status: open
- Where: `apps/studio/src/electron-main/stores/workspace/kept-state.ts` (`sweepTabGroups`, `CLOSES_WAITING_KEY`, `PHONE_CHATS_KEY`), `windows/app-window.ts` (`GETTING_STARTED_GROUPS_KEY`)
- Origin: `76c920451`, `134fd7fd2` (2026-11), when a window owned its groups.
- What: agents, the phone and Getting started make groups with no window, each with its own hold-until-a-window step, and a group's home is re-derived per reader. The existence half of 2026-12-12 Q. Risk only.

### E. `Session.Type` is the 1.x session row, chat and task fields in one

- Status: fixed
- Note: `Session.Type` is `Session.Chat | Session.Task`, told apart by `parentId`; `ChatReads.chatSession` reads the chat's own. `ChatWrites.startSession` writes a new session's header, carried boundary and stop, and every later change goes through its own write; `saveSession` is gone. The converter keeps `chat.db`'s flat row as `ChatDbRowSchema`.
- Where: `packages/workspace/src/schemas/session/index.ts:29`, `lib/records/chat-records.ts` (`saveSession`)
- What: chat-only and task-only fields share one row; `saveSession`'s diff branch has no production caller since 2026-12-12 B. Risk only.

### F. A Files address roots at a word, so one folder has two addresses

- Status: fixed
- Where: [draft-context.ts:47](/apps/studio/src/client/components/window/draft-context.ts#L47), `send-context.ts:189`, `group-awareness.ts:120`
- Origin: `root=~` from the orchestrator's one tree (`bd3660fe3`).
- What: readers expand `~`, refuse it or pass it raw. Verified bug: a folder reached by double-clicking down from home gets no folder chip in a new chat over it, where the same folder from a favorite does; the agent's layout reports it as `~/...`.

### G. A draft's chosen project is a flag only this run knows

- Status: fixed
- Where: [drafts.ts:488](/apps/studio/src/shared/drafts.ts#L488) (`projectSource`)
- What: a vestige of project suggestions (removed `b354b0c2b`), never written to disk. Verified: a new chat left with only a picked project is kept, but after a relaunch the same draft is thrown away on close.

### H. Smaller leftovers

- Status: open
- What: `tabHolders` counts only child tasks as holding a tab (`chat-tabs.ts:121`, from `2426e2f3e`); `partitionDir` on every guest from the 1.x per-project browser (`09c365ea0`), always the one profile now; stored paths read across computers by two translators that disagree on Windows folder case (`resolve-workspace-file-path.ts`, `device-places.ts`); app accounts numbered as folder names (`unusedAppName`); `askWindow({ group: ChatId })` naming. Project ids from folder names is known and tracked in `docs/follow-ups/projects-mixed-version-duplicates.md`.
