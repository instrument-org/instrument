# Scattered kind rules

Reviewed: snapshot at `b8a372e4b9`

One shape over the whole tree: a decision about a closed set of kinds spread over several hand lists, switches with a `default` and name checks, so a new kind is missed without a word. The worked example is what a rollover keeps of each note, where a kind missing from the right list lost a chat its project's instructions. The [2026-12-12 review](2026-12-12-outgrown-structures.md) left duplicated lists alone; this one reads only for them. Four readers took an area each (the workspace's runtime, Studio main, the renderer, and files, models and the copier). The present-day misses in A to H were read again at the cited lines; none was run in the app. Past fixes named here are the same miss, repaired one place at a time.

## Findings

### A. A feedback report sends what an administrator command printed

- Status: fixed
- Where: [report-outline.ts](/packages/workspace/src/lib/report-outline.ts) (`NOTES_KEPT`, and `ask` records in `outlineRecord`)
- What: every command's output goes as its length, but `permissionAnswer` was on the list of notes kept whole, and its `run.output` is what the command printed.
- Note: the list is still untyped. A kind on neither list goes as lengths, so a miss there sends less, never more.

### B. A turn another chat started counts as the person's

- Status: fixed
- Where: [person-turn.ts](/packages/workspace/src/lib/chat/person-turn.ts)
- What: `window new` and `window restore` ask whether the person's own message is being answered. The check left out `fromChat` and not `startedFromChat`, which `KINDS` lists with `author: "any"`.
- Note: "who wrote this message" is still answered by hand in about six places, `typed-by-user.ts` and `message.ts` among them. One `writerOf(message)` read from `KINDS` would settle it; "does it count as conversation" is a second question some of them ask.

### C. What a tab may do is decided per screen kind in about ten places

- Status: fixed
- Where: `window/group-screen.ts`, `window/group-item.tsx` (`RELOADED_SCREENS`), `window/kept-screens.ts` (`DRAWN_AFRESH`), `window/screen-action.ts`, `window/closed-groups.ts` (`NOT_LISTED`), `window/built-in-pages.tsx`, [beside-chat.ts](/apps/studio/src/shared/window/beside-chat.ts) (`SETTINGS_LISTS`, `pageTypeOf`)
- What: each lists `Screen["kind"]` by hand. Five pages were never logged for `instrument activity`, and Scheduled chats was no list page; both misses are fixed, the shape is not. Earlier: `434aa53cfe`, `8c1f7c9c91`, `f84de71a9b`, `ff811f84a2`.
- Note: [screen-rules.ts](/apps/studio/src/shared/window/screen-rules.ts) has a row per kind with every column required, and each of these places reads its column. Names, and whether a file or a folder is up, still depend on the tab.

### D. A closed tab group carries a hand-picked part of what the group kept

- Status: open
- Where: [closed-tabs.ts](/apps/studio/src/shared/window/closed-tabs.ts) (`closedOwnOf`), `window/use-reopen-closed.ts`
- What: every field of `GroupOwn` is optional, so a new one is dropped on close until someone notices. `showsOnly` and `chatSide` are dropped today: the Projects group comes back as an ordinary group. Earlier: `334ec8604f`, `5d3aba29a3`, `e97e6955b4`, `2ce7d51bb6`.
- Note: a `Record<keyof GroupOwn, "kept" | "remade">` that the closing and the reopening both read. `TAB_LIFE_KEYS` in `tab-history.ts` is the pattern.

### E. What closes a card is a chain of exceptions

- Status: open
- Where: [ask-states.ts](/packages/workspace/src/lib/chat/ask-states.ts) (`isRepliedPast`, `isMovedPast`), `lib/chat/asks.ts`
- What: whether a typed message answers a card, closes it or leaves it up is worked out from its kind, what a permission is on, who asked and who waits. Earlier: `14d935e479` and `f875eaf3da` closed more kinds, and `6337445cf6` took one back. No miss found today.
- Note: a record keyed by kind, and by `on` for a permission. Held questions and a task's own asks depend on state and stay code.

### F. Office formats are listed five times and disagree

- Status: open
- Where: [kinds.ts](/packages/workspace/src/lib/document-text/kinds.ts), `lib/office-text/office-text.ts` (`EXTENSIONS`), [office.ts](/packages/workspace/src/lib/shell-commands/office.ts) (`RENDERS`), `lib/chat/handed-file-open.ts`, `apps/studio/src/shared/get-file-type.ts`
- What: reading a `.xlsm` with a picture in it tells the agent to run `office render` on it, which refuses `.xlsm`. `.docm`, `.pptm` and the templates do the same.
- Note: whether LibreOffice draws each macro format well has to be checked before `RENDERS` takes them.

### G. A file copy or an unzip is on neither list of work a restart cuts off

- Status: open
- Where: [quit.ts](/apps/studio/src/electron-main/lib/quit.ts) (`RunningWork`, `readRunningWork`), `lib/quit-reasons.ts`, `rpc/routes/files.ts`
- What: quitting asks nothing during a large paste in Files, and the automatic update restart does not wait for it. Earlier, one kind at a time: `2e1bb6ce30`, `ba22801f83`, `95aa4df55e`.
- Note: one registration per kind of work saying whether it asks on quit and whether it holds a restart.

### H. What a page keeps when its guest is replaced is chosen on each path

- Status: fixed
- Where: [manager.ts](/apps/studio/src/electron-main/browser-view/manager.ts) (`moveTarget`, `handOffGuest`, `reopenPage`), `browser-view/tab-sound.ts`
- What: history, sessionStorage, mute and scroll are each carried by some of discard, move, reopen and quit. `reopenPage` carries history and sessionStorage and not the mute, which is kept by the closed page's id. Earlier: `71c8659f02`, `a5c23327d4`, `a3267cc930`.

### I. Sign-in account kinds are listed by hand in eight readers

- Status: open
- Where: `packages/ai-gateway/src/lib/select-provider-configs.ts`, `packages/workspace/src/lib/model-access/`, `apps/studio/src/electron-main/lib/setup-account-answers.ts`
- What: risk only. Earlier: `29117af3bb` and `e66f9ab442`, each a rule that named one account and not the others.

## Tooling

`typescript/switch-exhaustiveness-check` no longer takes a `default` for an answer: a switch over a union names every member, and a disable comment says why where the list belongs to a library or the operating system. Turning it on meant reading all 185 switches outside tests that left a member out, and about twenty members had landed in a `default` by oversight. A hand-made `Set` of kinds is checked by nothing, whether or not its type names the union.

What found the last gap in the rollover's table was running the code before and after a refactor on the same random input, then changing one row at a time and expecting the comparison to fail: three rows changed nothing, because a second list still decided them.

## Not covered

Message cards, the prompt box, and the transcript's readers of data parts. Of the open letters of the two December reviews, Q, R, S, U, W, X and genesis D were read again and still stand.
