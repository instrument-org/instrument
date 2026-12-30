# When the beta-only workspace migrations can be deleted

**Status:** resolved 2026-12-20: every tester is past the release, and the beta-only migrations are deleted (see Result) · **Last checked:** 2026-12-20

## What we're waiting to learn

At launch, the app converts workspace layouts that only 2.0 betas ever wrote. No 1.x build wrote any of them, so once every beta workspace has launched a build that converts it, the code does nothing but cost launch time and maintenance. The question is when that point has passed.

The beta-only migrations:

- `chats-folder/` (except `folder-moves.ts`): empties `Chats/<name>/` and its `CHAT.md` into `Files/`, the records and the drafts.
- `app-folders-to-store.ts` (`moveAppFoldersToStore`): takes `Apps/<Name>/APP.md` and `.instrument/apps/<slug>/` into the apps store.
- The front matter takeovers `moveMemoryFrontMatterToStore` (`memory/store.ts`) and `moveProjectFrontMatterToStore` (`projects-move.ts`), which move what a memory file's or an `AGENTS.md`'s front matter recorded into the memory and projects stores, and the `Topics/` move in `projects-move.ts`.
- Their steps in `packages/workspace/src/lib/launch/upgrade-workspace.ts`.

These stay, whatever the answer:

- `chats-folder/folder-moves.ts` and the `chatfoldermoves` store. Records are append-only and are never rewritten, so a `workspace:/Chats/...` path in an old chat is found through these moves for as long as that chat exists (`resolve-workspace-file-path.ts`).
- The 1.x path: `migrate-workspace-layout.ts` (the top-level `tasks/`) and `legacy-outputs.ts`. A 1.x user can upgrade at any time.

One thing to remove at the same time: what `split-chat-records.ts` set aside, each old task's own records (`task.db`, logs, screenshots) under `.instrument/.pre-chats/chat-task-records/`. Each of those tasks is already a session in its chat's records, so the copy is never read, and on a workspace used through the betas it is hundreds of megabytes and thousands of files that a cloud drive syncs to every computer. The split itself stays, since the 1.x path runs it, so the step to add removes a `chat-task-records/` folder only once it is older than the check's four weeks, which a 1.x upgrade's fresh one is not.

## The signal

- Problem reports and launch logs from beta testers show only versions at or after the first release that carries these migrations, and none of them reports a leftover `Chats/`, `Apps/` or `Topics/` folder, or front matter left in `AGENTS.md` or a memory file.
- Any report from a build older than that release means a workspace may still be waiting for its conversion.

## Where to look

The version on each recent problem report (the reports CLI in the `internal` reference), and the `upgrade.moveChatFoldersToFiles` and `upgrade.moveAppFoldersToStore` boot steps in a tester's launch log, which report what they moved.

## What each answer means

- **Every tester is past the release:** delete the beta-only migrations listed above, their tests and their launch steps, add the launch step that removes an old `.pre-chats/chat-task-records/`, keep the pieces listed as staying, and update `docs/architecture/synced-stores.md`, `chat-records.md` and `system-overview.md`, which describe the takeovers.
- **Someone is still on an older build:** move the date, and ask them to update.

## Result

Checked 2026-12-20 against the problem reports database.

- The migrations first shipped in 2.0.10-beta.0, and 2.0.10 was released as stable on 2026-11-20, so a build that runs them had been the newest release for four weeks.
- Zero problem reports from a 2.x build older than 2.0.10-beta.0 since 2026-11-18, so no tester's workspace is still waiting for its conversion.

The commit that closes this follow-up deletes the `Chats/` sweep (`chats-folder/` but `folder-moves.ts`, along with the machine folder's `chat-folders.json` and `chat-folder-moves.json`, which only the sweep used), `app-folders-to-store.ts`, `moveMemoryFrontMatterToStore`, `moveProjectFrontMatterToStore` and `moveTopicsToProjects`, with their tests and launch steps. `folder-moves.ts`, the `chatfoldermoves` store and the 1.x path stay.

The code had moved since this was written: since 2026-12-08 the copier moves `.instrument/.pre-chats/` into the machine folder's `1.x-upgrade-leftovers/`, so `chat-task-records/` was already out of the synced folder on most computers. The copier now removes it in both places, before that move, once its folder is four weeks old by its creation time (`removeOldTaskRecords` in `upgrade-leftovers.ts`), so a fresh one from a 1.x upgrade stays.

The 1.x path and the converters from the betas' stores have been removed since, so a build after 3.1.17 converts no workspace from before 2.0 ([system-overview.md](../architecture/system-overview.md#a-folder-from-before-20)). `folder-moves.ts`, the `chatfoldermoves` store and the removal of old `chat-task-records/` stay.
