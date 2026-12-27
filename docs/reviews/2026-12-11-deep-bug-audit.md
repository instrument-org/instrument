# Deep bug audit across workspace, AI gateway, and Studio

Reviewed: snapshot at `19646849e`

A whole-repo bug audit aimed at high-impact, real defects across seven areas: sandbox and containment, chat records and copier sync, agent runtime and XState machines, AI gateway and shared utilities, Electron main process, in-app browser and page editor, and Studio's client UI. Calibration is `REVIEW.md` and [`docs/architecture/threat-model.md`](/docs/architecture/threat-model.md). Every finding below was traced statically against the cited lines at `19646849e` (nothing was run in the packaged app, on Windows, or on Linux).

## Triage notes

Added after a second reader spot-checked D, I, J, L, M, O, W, AF and AH against the code (all described accurately). Check each before fixing; nothing here was run.

- **N, X, Y, Z, AA: reproduce before fixing.** Data-loss races traced statically are the likeliest to be wrong; each fix should land with a test that fails without it.
- **P, R, U, V: check in the running app.**
- **AB, AE, AG, AI, AK, AL, T: plausible small fixes.** Confirm each against the cited lines; take the obvious ones. AC's remaining `postToken` timeout belongs here too.

## Findings

### D. `rulesFs` checks only top-level operands on `cp`, `mv`, and `rm`, letting `just-bash` builtins bypass nested `passwords`, `appData`, and `Not allowed` rules

- Status: fixed `dfca92b7a`, `6fb5606a3`, `b30a84fdd`
- Impact: critical (threat model lines 1-4; zero-grant credential exfiltration and workspace record deletion on all OSes)
- Fix size: medium
- Where: [rules-fs.ts:406-414](/packages/workspace/src/lib/permissions/rules-fs.ts#L406-L414), [rules-fs.ts:495-519](/packages/workspace/src/lib/permissions/rules-fs.ts#L495-L519), [workspace-fs-layout.ts:251-321](/packages/workspace/src/lib/workspace-fs-layout.ts#L251-L321)
- What: `~` is mounted as one `ReadWriteFs` wrapped in `rulesFs`, and `cp`/`mv`/`rm` execute in the unsandboxed Node worker. `rulesFs` checks only the top-level operand paths and delegates straight to `ReadWriteFs`, which walks, renames, and deletes children directly on host disk without re-entering `rulesFs`. With zero grants, `cp -r ~/.docker $INSTRUMENT_WORK/out` (or `~/.cargo`, `~/.m2`, `~/.gradle`, `~/.config`, `~/Instrument`) passes `check(parent, "read")` and copies restricted `passwords`/`appData` descendants out; `mv` or `rm -rf` on an allowed parent relocates or deletes restricted children (`~/Instrument/.instrument`, `Not allowed` subfolders, Windows `Documents/PowerShell` startup profiles).
- Fix: refuse directory-level `mv`/`rm` when any non-`allow` rule lies under `hostPath`, and walk `cp`/`rm` recursively through `rulesFs` whenever restricted descendants exist under `src` or `dest`.
- Verification: traced statically.
- Note: confirmed live, by a probe over the real rules and layout: the `rm`/`mv` half took a picked-folder workspace's `.instrument/`. Fixed for `rm` and `mv`, then `cp -r` in `b30a84fdd`: a copy of a folder with a kept file or folder inside is refused whole.

### E. Symlink bypass in `projects` capability (`folderGate`) silently grants full sandbox access to restricted directories and allows unsandboxed `AGENTS.md` writes

- Status: fixed `9595742f5`
- Impact: critical (threat model lines 1-2; zero-grant bypass of `Ask first`, `passwords`, and `Not allowed` folder rules on all OSes)
- Fix size: small
- Where: [projects.ts:288-360](/packages/workspace/src/lib/capabilities/projects.ts#L288-L360), [chat/projects.ts:756-821](/packages/workspace/src/lib/chat/projects.ts#L756-L821), [chats.ts:519-562](/packages/workspace/src/lib/capabilities/chats.ts#L519-L562)
- What: `namedFolderPath` resolves lexically only (`path.resolve`), `folderMissing` follows symlinks (`fs.stat`), and `folderAsk` checks `reachOf(rules, hostPath, "write")` on the unresolved symlink path inside `$INSTRUMENT_WORK` (`allow`). Creating `$INSTRUMENT_WORK/link -> ~/.ssh` (or `~/Desktop` or a `Not allowed` folder) and calling `instrument projects create tmp --folder ./link` writes `AGENTS.md` unsandboxed through the symlink and stores the symlink in `project-folders.json`. Calling `instrument chats project tmp <chatId>` then causes `chatRules` to emit a `source: "grant"` rule (outranking `folder` and `place` rules), and Seatbelt/bwrap/MXC resolve the symlink target as read-write.
- Fix: canonicalize `hostPath` (`canonicalizeThroughMissing` / `fs.promises.realpath`) in `namedFolderPath` and `folderGate` before calling `folderAsk` and before storing in `project-folders.json`, and apply `leadsInside` before `writeInstructionsFile`.
- Verification: confirmed live by a probe over `createLocalBashEnv`, `chatReach`, and `seatbeltProfile`.
- Note: `$INSTRUMENT_WORK` itself is not in `chatReach` rules (so a symlink directly inside `$INSTRUMENT_WORK` raises a card), but a symlink inside any folder the chat reaches to write (a granted folder, a project folder, or the default `~/Instrument` workspace) passes `folderGate` with exit 0, writes `AGENTS.md` into the `Not allowed` target directory, and after `instrument chats project` causes `seatbeltProfile` to emit `(allow file-read* file-write* network-outbound (subpath "<real target>"))` after the `(deny ...)` rule (last-match-wins, granting full native read/write access to the `Not allowed` folder).
- Note: fixed by asking the rules of where the named folder leads as well as of the path named, as `rulesFs` does; the project keeps the path as named.

### I. `getErrorAction` short-circuits on `x-should-retry: false` before `refusedMedia` and `context-overflow`, disabling automatic recovery on Anthropic and OpenAI

- Status: fixed `a3d57cfec`
- Impact: high (automatic context-overflow rollover and refused-media stripping are dead code on Anthropic and OpenAI)
- Fix size: tiny
- Where: [get-error-action.ts:83-85](/packages/workspace/src/lib/get-error-action.ts#L83-L85), [get-error-action.ts:110-128](/packages/workspace/src/lib/get-error-action.ts#L110-L128), [llm-request.ts:1197-1210](/packages/workspace/src/logic/llm-request.ts#L1197-L1210)
- What: on HTTP 400/413 context-length and bad-image errors, both Anthropic and OpenAI send `x-should-retry: false`, which `llm-request.ts` stores as `error.shouldRetry = false`. `getErrorAction` checks `if (error.kind === "api-call" && error.shouldRetry === false) return { type: "stop" }` on line 83 before checking `message.metadata.refusedMedia?.length` (line 110) and `classification === "context-overflow"` (line 126). Unlike blind retries, both of those mutate the next request (stripping bad media or rolling over the context window). Unit tests omitted `shouldRetry: false`.
- Fix: move the `refusedMedia` and `context-overflow` checks above `error.shouldRetry === false` in `get-error-action.ts`, and add `shouldRetry: false` test cases to `get-error-action.test.ts`.
- Verification: traced statically.

### J. `syncFile()` opens copied temp files with `"r+"`, permanently breaking sync for read-only attachments and `.git/` folders

- Status: fixed `8af38b136`, `c3ea17614`
- Impact: high (permanent sync failure on all OSes for any read-only attachment or attached git repo; leaked `.tmp` files on Windows)
- Fix size: tiny
- Where: [records-copy.ts:2760-2767](/packages/workspace/src/lib/local-records/records-copy.ts#L2760-L2767), [records-copy.ts:2407-2416](/packages/workspace/src/lib/local-records/records-copy.ts#L2407-L2416), [records-copy.ts:2781-2801](/packages/workspace/src/lib/local-records/records-copy.ts#L2781-L2801)
- What: `copyFile(src, temp, COPYFILE_FICLONE)` preserves source permissions (`0444` on `.git/objects/*` or Finder-locked/read-only files). `syncFile(temp)` then calls `fs.promises.open(file, "r+")`, which fails with `EACCES` on macOS/Linux and `EPERM` on Windows (where `rm(temp)` in `finally` also fails with `EPERM`, leaking temp files). The attachment fails every 30-second pass, never syncs to other devices, flags the chat broken in Settings > Storage, and blocks `putBackGroup`.
- Fix: clear read-only / ensure owner-write permission (`chmod(temp, mode | 0o200)`) on `temp` right after `copyFile` (or open `"r"` on POSIX).
- Verification: traced statically.
- Note: fixed by opening for read on POSIX and clearing read-only on Windows before the flush, not by changing the copy's mode.

### K. Sequence-number (`seq`) reuse after trailing unknown newer-build records permanently drops older-build records on newer builds

- Status: fixed `9329c2c70`
- Impact: high (silent permanent data loss across mixed builds; breaks the documented forward/backward format-evolution invariant)
- Fix size: small
- Where: [read-records.ts:85-121](/packages/workspace/src/lib/records/read-records.ts#L85-L121), [open-log.ts:129-143](/packages/workspace/src/lib/records/open-log.ts#L129-L143), [open-log.ts:186-211](/packages/workspace/src/lib/records/open-log.ts#L186-L211), [synced-store.ts:169-175](/packages/workspace/src/lib/synced-store/synced-store.ts#L169-L175)
- What: `readLines` skips lines where `parse` returns `undefined` without advancing `lastSeq`. `openSettingsFile`, `readOwnLog` (which ignores `cursor.lastSeq`), and `openSyncedStore` seed `RecordWriter` from that `lastSeq`. When this device's file ends with N records of a newer build's record type or setting field and an older build appends to it, `RecordWriter` reuses those N `seq` values. Any newer build parses the earlier records, advances `lastSeq`, and silently drops the older build's N subsequent records (`record.seq <= lastSeq`).
- Fix: extract valid non-negative integer `seq` values from skipped JSON lines in `readLines` as `maxSeq` (and take `Math.max(..., cursor?.lastSeq ?? -1)` in `readOwnLog`), and pass `maxSeq` to `RecordWriter`.
- Verification: traced statically.
- Note: fixed on the writing side only: every writer appends from the highest seq on any line, while what a read takes is unchanged, so a file that already reused a seq reads as before.

### L. `sessionMachine` does not hold `queuedMessages` on `instrument task stop` (`by: "agent"`) or app quit (`by: "app"`), causing stopped tasks to immediately restart

- Status: fixed `ddc715630`
- Impact: high (stopped child tasks launch unauthorized turns, burn tokens, mutate files, time out `task stop`, and start new LLM turns during quit)
- Fix size: tiny
- Where: [session.ts:120-124](/packages/workspace/src/machines/session.ts#L120-L124), [session.ts:467-486](/packages/workspace/src/machines/session.ts#L467-L486), [session.ts:512-516](/packages/workspace/src/machines/session.ts#L512-L516), [session.ts:535-537](/packages/workspace/src/machines/session.ts#L535-L537)
- What: `holdQueuedOnPersonsStop` checks `event.notice?.by === "person"`, leaving `queuedMessages` unheld for `by: "agent"` (`instrument task stop`) and `by: "app"` (app quit). Because steered messages stay in `queuedMessages` until `agent.consumedSteer`, stopping a task with a pending steer finishes `Agent.Stopping` and immediately transitions through `ProcessingQueuedMessages` into a brand-new `Agent` turn, whose completion then carries the stale `stopNotice` and discards its result.
- Fix: hold queued messages and clear `runRequested` on every `stop` where `event.reason !== "superseded"` (or `event.notice !== undefined`).
- Verification: traced statically and checked commit history (`8be8ce8ab`, `d81e9b77b`).
- Note: `8be8ce8ab` only distinguished person-stop from `superseded` (`Commits-to: only the person's Stop of a running turn holds its queue; a superseding stop never does`), before `d81e9b77b` unified `by: "person" | "agent" | "app"`. Leaving `agent` (`instrument task stop`) and `app` (quit) unheld appears to be an oversight rather than deliberate.
- Note (second reader): not plainly an oversight. `8be8ce8ab` already had `by: "chat"` and `"app"` stops when it held only on `"user"`, and its body says any other stop leaves the queue to run. It reasoned only about a superseding stop, though, so the owner decides whether a task the agent stops should hold its pending steer.

### M. `sessionMachine` never clears `context.stopNotice` when starting a new turn, poisoning `session.done` for the actor's lifetime

- Status: fixed `6dd528faf`
- Impact: high (silently drops parent task wakes, unread marks, completion notifications, work summaries, auto-opened files, and background-job wakes)
- Fix size: tiny
- Where: [session.ts:104-110](/packages/workspace/src/machines/session.ts#L104-L110), [session.ts:126-145](/packages/workspace/src/machines/session.ts#L126-L145), [session.ts:554-558](/packages/workspace/src/machines/session.ts#L554-L558)
- What: if a new message arrives during `Agent.Stopping` (up to 5s), Turn 2 spawns on the same `sessionMachine` actor without resetting `stopNotice: undefined`. When Turn 2 later finishes normally, `Done` publishes `session.done` carrying Turn 1's `stopNotice`, causing `wake.ts` to drop parent wakes and `chats.ts`/`job-wake.ts`/`work-summary.ts` to treat the completed turn as user-stopped.
- Fix: clear `stopNotice: undefined` in `spawnAgentMachine`.
- Verification: traced statically.

### N. `agentMachine` wipes newly arrived steering messages in `SavingSteeringMessages.onDone`, and stale active `agentRef` drops queued messages on `interrupt` or model switch

- Status: fixed
- Impact: high (duplicate turns, API prefill errors, or silently ignored user messages)
- Fix size: small
- Where: [agent.ts:1010-1035](/packages/workspace/src/machines/agent.ts#L1010-L1035), [session.ts:361-397](/packages/workspace/src/machines/session.ts#L361-L397), [session.ts:450-466](/packages/workspace/src/machines/session.ts#L450-L466)
- What: two linked steering/lifecycle races. First, if message `M2` arrives while `saveSteeringMessages` is writing `M1`, `onDone` notifies `sessionMachine` only of `[M1.id]` and resets `steeringMessages: []`, erasing `M2` from `agentMachine` while leaving it in `sessionMachine.queuedMessages` (so Turn 1 reads `M2` from disk and answers it, then `sessionMachine` spawns a duplicate Turn 2). Second, `agentMachine`'s `Done` is non-final (`status === "active"`) and `Agent.on["agent.done"]` leaves `context.agentRef` set; an `interrupt` or model-switch message arriving during `SavingMessageAndSpawningAgent` raises `superseded` stop into root `stop`, which runs `holdQueued` and silently drops all queued messages unanswered.
- Fix: filter only `event.output` ids out of `steeringMessages`/`savedSteerIds` and route `SavingSteeringMessages.onDone` back to `MaybeSteering`; stop and clear `agentRef` on `agent.done` and do not hold queued messages on `reason === "superseded"` in root `stop`.
- Verification: traced statically.
- Note: both halves reproduced by a test. The agent writes what arrived while it wrote the others before its next request, and the session stops the agent when its turn ends, so a message sent before the next turn starts is queued for that turn.

### O. `AIGatewayModelURI.parseURIParts` truncates `canonicalId` at the first `/`, breaking `org/model` providers

- Status: fixed `b0edf0514`
- Impact: high (cross-machine routing, model replacement, and fallback naming fail for every `org/model` ID on Together, DeepInfra, HuggingFace, Novita, and OpenAI-compatible providers)
- Fix size: tiny
- Where: [model-uri.ts:82-96](/packages/ai-gateway/src/schemas/model-uri.ts#L82-L96), [openai-compatible.ts:101-103](/packages/ai-gateway/src/lib/fetch-models/openai-compatible.ts#L101-L103), [route-model.ts:91-131](/packages/ai-gateway/src/lib/route-model.ts#L91-L131)
- What: `parseURIParts` splits `pathPart` via `const [author, canonicalId] = pathPart.split("/")`, silently dropping everything after the second `/`. For `together/meta-llama/Llama-3.3-70B-Instruct-Turbo?...`, `canonicalId` becomes `"meta-llama"`, so `routeModel` never matches listed models, `routeKeyOf` collides every model from the same org, and `modelNameFromURI` displays `"meta-llama"`.
- Fix: split `pathPart` on the first `/` (`indexOf("/")`, `slice(0, idx)` and `slice(idx + 1)`).
- Verification: traced statically across `CanonicalIdSchema`, `fromModel`, and `parseURIParts`.
- Note: `CanonicalIdSchema` is `z.string().brand(...)` (permits `/`), and `fromModel` builds `${author}/${canonicalId}?...` which passes `Schema.parse`, so chats already store full `org/model` URIs on disk; only `parseURIParts` truncates on read back, so fixing it requires no migration.

### P. `page-editor` `rangeFromDisk` buffers entire files into main-process RAM on `Range: bytes=0-` across all tabs while any tab is in Edit mode

- Status: fixed by removing the page editor
- Impact: high (main-process OOM crash on local `<video>`/`<audio>` playback while any edit session is open, plus destroyed-`WebContents` crash on edit boot)
- Fix size: small
- Where: `sessions.ts:82-125`, `sessions.ts:246-301`, `sessions.ts:386-398`
- What: entering Page Edit registers `guestSession.protocol.handle("file", ...)` for the entire browser session, routing all `file://` requests in all tabs through `fromDisk`. For Chromium's standard open-ended `Range: bytes=0-` on media elements, `rangeFromDisk` allocates `new Uint8Array(end - start + 1)` and reads the whole file into main-process RAM in one shot (and calls `fileURLToPath` outside `try/catch`). Separately, `loadEditablePage` and `followPageEdits` access `guest.contents` after async awaits without re-checking `isDestroyed()`.
- Fix: stream range responses with `fs.createReadStream(hostPath, { start, end })` via `Readable.toWeb`, guard `fileURLToPath` and `stat.isFile()`, and re-check `!guest.contents.isDestroyed()` after every `await`.
- Verification: traced statically.

### Q. Uncaught `DOMException: WrongDocumentError` in `ChatFind` crashes the chat tab when `FarRows` boxes a turn

- Status: not a defect
- Impact: high (uncaught React crash of the chat tab during normal Cmd+F scrolling in long chats)
- Fix size: small
- Where: [chat-find.tsx:514-544](/apps/studio/src/client/components/task/chat-find.tsx#L514-L544), [chat-find.tsx:607-638](/apps/studio/src/client/components/task/chat-find.tsx#L607-L638)
- What: `ChatFind` pins only `currentTurn`, so other turns with matches can be boxed by `FarRows` while scrolling. `MessageScrollerItem` unmounts those turns (detaching their `Text` nodes) in the same React commit that `ChatFind`'s `useLayoutEffect` runs `boxedMatches` (before `MutationObserver`'s `requestAnimationFrame` rebuilds `ranges`). `ranges[middle]?.comparePoint(row, 0)` compares a detached range against a connected `row`, throwing uncaught `WrongDocumentError` with no inner error boundary. `keptPlace` (line 612) and `pickAfterLoad` (line 635) have the same missing `isConnected` check.
- Fix: filter out ranges where `!range.startContainer.isConnected` before calling `comparePoint` or `compareBoundaryPoints`.
- Verification: traced statically.
- Note: a `Range` is live: removing its nodes moves its boundaries to the removed node's parent, which stays in the document, so `comparePoint` against a connected row does not throw `WrongDocumentError`.

### R. Adopted popup `WebContentsView` tabs leak processes on close/handoff, orphan overlays, crash on Electron 41+ destroy, and break permissions and agent keyboard input

- Status: fixed. The agent keyboard focus half is gone: `guestHoldsKeyboardFocus` went with `typeWithoutFocus` (41247ec074). Full screen in a popup tab is checked in a window held off screen, where the page fills the window and goes back to its slot, and not yet with macOS taking the window full screen around it.
- Impact: high (leaked native views/processes, cross-window overlay corruption, RPC crash, broken OAuth/meeting app handoffs and agent typing in popup tabs)
- Fix size: small-medium
- Where: [manager.ts:1447-1471](/apps/studio/src/electron-main/browser-view/manager.ts#L1447-L1471), [manager.ts:1557-1567](/apps/studio/src/electron-main/browser-view/manager.ts#L1557-L1567), [manager.ts:1830-1846](/apps/studio/src/electron-main/browser-view/manager.ts#L1830-L1846), [manager.ts:2549-2586](/apps/studio/src/electron-main/browser-view/manager.ts#L2549-L2586), [dispatch-command.ts:1211-1235](/apps/studio/src/electron-main/browser-view/dispatch-command.ts#L1211-L1235), [guest-session.ts:100-103](/apps/studio/src/electron-main/browser-view/guest-session.ts#L100-L103)
- What: `adoptPopup` captures the original `window` in its disposer without checking `isDestroyed()` or updating on `movePopup`, so closing the old window after Merge All Windows or tab drag makes `removeChildView` throw and skips `popup.close()`; `host.once("destroyed")` only cleans `entry.spare`, leaking popup `WebContentsView`s permanently on window close; `movePopup` leaves `popupOverlays` attached to the old window; `placePopup` dereferences `view.webContents.isDestroyed()` without optional chaining (crashes when `webContents` becomes `undefined` on destroy); and because `WebContentsView` has `hostWebContents === null` and `role === "popup"`, `guestHoldsKeyboardFocus` always fails after 1s and all permission policies (external app links, mic/cam, screen share, fullscreen) silently refuse popup tabs.
- Fix: resolve the current host window dynamically in the disposer with `try/finally` around `popup.close()`, destroy popup entries on host close, move/close `popupOverlays` in `movePopup`, guard `view.webContents?.isDestroyed()`, and treat bound popup entries as tab guests in focus and permission policies.
- Verification: traced statically.
- Note: `4efc6ad4f` (`closePagesOfWindow`) mitigates normal window-close popup leaks when the page closes within `PAGE_CLOSE_MS`; the stale `window` closure in `adoptPopup`'s disposer, `host.once("destroyed")`, `movePopup` overlays, `placePopup` optional chaining, and popup focus/permissions are still open as of `732bd9318`.
- Decision (2026-12-23): refusing popup tabs was an oversight, not a policy to keep. A popup shown as a tab gets the microphone, camera, screen sharing, full screen and links to other apps under the rules any tab has: shown, in the focused window, just used by the person. One left a window of its own stays refused. The policy tests that refuse every popup (`media-capture-policy.test.ts`, `full-screen-policy.test.ts`) and `docs/architecture/in-app-browser.md` change with it.
- What the permission fix needs: checking `role` is half of it. `guest-session.ts`, `page-capture.ts` and `external-app-prompt.ts` find the window through `hostWebContents`, which a popup lacks, so the window has to come from its entry. Check full screen in the running app, since the view has to fill the window and go back to its slot after.

### S. `streamOpenRouterImage` never cancels its `ReadableStream` reader on early return, leaking `HostedLimiter` concurrency slots

- Status: fixed `ee02fe050`
- Impact: high (repeated failed/refused hosted image generations can exhaust the 8-slot `HostedLimiter` and stall all hosted AI requests)
- Fix size: tiny
- Where: [stream-image.ts:155-216](/packages/ai-gateway/src/lib/stream-image.ts#L155-L216), [generate-images.ts:430-447](/packages/workspace/src/lib/generate-images.ts#L430-L447)
- What: when an SSE `error` or `refused` event arrives, `generate-images.ts` returns immediately out of the `for await` loop without aborting `args.signal`. `streamOpenRouterImage` lacks `try / finally` calling `events.cancel()`, so the HTTP response to the local gateway stays unread and `releaseWhenBodyEnds` never releases the `HostedLimiter` slot.
- Fix: wrap the read loop in `try { ... } finally { await events.cancel().catch(() => {}); }`.
- Verification: traced statically.

### T. `claude-account` `streamStep` ignores aborts and cancels before `running` is assigned, spawning orphaned CLI processes and deleting resume records

- Status: fixed
- Impact: high (wasted Claude subscription usage, orphaned CLI processes, deleted resume transcripts, and concurrent stream corruption)
- Fix size: small
- Where: [language-model.ts:238-364](/packages/ai-gateway/src/lib/providers/claude-account/language-model.ts#L238-L364)
- What: `cancel()` and `onAbort()` only execute `running?.close()`, while `running` stays `undefined` across `await Promise.all([sweepOnce, loadAgentSdk])` and `await planStep(...)` (which awaits prior CLI exit). An abort or stream cancel during startup is silently dropped, after which `start()` deletes the slot's resume record/transcript, spawns an unguarded CLI subprocess, and can race a follow-up turn on the same `ClaudeCodeSession`.
- Fix: track `canceled = false` in `cancel()`, check `canceled || options.abortSignal?.aborted` before `planStep`, record deletion, and `startOn()`, and guard `controller` calls when canceled.
- Verification: traced statically.

### U. Multi-window packaged launch stalls `restoreAppWindows` on `ready-to-show`, breaking front-window restoration and stranding `comingToFront`

- Status: fixed, with no test of `restoreAppWindows`. The stall was narrower than described: Electron 46 sends `ready-to-show` for each page a window loads, so the early window sends it again for the app's own page. A launch of three windows held off screen, early window included, put the right one first with the old count and the new. The old count still stalled where a window closed before it came up, and on Linux, where the event may never come. Which window has the focus on screen is not yet checked.
- Impact: high (background windows steal focus on every multi-window packaged launch; `comingToFront` remains stuck until `front` closes)
- Fix size: small
- Where: [app-window.ts:739-788](/apps/studio/src/electron-main/windows/app-window.ts#L739-L788), [early-window.ts:58-86](/apps/studio/src/electron-main/windows/early-window.ts#L58-L86)
- What: packaged launches create `front` via `showEarlyWindow()`, which already fired Electron's one-time `ready-to-show` on the inline launch page. `restoreAppWindows` sets `waiting = windows.length` and waits for `window.once("ready-to-show", onUp)` on every window including `front`. `waiting` never reaches `0`, so `front.moveTop()`/`front.focus()` never run and `comingToFront` stays non-null (also happens on Linux Wayland or when a restoring window closes early).
- Fix: drive `onUp` from `createAppWindow`'s `onScreen` callback (or exclude `early` windows) and decrement on `closed`.
- Verification: traced statically.

### V. Clicking "Restart to Update" while `idle-restart` has an automatic check or superseding download in flight silently cancels the user's update

- Status: fixed
- Impact: high (user's explicit update click silently resets with no install and no feedback)
- Fix size: small
- Where: [create-app-updater.ts:584-650](/apps/studio/src/electron-main/lib/create-app-updater.ts#L584-L650), [create-app-updater.ts:796-822](/apps/studio/src/electron-main/lib/create-app-updater.ts#L796-L822), [idle-restart.ts:157-206](/apps/studio/src/electron-main/lib/idle-restart.ts#L157-L206)
- What: `quitAndInstall()` deduplicates into an in-flight automatic `installRequest` without promoting `mode` to manual. When the feed check or superseding download finishes, `quiet` is still `true`, so `idle-restart`'s `confirm()` sees the app is now focused, cancels the restart, and the UI resets the button with no toast.
- Fix: set a mutable `promotedToManual` flag when a manual caller joins `installRequest`, using `confirmQuit()` and `notifyUser: true` at lines 637 and 644.
- Verification: reproduced by a test.
- Note: a click that joins an automatic install makes it the person's from its next step; a click that lands while the automatic last look is out gets the quit prompt when that look declines.

### W. `ChatRecords.setting()` does not clamp `at` above the replaced setting's timestamp, freezing chat settings under multi-device clock skew

- Status: fixed `a0cf4eea9`
- Impact: high for multi-device users (archive, star, read/unread, rename, project, and model changes flash and snap back until wall-clock catches up)
- Fix size: tiny
- Where: [chat-records.ts:915-955](/packages/workspace/src/lib/records/chat-records.ts#L915-L955)
- What: unlike `synced-record.ts` (which clamps `Math.max(now, current.at.getTime() + 1)`), `ChatRecords.setting()` reads `current` yet stamps `at: this.#now()`. When another device's clock is ahead, newly written local settings sort older than `current` in `fold.#addSetting` and revert as soon as `unhold` runs.
- Fix: compute `at = new Date(Math.max(this.#now().getTime(), current ? current.at.getTime() + 1 : 0))`.
- Verification: traced statically.

### X. `mergeFile` appends lower-`seq` JSONL lines onto chat logs and settings files (losing merged records), and `putBackChat` mutates files under a live `ChatRecords`

- Status: fixed for `mergeFile`; `putBackChat` still moves a chat's files under a `ChatRecords` that has it open
- Impact: high (permanent silent loss of chat settings/log records on Put Back and remote-removal conflict merges, plus stale in-memory fold)
- Fix size: medium
- Where: [records-copy.ts:2833-2852](/packages/workspace/src/lib/local-records/records-copy.ts#L2833-L2852), [trash-chat.ts:215-267](/packages/workspace/src/lib/trash-chat.ts#L215-L267)
- What: `mergeFile` appends missing lines from diverged files directly onto `to` instead of creating a `-aside-<time>.jsonl` conflict copy for `diverged: "set-aside"` kinds. Appended lower-`seq` lines are permanently skipped by `readLines` (`record.seq <= lastSeq`). In addition, `putBackChat` renames and merges files on disk without calling `writingChatRecords()?.refuse(id)` first.
- Fix: place non-prefix diverged `set-aside` files as sibling conflict copies in `mergeFile` (matching `#diverged`), and wrap `putBackChat` in `writingChatRecords()?.refuse(id)`.
- Verification: the `mergeFile` half reproduced by a test, through a chat another device trashed and put back.
- Note: a merge still appends lines whose `seq` is above every one in the file, as a writer that had not heard of a trash writes them; only lines a read would skip go beside it as a copy, for kinds that set aside, and that copy is sent to the workspace folder with the rest.

### Y. `RecordsCopy.#takeInOwnWhole` stamps a concurrent local write's hash as already sent after `placeNew` loses an `EEXIST` race

- Status: fixed
- Impact: medium-high (permanent split-brain for `tab-groups.json`, `chat-list.json`, `status.json`, `state.<device>.json`, or handoff notes until rewritten)
- Fix size: tiny
- Where: [records-copy.ts:1745-1778](/packages/workspace/src/lib/local-records/records-copy.ts#L1745-L1778), [records-copy.ts:2781-2801](/packages/workspace/src/lib/local-records/records-copy.ts#L2781-L2801)
- What: `placeNew` swallows `EEXIST` when main wrote `B_new` concurrently with seeding `B_old` from the workspace folder, but `#takeInOwnWhole` unconditionally reads `localPath(file)` (`B_new`) and records `wholeHash(B_new)` in `#positions` plus `B_old`'s mtime in `#takenIn`. `#sendWhole` then sees `B_new` as already sent and skips syncing it.
- Fix: return `boolean` from `placeNew` (`false` on `EEXIST`) and call `this.wrote(file)` instead of updating `#positions`/`#takenIn`.
- Verification: reproduced by a test.

### Z. `ChatRecords.catchUp()` refold overwrites `chat.fold` without coordinating with in-flight own writes

- Status: fixed `2c75e68484`
- Impact: medium-high (just-committed messages/parts vanish from UI and model history; new task sessions throw `Chat <id> has no session <id>`)
- Fix size: small
- Where: [chat-records.ts:469-511](/packages/workspace/src/lib/records/chat-records.ts#L469-L511)
- What: when another device's file shrinks, `catchUp` reads all files asynchronously and assigns `chat.fold = fold` without serializing against `chat.writes` or catching up open `chat.logs`/`chat.settings`. Own writes or new sessions committed during the `fs.readFile` loop are reverted in memory once `unhold()` runs.
- Fix: before/after swapping `chat.fold = fold`, catch up every open `FileState` in `chat.logs` and `chat.settings` against `fold`.
- Verification: reproduced by a test.
- Note: a fold made again takes in what the one it replaces was handed meanwhile before it takes its place.

### AA. `RecordsCopy` multi-process race in `rewriteOwnFile` vs `#send` resurrects cleared activity, and `grownInto` misses equal/larger remote file replacements

- Status: fixed
- Impact: medium-high (deleted activity items reappear; remote file replacements with `size >= offset` are missed or sliced mid-JSON line)
- Fix size: small
- Where: [records-copy.ts:2189-2231](/packages/workspace/src/lib/local-records/records-copy.ts#L2189-L2231), [records-copy.ts:2501-2527](/packages/workspace/src/lib/local-records/records-copy.ts#L2501-L2527), [chat-records.ts:1946-1984](/packages/workspace/src/lib/records/chat-records.ts#L1946-L1984), [arrivals.ts:326-331](/packages/workspace/src/lib/records/arrivals.ts#L326-L331)
- What: `#send` unconditionally deletes `.cleared` after awaiting `replaceFile`, deleting a second `rewriteOwnFile`'s `.cleared` note so the next pass merges deleted activity lines back in. Separately, `grownInto` and `RecordArrivals.#lookAt` only trigger a refold when `size < start`, missing `#takeInOther` atomic replacements of equal/larger size and seeking into the middle of a JSON line.
- Fix: unlink only the specific `.cleared` snapshot consumed when `local` has not changed; track `tailHash` (or `ino`) in `ChatFold` and `RecordArrivals` as `SyncedFold` already does.
- Verification: both halves reproduced by a test. The cleared note is dropped only at the length it was read at; one more clear between that check and the drop, a moment apart in two processes, would still be missed.
- Note: the fold keeps the last bytes it read of each file and compares them, and arrivals compare inodes.

### AB. Windows path and port bugs: `fileLinkOf` leading `/`, `files.rename` allowing `\`, `listenWithPortFallback` failing on `EACCES`, and lowercase drive letters breaking crash fingerprinting

- Status: fixed
- Impact: high on Windows (broken `instrument://file/` links/bookmarks and `~` expansion in `onlyFileOfFilesLink`; directory escape on rename; startup failure on Hyper-V/WSL2 excluded ports; broken stack `inApp` classification)
- Fix size: tiny-small
- Where: [instrument-link.ts:127-177](/packages/shared/src/instrument-link.ts#L127-L177), [files.ts:249-315](/apps/studio/src/electron-main/rpc/routes/files.ts#L249-L315), [listen-with-port-fallback.ts:61-77](/packages/shared/src/listen-with-port-fallback.ts#L61-L77), [stack-parser.ts:173-197](/packages/shared/src/exceptions/stack-parser.ts#L173-L197), [folder-paths.ts:237-241](/packages/shared/src/folder-paths.ts#L237-L241)
- What: (1) `fileLinkOf` returns `"/C:/..."` and `"/~/..."`, breaking Windows file links, bookmarks, broken-link checks, and `onlyFileOfFilesLink` `~` expansion on all OSes. (2) `isUsableName` in `files.rename` rejects `/` and `\0` but not `\`, letting Windows renames move files into subdirectories or traverse via `..\`. (3) `listenWithPortFallback` only retries `EADDRINUSE`, failing immediately on Windows WinNAT/Hyper-V excluded ports (`EACCES`). (4) `stack-parser.ts` tests case-sensitive `/^[A-Z]:/` and unanchored `/\/[A-Z]:/`, dropping lowercase `c:` frames from `inApp` fingerprinting, and `folder-paths.ts` `normalizeForCompare` does not fold drive-letter casing.
- Fix: strip leading `/` before Windows drive letters and `~` in `fileLinkOf`; reject `\` in `isUsableName` and assert `path.dirname(moved) === path.dirname(input.path)`; treat non-privileged `EACCES` as taken in `isPortTaken`; anchor and case-fold drive regexes in `stack-parser.ts` and `folder-paths.ts`.
- Verification: (1), (3) and (4) reproduced by tests; (2) is Windows-only and untested.
- Note: `fileLinkOf` keeps the link form's leading slash, which its tests pin and `outside-links.ts` and `window-open-policy.ts` already take off. The fix is in the readers that did not: a `files` link's tab from a file address, a bookmark's path, `broken-links.ts`, and the `window` and `bookmarks` capabilities. The last three read the link form (`/~/a.md`, `/C:/a.md`) through `pathOfFileLink` in `instrument-link.ts`, which `window-open-policy.ts` reads it through too, beside the `fromHome` that `outside-links.ts` uses. (2) refuses a backslash in a new name on Windows, in `files.rename` and `newFolder` both.

### AC. ChatGPT and Grok `grantMachine` never resets `signOutAsked` on `signedIn`, spontaneously revoking the new session ~1 hour later

- Status: fixed `6f2c5a97f`
- Impact: medium-high (re-signed-in ChatGPT/Grok account silently signs out and revokes its fresh refresh token on the next refresh)
- Fix size: tiny
- Where: [chatgpt-grant.ts:106-159](/packages/workspace/src/lib/model-access/chatgpt-grant.ts#L106-L159), [chatgpt-account.ts:570-581](/packages/workspace/src/lib/model-access/chatgpt-account.ts#L570-L581)
- What: signing out during `active.refreshing` sets `signOutAsked: true` (and `postToken` has no fetch timeout). Signing back into the same account before that refresh settles re-enters `active` with `assign({ failures: 0 })` without resetting `signOutAsked: false`. On the next scheduled refresh, `onDone`/`onError` checks `signOutAsked` first and transitions to `revoking`, deleting the account and revoking the new token.
- Fix: set `signOutAsked: false` in `active.on.signedIn` and add `AbortSignal.timeout(...)` to `postToken`.
- Verification: traced statically.
- Note: only the `signOutAsked` reset is fixed; `postToken` still has no fetch timeout.

### AD. Auth callback server: cold-start race breaks early Google sign-in, and any transient bind failure permanently poisons all OAuth flows

- Status: fixed `aed4a9277`, `3b015f872`
- Impact: medium-high (sign-in fails on fast click after boot, or all loopback OAuth flows stay broken until restart)
- Fix size: tiny
- Where: [server.ts:61-93](/apps/studio/src/electron-main/auth/server.ts#L61-L93), [client.ts:138-145](/apps/studio/src/electron-main/auth/client.ts#L138-L145), [billing.ts:104-109](/apps/studio/src/electron-main/rpc/routes/billing.ts#L104-L109)
- What: `startAuthCallbackServer` memoizes `startPromise ??= start()` and never clears `startPromise` when `!bound`, so a single transient bind error permanently poisons every future OAuth flow. Separately, `signInSocial` and `billing.openWebsite` read `getAuthServerPort()` directly without awaiting `startAuthCallbackServer()`.
- Fix: clear `startPromise = undefined` when `!bound`, and `await startAuthCallbackServer()` in `signInSocial` and `billing.openWebsite`.
- Verification: traced statically.
- Note: the poisoned memo is fixed in `aed4a9277`; the cold-start race (`signInSocial` and `billing.openWebsite` reading the port without awaiting the server) in `3b015f872`.

### AE. `fetchModelsForVercel` caches mapped `AIGatewayModel` objects keyed only by `apiKey`, breaking all Vercel models for 1 hour after re-adding the provider

- Status: fixed
- Impact: high for Vercel AI Gateway users (all Vercel models fail with missing provider config for up to 1 hour)
- Fix size: tiny
- Where: [vercel.ts:23-100](/packages/ai-gateway/src/lib/fetch-models/vercel.ts#L23-L100)
- What: `modelsCache` (1h TTL, never cleared in production) keys on `vercel-models-${config.apiKey}` while storing mapped models containing `providerConfigId: config.id` and `displayName`. Removing and re-adding a Vercel provider with the same key returns models referencing the deleted `config.id`, breaking routing and execution until restart. Additionally, any single model ID lacking `/` fails the entire catalog instead of skipping that entry.
- Fix: cache the raw gateway response (or include `config.id` and `config.displayName` in the cache key), and `continue` on an unsplit model ID.
- Verification: both halves reproduced by a test.
- Note: the cache keeps the gateway's list as it came, by key, and the models are made from it for the connection asking each time.

### AF. `dropRetriedFailedMessages` keeps chunk-timeout aborted retries, permanently corrupting subsequent conversation history

- Status: fixed `238712b3d`
- Impact: medium-high (injects abandoned partial assistant turns before every future request, busting prompt caches and Claude Code session prefixes)
- Fix size: tiny
- Where: [drop-trailing-failed-messages.ts:63-89](/packages/workspace/src/lib/drop-trailing-failed-messages.ts#L63-L89)
- What: chunk-timeout retries persist Attempt 1 with `error: { kind: "aborted", reason: "timeout" }`. `dropRetriedFailedMessages` checks `error.kind !== "aborted"`, so once Attempt 2 succeeds, Attempt 1 permanently reappears before Attempt 2 on every later request.
- Fix: treat `error.kind === "aborted" && error.reason === "timeout"` as a retried attempt in `dropRetriedFailedMessages`.
- Verification: traced statically.

### AG. `workspaceMachine` omits `chatsBeingTrashed` guard on live `addMessage`/`runTurn`, and `runTurn` drops the new `model` on still-stopping sessions

- Status: fixed, but for a session still winding down in a chat being trashed, which is still sent `addMessage` and `runTurn`
- Impact: medium-high (wakes restart turns on chats being deleted, stalling trash for 8s; retrying on a newly selected model during `Stopping` runs the old model)
- Fix size: tiny
- Where: [workspace/index.ts:375-406](https://github.com/instrument-org/instrument/blob/19646849e4bb3cb9c5c2053c0a7c1bf8fca30fc8/packages/workspace/src/machines/workspace/index.ts#L375-L406), [workspace/index.ts:500-524](https://github.com/instrument-org/instrument/blob/19646849e4bb3cb9c5c2053c0a7c1bf8fca30fc8/packages/workspace/src/machines/workspace/index.ts#L500-L524), [session.ts:634-665](/packages/workspace/src/machines/session.ts#L634-L665)
- What: `chatsBeingTrashed` is checked only on `internal.spawnSession`, not when routing `addMessage` or `runTurn` to a still-stopping session; `runTurn` sends `{ type: "runTurn" }` without `event.value.model`; and `SpawningAgentOverStoredMessages` falls back directly to `"Done"` instead of `"ProcessingQueuedMessages"`, dropping queued messages if `runRequested` was cleared while `getLastMessageId` was in flight.
- Fix: guard live-session `addMessage`/`runTurn` on `!context.chatsBeingTrashed.includes(event.value.id)`, forward `model` in `runTurn`, and change the fallback target in `SpawningAgentOverStoredMessages` to `"ProcessingQueuedMessages"`.
- Verification: traced statically.
- Note: the model and the fallback each reproduced by a test. A turn asked for of a live session (`Workspace.runTurn`) takes the model it was asked for on. The fallback goes to `ProcessingQueuedMessages` with `runRequested` cleared, so an empty session cannot loop back into another run.

### AH. `claude-account` `replayFrames` compares hashed `claudeToolId` against raw `unanswered` IDs

- Status: fixed `89353b0fd`
- Impact: medium (HTTP 400 errors on Anthropic when switching a cross-provider chat with non-Anthropic tool call IDs to a Claude account)
- Fix size: tiny
- Where: [prompt.ts:218-265](/packages/ai-gateway/src/lib/providers/claude-account/prompt.ts#L218-L265)
- What: line 259 pushes `id: claudeToolId(part.toolCallId)` into `content`, line 264 pushes raw `part.toolCallId` into `unanswered`, and line 225 checks `unanswered.includes(block.id)`. For rewritten IDs (such as Gemini's `functions.bash:0`), `readExecuted()` fails to recognize the unanswered call and splits the assistant frame ahead of the client tool result.
- Fix: compare `unanswered.some((id) => claudeToolId(id) === block.id)` at line 225.
- Verification: traced statically.

### AI. `mergeGenerators` never closes underlying generators on early return or error, leaking `liveRead` subscriptions and risking unhandled rejections

- Status: fixed
- Impact: medium-high (leaked subscriptions/timers across ~40 live RPC endpoints and potential unhandled rejection crashes on dual failure)
- Fix size: small
- Where: [merge-generators.ts:16-37](/packages/shared/src/merge-generators.ts#L16-L37)
- What: `mergeGenerators` starts `.next()` on all child generators with no `try / finally`, never calling `.return(undefined)` on remaining generators when the consumer exits early or one generator rejects, and leaving losing `.next()` promises without `.catch()` handlers.
- Fix: wrap the loop in `try / finally`, attach rejection handlers to abandoned promises during teardown, and settle `gen.return(undefined)` on all active child generators.
- Verification: reproduced by a test, through `liveRead` whose read throws.

### AJ. Draft attachment races: async `stageIntoDraft` overwrites swapped-away drafts, and unarchiving a chat drops all reply draft attachments

- Status: fixed `16e738fc7`, `cf9b19652`
- Impact: medium-high (silent loss or cross-draft corruption of attached files and pasted images)
- Fix size: tiny-small
- Where: [draft-staging.ts:133-176](/apps/studio/src/client/components/draft-staging.ts#L133-L176), [draft-staging.ts:248-262](/apps/studio/src/client/components/draft-staging.ts#L248-L262), [chat.tsx:929-940](/apps/studio/src/client/components/task/chat.tsx#L929-L940)
- What: (1) When `stageIntoDraft` resolves for `draftId`, line 169 calls `keepAttached(draftId, latestItems.current)`, overwriting `D1`'s attachments on disk with whatever draft `D2` (or `[]` after send) is now in the composer. (2) In `chat.tsx:934`, `drawnFor.current = draftKey.chatId` is set before checking `promptInputRef.current !== null` (and `useFolderItems` updates `seen.current` before checking `box === null`), so opening an archived chat where `<PromptInput>` is unmounted locks both guards and unarchiving drops all attached files and pasted images.
- Fix: check the active draft in `stageIntoDraft.then` (or patch only the staged item into `D1`), and return early when `promptInputRef.current === null` before setting `drawnFor.current` or `seen.current`.
- Verification: traced statically.
- Note: the archived-chat half has no test.

### AK. Duplicate submits on `NewChatView`/`HelpPage` and `ChatConversation`, plus unconditional capture-phase `Cmd+E` swallow and `useInlineRename` bugs

- Status: (2) and (3) fixed; (1)'s re-sent file comments and (4) open
- Impact: medium (duplicate chats and duplicate file-comment sends; broken Milkdown inline-code `Cmd+E` and modal bypass; double rename RPCs and stuck-open blank rename input)
- Fix size: tiny-small
- Where: [help-page.tsx:167-190](/apps/studio/src/client/components/help/help-page.tsx#L167-L190), [new-chat-view.tsx:997-1075](/apps/studio/src/client/components/window/new-chat-view.tsx#L997-L1075), [chat.tsx:1402-1523](/apps/studio/src/client/components/task/chat.tsx#L1402-L1523), [use-window-commands.ts:267-275](/apps/studio/src/client/components/window/use-window-commands.ts#L267-L275), [use-inline-rename.ts:46-84](/apps/studio/src/client/hooks/use-inline-rename.ts#L46-L84), [use-dictation.ts:469-521](/apps/studio/src/client/hooks/use-dictation.ts#L469-L521)
- What: (1) `HelpPage` and `NewChatView` pass `isLoading={false}`, `startingIds` is async `useState`, and `HelpPage` mints a fresh `ulid()` on every submit, so rapid double-Enter spawns two chats and two runs; in `ChatConversation`, `asks` pills stay live and `isLoading={false}` during async `sendContext()`, letting a second Enter re-send the same file comments. (2) `useWindowCommands` calls capture-phase `event.preventDefault()` on `CmdOrCtrl+E` unconditionally without checking whether `editPage` exists or `!isWindowHeld()`, breaking Milkdown `Mod-e` inline code everywhere and toggling `editPage` behind modals. (3) `useInlineRename` lacks a synchronous save guard (Enter disables the focused input, firing `onBlur` -> second `save()`) and leaves a cleared non-blank rename input stuck open on blur. (4) `useDictation` retains `onLanded` across retries (auto-sending retried transcriptions without review) and leaves `sendWhenLanded` armed across draft switches.
- Fix: guard `startChat` with a synchronous ref keyed by draft/tab and hide taken asks during `sendContext()`; gate `Cmd+E` on `!isWindowHeld()` and an existing `editPage` handler; add a `savingRef` guard and `cancel()` on blank blur in `useInlineRename`; drop `onLanded` in `kept.current` and clear `sendWhenLanded` on draft change.
- Verification: traced statically.
- Note: (1)'s double Enter on a new tab or Help is fixed in `73d5eb1fa`; (1)'s re-sent file comments and (4) are still open.
- Note: (2) went with the page editor (`9e58d65f0`): no window chord takes Cmd+E. (3) is fixed and reproduced by browser tests: one save for Return, and a blank name put back as the field is left.
- Decision (2026-12-23): (4)'s retried take sending on its own once it lands stays as it is.

### AL. Smaller verified reliability bugs in Electron main and browser views

- Status: fixed (1) to (6); (7) left as it is
- Impact: medium (broken extension OAuth redirects, phantom dialogs / destroyed-window crashes, lost settings retries on Windows, stuck workspace deletion, multi-profile bookmark collisions)
- Fix size: tiny-small each
- Where: [extension-identity.ts:87-128](/apps/studio/src/electron-main/browser-view/extension-identity.ts#L87-L128), [page-dialogs.ts:620-673](/apps/studio/src/electron-main/browser-view/page-dialogs.ts#L620-L673), [extension-open-tabs.ts:209-243](/apps/studio/src/electron-main/browser-view/extension-open-tabs.ts#L209-L243), [extensions.ts:697-715](/apps/studio/src/electron-main/browser-view/extensions.ts#L697-L715), [store.ts:78-129](/apps/studio/src/electron-main/stores/store.ts#L78-L129), [workspaces.ts:313-322](/apps/studio/src/electron-main/rpc/routes/workspaces.ts#L313-L322), [tab-carry.ts:1004-1024](/apps/studio/src/electron-main/windows/tab-carry.ts#L1004-L1024), [bookmark-ops.ts:29-53](/apps/studio/src/electron-main/browser-import/bookmark-ops.ts#L29-L53)
- What: (1) `launchWebAuthFlow` aborts on `did-fail-load` `ERR_ABORTED` (`-3`) during JS/form-post OAuth redirects and leaks hidden windows when `abortOnLoadForNonInteractive: false` has no timeout. (2) `page-dialogs.ts` `ask()` awaits `isDrivenByWorkingAgent` before registering the dialog, leaking a phantom dialog and throwing unhandled `Object has been destroyed` on `guest.getURL()` if the tab closes or `-cancel-dialogs` fires during that await. (3) `reloadOpenTabsFor` and `extensions.ts` `isIdle` dereference `contents.mainFrame.framesInSubtree` without null-checking `mainFrame` or re-checking `isDestroyed()` after async awaits. (4) `stores/store.ts` `flushLater()` never reschedules a retry after a transient write failure (`EBUSY`/`EPERM` on Windows) while reads serve from `waiting`. (5) `workspaces.remove` throws `ENOENT` in `shell.trashItem(dataDir)` before `unregisterWorkspace` if `.instrument/` is already missing while the outer folder exists, leaving the workspace permanently unremovable. (6) `tab-carry.ts` calls `spare.window`/`from`/`target` methods after multi-second `spareUp`/`drawnHolding` awaits without checking `isDestroyed()`. (7) `importBookmarkOps` omits `profileDir` from `idOf(item.id)`, dropping colliding bookmarks and cross-filing subfolders across profiles of the same browser.
- Fix: ignore `code === -3` and cap non-interactive timeout in `extension-identity.ts`; check `isDestroyed()` / cancellation in `page-dialogs.ts` (or make the working-agent check synchronous); guard `mainFrame?.framesInSubtree` and `isDestroyed()`; schedule bounded backoff retries in `store.ts`; check `existsSync` before `trashItem` in `workspaces.ts`; guard `isDestroyed()` after awaits in `tab-carry.ts`; include `profileDir` in `idOf` in `bookmark-ops.ts`.
- Verification: (1), (4), (5) and (6) each reproduced by a test.
- Note: (2) and (3) had a page go while the app asked whether an agent was at work in its tab, which is answered at once (`isAgentAtWorkIn`), so there is no wait for it to go in. `isIdle` in `extensions.ts` checks `isDestroyed()` with no await between, so it is left as it is. (6) is fixed in `takeStrip`, where the window a tab moves to closing while the others are left behind leaves the tab standing alone. A flow that is not interactive and names no timeout ends after a minute.
- Decision (2026-12-23): (7) stays as it is: the import id is not changed.

## Not covered

Nothing was run live in the packaged app, on Windows (MXC/Velopack), or on Linux (bubblewrap/Wayland). `packages/directory/`, `packages/workspace/evals/`, and `registry/` were not audited.
