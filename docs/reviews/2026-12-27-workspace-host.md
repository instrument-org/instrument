# Workspace host follow-up review

Reviewed: `f75b28d8ee..39d72631f8` (`workspace-host` since `2026-12-26-workspace-host.md`, 126 non-merge commits, 1,339 files changed, +47,292 / -34,797 lines)

Incremental review of the `workspace-host` commits landed since `f75b28d8ee`, split into six blind-read areas (apps and OAuth in host; model access, key sealing, AI gateway, `Workspace` class, and launch/upgrade; browser bridge, page clocks, agent tab asks, and downloads; host-main protocol, lifecycle, and `HostLink`; synced settings, chat records, schedules, drafts, and message route; renderer UI, restart notices, Claude Code status, and native Electron page zoom) and calibrated against `REVIEW.md` and `docs/architecture/threat-model.md`. Every finding below was verified directly against `39d72631f8` and checked against prior reviews and commit trailers.

## Progress

- [x] 1. Apps, credentials, and OAuth in workspace host
- [x] 2. Model access, key sealing, AI gateway, `Workspace` class, and launch/upgrade
- [x] 3. Browser bridge, page clocks/lifetimes, agent tab asks, popups/downloads, and pictures
- [x] 4. Host-main protocol, process lifecycle, quit/restart, re-entrancy, and `HostLink`
- [x] 5. Synced settings store, chat records, copier, schedules, drafts, and message route
- [x] 6. Renderer UI, restart notices, Claude Code status, and native Electron page zoom

## Findings

### A. `inProcessFetch` breaks the `fetch` abort contract and reports canceled requests to Sentry

- Status: fixed `8fe353eeb0`
- Severity: Important
- Where: [gateway-endpoint.ts:51](/packages/ai-gateway/src/lib/gateway-endpoint.ts#L51), [error-handler.ts:16](/packages/ai-gateway/src/lib/error-handler.ts#L16), [provider.ts:174](/packages/ai-gateway/src/routes/provider.ts#L174), [provider.ts:215](/packages/ai-gateway/src/routes/provider.ts#L215)
- What: Over loopback HTTP, aborting a caller's `AbortSignal` caused Node's `fetch` to reject with `AbortError`. With `inProcessFetch(app)`, `app.fetch(new Request(input, streaming))` runs directly with no abort wrapper: aborting while waiting in `limiter.acquire` resolves with HTTP 499 (`provider.ts:176`); aborting while upstream `fetch`/`proxy`/`responsesSends` is in flight rejects with `DOMException("AbortError")`, which Hono routes to `gatewayErrorHandler` (`error-handler.ts:16-24`). Because `"AbortError"` is not in `NETWORK_ERROR_NAMES` (`is-network-error.ts:20-28`), `gatewayErrorHandler` reports every user-canceled request to Sentry via `c.var.captureException(error)` and returns HTTP 500 JSON, so callers (AI SDK, image/video/decision callers) see an `APICallError` (and may retry 500s) instead of an abort. An already-aborted signal also still enters `app.fetch` before failing.
- Fix: In `inProcessFetch`, reject immediately with `request.signal.reason` when `request.signal.aborted`, and race `app.fetch(request)` against the `abort` event (canceling any response body that resolves after abort). In `gatewayErrorHandler`, skip `captureException` when `c.req.raw.signal.aborted` or `error.name === "AbortError"`.
- Note: anyone pressing Stop before a reply began filled the log and the computer's list of problems with stops that are no errors; the chat itself showed a normal stop. Nothing went to Sentry on each stop: that list leaves the computer only inside a report the person sees first.

### B. `fetchModels` and `mediaModels.list` pass stale pre-refresh provider configs after refreshing expired OAuth tokens

- Status: fixed `8a726e7bf5`
- Severity: Important
- Where: [model-list.ts:111](/packages/workspace/src/lib/model-access/model-list.ts#L111), [model-list.ts:269](/packages/workspace/src/lib/model-access/model-list.ts#L269)
- What: `fetchModels` snapshots `const providers = config.getAIProviderConfigs()` at line 111, calls `await refreshExpired(config, providers)` at line 115 (which writes the refreshed registration without mutating the `providers` array), and then passes the stale `providers` array carrying the expired `apiKey` to `fetchModelResultsForProviders` at line 116. For an expired `grok-account` or `chatgpt-account` token (such as on launch or after sleep), the model list request still sends the expired bearer token and fails with 401. `mediaModels.list` (`model-list.ts:269-278`) has the same bug with `connections = connectionsOf()`.
- Fix: Re-read `config.getAIProviderConfigs()` after `await refreshExpired(...)` in `fetchModels` and re-read `connectionsOf()` after `await refreshExpired(...)` in `mediaModels.list` (matching `packages/ai-gateway/src/routes/provider.ts:57-58`).
- Note: only the chat model list had it. The image and video lists ask a provider only for OpenRouter and Vercel connections, whose keys do not expire. The refresh has an open picker list again, so what a person saw there was a brief failure; the look-up of the default model lists once and had no second try.

### C. `saveProviderConnections` mutates in-memory keys before persistence succeeds, leaves memory diverged on failure, and skips `writesSettled`

- Status: fixed `923ba0ed4f`
- Severity: Important
- Where: [provider-connections.ts:158](/packages/workspace/src/lib/model-access/provider-connections.ts#L158), [provider-config.ts:110](/packages/workspace/src/rpc/routes/provider-config.ts#L110)
- What: `saveProviderConnections` replaces `current` and calls `told()` at lines 167-168 before `files.write(FILE, json)` finishes, and never rolls back `current` when `files.write` returns `{ saved: false }` (keyring unavailable) or rejects (disk error). `providerConfig.remove` (`provider-config.ts:110-130`) and `providerConfig.update` do not check `canSaveKeys` beforehand; if the write fails during `remove`, the key disappears from memory and Settings while the RPC throws `BAD_REQUEST`, retrying returns `NOT_FOUND`, `forgetMediaModelsOf` never runs, and on next launch the key reappears. On a write failure during `create`, the RPC throws while the key stays in memory and UI until restart. Additionally, unlike `key-store.ts:189`, `saveProviderConnections` does not wrap its write in `underWayUntilSettled`, so quitting right after changing saved keys does not wait for `providers.json.enc` to finish sealing and writing.
- Fix: Wrap the write in `underWayUntilSettled(...)`, commit `current`/`told()` only after `files.write` succeeds (or roll back `current` and re-publish on failure, matching `key-store.ts:275-283`), and check `canSaveKeys` up front in `remove` and `update`.
- Note: rare, since it needs the key file's write to fail. A change takes effect once it is written, and changes run one after another, so nothing is rolled back. Removing and renaming do not check the keyring first: without one no saved key can be read, so there is none to remove or rename.

### D. `runAppTest` with `trying` writes `status: "connected"` before `setCredential` / `replaceCredential` checks `isSetUpAs` or saves the key

- Status: fixed `ac449a8119`
- Severity: Important
- Where: [test-app.ts:645](/packages/workspace/src/lib/apps/test-app.ts#L645), [apps.ts:466](/packages/workspace/src/rpc/routes/apps.ts#L466), [apps.ts:589](/packages/workspace/src/rpc/routes/apps.ts#L589)
- What: In `test-app.ts:645`, `if (trying && !result.passed)` only skips recording when the trial test fails. When `trying` passes, `finish()` calls `recorded(...)` (`test-app.ts:648-659`), immediately writing `status: "connected"`, clearing `error` and `keyRefused`, and publishing the standing before `setCredential` (`apps.ts:482-490`) or `replaceCredential` (`apps.ts:598-601`) verifies `isSetUpAs(slug, manifestHash)` or calls `saveGivenKeys(...)`. If the manifest changed during the test or `saveGivenKeys` throws (disk error or locked keyring), the new key is never saved while `app-connections.json` and the synced store now report the app as connected with the old (possibly refused) key still on disk.
- Fix: Skip `recorded(...)` in `test-app.ts:645` whenever `trying` is provided (`if (trying) { return result; }`), and record the connected state in `setCredential` / `replaceCredential` only after `saveGivenKeys` succeeds.
- Note: a key being tried records nothing, and the routes record the connection after the save. Returning early for every key being tried, as suggested, would also have dropped the check that fails a test whose app was disconnected meanwhile, and that key would have been saved.

### E. `prepareMcp` clears OAuth tokens unconditionally on 401/403 without checking `signIn.isStill()` or passing the refused tokens

- Status: fixed `392567a23b`
- Severity: Important
- Where: [oauth-flow.ts:396](/packages/workspace/src/lib/apps/mcp/oauth-flow.ts#L396), [stored-sign-ins.ts:138](/packages/workspace/src/lib/apps/stored-sign-ins.ts#L138)
- What: If Sign-in #1 runs `prepareMcp` with existing tokens (`signedIn === true`) and `session.connect(transport)` waits on a slow server while Sign-in #2 starts and finishes with fresh tokens `T2`, Sign-in #1's `signIn.isStill()` becomes `false`. When Sign-in #1's connect then rejects with `StreamableHTTPError` 401 or 403, `oauth-flow.ts:396-410` does not check `signIn.isStill()` and calls `await store.clearTokens(slug)` with no `refused` token argument. `storedSignIns.clearTokens` (`stored-sign-ins.ts:138-143`) checks `refused === undefined || hasTokens(slug, refused)` and deletes Sign-in #2's fresh tokens `T2`, after which line 403 also runs `auth(provider, ...)` for the ended sign-in.
- Fix: Guard `oauth-flow.ts:396-410` with `signIn.isStill()` and pass the tokens read at line 353 to `store.clearTokens(slug, existingTokens)`.
- Note: a refusal is ignored once its sign-in is over. The tokens read before connecting are not compared: a 401 has the connection refresh them first, so where the service gives new ones each time, the refused ones would no longer match and would stay.

### F. `modelsFromMain.mainConnections` can overwrite newer `mainState` inbox updates with a stale RPC answer

- Status: open
- Severity: Important
- Where: [models.ts:91](/packages/workspace/src/lib/workspace-host/main-contract/models.ts#L91), [index.ts:141](/packages/workspace/src/lib/workspace-host/main-contract/index.ts#L141), [models.ts:41](/apps/studio/src/electron-main/lib/main-services/models.ts#L41)
- What: `mainState` has two unordered writers on the host: seq-ordered `mainStateChanged` inbox batches over the `host` port, and `main.takeIn(now)` on the `mainConnections()` RPC answer over the `main` port. If main answers `mainConnections()` with `V1` (stamped `seq = 5`), then updates `providerConfigs` (or `unavailableProviders` / `claudeAccountsRead`) to `V2` and posts batch `seq = 6`, the host applies batch 6 (`appliedSeq = 6`, `mainState = V2`). When the `mainConnections()` answer then arrives, `awaitInboxSeq(5)` resolves immediately (`5 <= 6`) and `main.takeIn(V1)` sees `!isEqual(V1, V2)` and reverts `mainState` to `V1`. Because main's `modelsState` (`read-on-change.ts:35`) already recorded `sent = V2`, main never resends `V2`, leaving the host stuck on stale provider/account state until an unrelated change occurs.
- Fix: Either drop `main.takeIn` and call `modelsState.check()` inside `modelsService().mainConnections` before returning (so `stampInboxSeq` + `awaitInboxSeq` guarantees `mainState` reflects at least `V1` via the single ordered inbox stream), or gate `main.takeIn` on the answer's stamped seq being `>= appliedSeq` so an older RPC answer can never overwrite a newer inbox batch.
- Note: The code goes away when the agent's process owns the model picks, so it is left as it is until then. Commit `76d7dce151` carries `Commits-to: a default model call reads main's connections as they were when the host asked, with no inbox wait`; gating `main.takeIn` against `appliedSeq` (or having `modelsState.check()` push synchronously before answering) preserves no-wait reads without allowing regression.

### G. Retrying a draft send bound for another computer skips `askTurnElsewhere` and deletes the draft immediately

- Status: fixed `d6a3630a45`, `ba689ba7ec`
- Severity: Important
- Where: [message.ts:501](/packages/workspace/src/rpc/routes/message.ts#L501), [message.ts:468](/packages/workspace/src/rpc/routes/message.ts#L468)
- What: In `message.create`, `sendElsewhere` writes the user message (`message.ts:468`), marks the draft written (`noteWritten`, line 475), and then asks the remote computer to run the turn (`await askTurnElsewhere(...)`, line 482). If the workspace host crashes or restarts between line 468 and line 482 (or while the remote turn is still unanswered) and the caller retries `message.create` with the same `fromDraft` and `runOn`/`onTurn`, `underWay` is empty in the new host process and `storedMessageFrom` finds the unanswered message. Line 505 matches `(goesElsewhere || !stored.isUnanswered)`, calls `draftAnswered(fromDraft, chatId)` (which deletes the draft folder in main), and returns `{ answered: true }` without ever calling `askTurnElsewhere`. If the crash occurred before line 482, the remote computer is never asked and the message sits unanswered forever; even after line 482, the draft is deleted before the remote turn answers, preventing Stop from restoring it.
- Fix: Only treat `stored` as answered when `!stored.isUnanswered`. When `goesElsewhere && stored.isUnanswered`, call `noteDraftWritten` and issue `askTurnElsewhere` if no turn ask for `stored.messageId` is already recorded.
- Note: a full disk was enough to reach it: the send failed after storing the message, and sending again deleted the draft with no computer asked. The second commit is for a computer still on an earlier turn, whose next words made the message read as answered. Still open: a window whose send meets a crash of the host just after the message is stored takes it as sent, so that message stays with no turn.

### H. `sendingDraft` wipes `underWay` when a step after `noteDraftWritten` throws, and leaves a concurrent second send untracked if the first fails

- Status: not a defect
- Severity: Important
- Where: [under-way.ts:48](/packages/workspace/src/lib/drafts/under-way.ts#L48), [message.ts:359](/packages/workspace/src/rpc/routes/message.ts#L359)
- What: In `message.create`, if `askTurnElsewhere` (`message.ts:482`) or `dismissAsk` (`message.ts:749`) throws after `noteWritten` has already marked the draft written on disk and in main, `sendingDraft`'s `catch` (`under-way.ts:60`) unconditionally calls `underWay.delete(draftId)`, so `settleDraftsAfterTurn` and `draftMessagesIn` lose track of the sent draft. Separately, if a second send for the same `fromDraft` arrives while the first is awaiting `sendsInOrder`, it takes the early return at `under-way.ts:53` (`underWay.has(draftId)`); if the first send then throws before writing, line 60 deletes `draftId` from `underWay` while the second send is still queued to run, allowing `settleSentDrafts` to release the draft mid-send.
- Fix: Only delete `draftId` in `sendingDraft`'s `catch` when `underWay.get(draftId)?.written === undefined && underWay.get(draftId)?.waits === undefined`, and move `sendingDraft` inside `sendsInOrder` (or reference-count active sends per `draftId`).
- Note: forgetting the draft of a send that failed after storing its message is what hands the draft back, and what lets the next send reach the stored message and start or ask for its turn. The suggested guard makes that next send answer as if it had gone through, and the first test of `d6a3630a45` fails with it. Two sends of one draft at once do not happen: a window and a phone's ask each claim the draft first, and only the claim that took sends.

### I. Swallowed startup error in `startScheduler` drops cut-off scheduled runs and leaves scheduling dead; `start-schedules.ts` also races `ended`

- Status: fixed `fbb8076fca`
- Severity: Important
- Where: [run-schedules.ts:38](/packages/workspace/src/lib/schedule/run-schedules.ts#L38), [run-schedules.ts:126](/packages/workspace/src/lib/schedule/run-schedules.ts#L126), [start-schedules.ts:92](/apps/studio/src/electron-main/schedules/start-schedules.ts#L92), [start-schedules.ts:113](/apps/studio/src/electron-main/schedules/start-schedules.ts#L113)
- What: `run-schedules.ts:126-129` catches any rejection from `started.start(cutOff)` (such as `listChats()` failing inside `listSchedules()`), logs it, and caches the resolved `undefined` promise in `starting`. `start-schedules.ts:95` then resolves normally, skips `captureServerException`, and deletes every entry in `takenUp` from `cutOff` (`start-schedules.ts:104-106`), permanently losing cut-off scheduled runs from a previous host crash and leaving scheduling dead for that host run. Separately, if the host run ends (`ended` at `start-schedules.ts:113-118` re-inserting `schedules.underWay` for a `chatId`) before `startScheduler`'s continuation runs line 104, `cutOff.delete(chatId)` wipes the newly recorded cut-off run.
- Fix: In `run-schedules.ts`, clear `starting` and `scheduler` on failure and rethrow so `internal.schedules.start` rejects. In `start-schedules.ts`, only delete `chatId` from `cutOff` when `cutOff.get(chatId) === run` (or guard with a run generation incremented in `ended`).
- Note: the start's failure reaches the app, which keeps the cut-off runs and asks again every minute. The race in `start-schedules.ts` is not a defect: the runs are let go of in the promise steps that follow the host's answer, and the host's end arrives as an event of its own, which cannot come between them.

### J. `routeGuestDownloads` never clears `page-sessions` `opening` state after a download, misattributing later downloads on `replace` tabs

- Status: fixed `34d4902c9b`, `397b271f58`
- Severity: Important
- Where: [downloads.ts:436](/apps/studio/src/electron-main/browser-view/downloads.ts#L436), [agent-tab-asks.ts:264](/apps/studio/src/electron-main/windows/agent-tab-asks.ts#L264), [agent-tab-asks.ts:285](/apps/studio/src/electron-main/windows/agent-tab-asks.ts#L285), [workspace-browser.ts:66](/apps/studio/src/electron-main/browser-view/workspace-browser.ts#L66)
- What: When Chat A runs `replace` on an already-loaded tab (`isUp === true`) with a download URL, `noteSentInPlace` records `notePageOpening(page, { address, goBack })`. On `will-download`, Chromium never fires `did-navigate`, and `showBefore` (`agent-tab-asks.ts:288-293`) restores the tab's URL via `pageNavigated` without calling `loadPage`, so `notePageShown` is never called and `opening` stays in `page-sessions`. Until a real navigation or input clears it, any later JS/timer download on that page still sees the stale `opening`, re-runs `goBack()`, and reports the stale `opening` address; if Chat B later drives the tab without `Input.*` or `Page.navigate`, `agentDownloadsFolderNamed` (`workspace-browser.ts:66-68`) sees `openingOfPage(targetId) !== undefined` and routes Chat B's download into Chat A's downloads folder.
- Fix: Clear the `opening` entry in `routeGuestDownloads` once a download claims it (after `agentFolderOf(entry.targetId)` reads it).
- Note: the note ends with the download that came from the address the page was sent to, not with every one, since a second file sent to the same popup is the agent's too. Still open: a download the page still up in the tab starts by itself, before a slow address answers, is saved to the chat's folder and named as the file asked for.

### K. `routeGuestDownloads` closes an opening tab unconditionally even when `owner` is `"agent"` or `"person"`/`"asked"`

- Status: fixed `60cc051a36`
- Severity: Important
- Where: [downloads.ts:436](/apps/studio/src/electron-main/browser-view/downloads.ts#L436), [downloads.ts:483](/apps/studio/src/electron-main/browser-view/downloads.ts#L483), [downloads.ts:955](/apps/studio/src/electron-main/browser-view/downloads.ts#L955), [agent-pages.ts:323](/apps/studio/src/electron-main/windows/agent-pages.ts#L323)
- What: After dispatching to `saveForAgent`, `saveForAgentPage`, `askWhereToSave`, or `saveForPerson`, `downloads.ts:491-493` unconditionally calls `agentTabBecameDownload(entry.targetId)` whenever `opening` is set without `becameDownload` and `keptTab === undefined`. When `owner === "agent"` (e.g. `agent-browser download` triggered before `did-navigate` clears `opening`), `closeTabsOfDownloads` closes the tab and destroys the guest while the download is still running; on `"done"`, `stillOwned()` (`downloads.ts:956`) returns `false`, `Page.downloadProgress` is never emitted, and `agent-browser download` hangs until timeout. When `owner === "person"` or `"asked"` (such as when `agentFolderOf` returns `undefined`), lines 491-493 close the tab immediately instead of letting `onceItHasAPlace()` wait for the Save dialog.
- Fix: Only run `opening?.goBack?.()`, `opening?.becameDownload`, and `agentTabBecameDownload` when `owner === "agent-page"` (for `"person"`/`"asked"`, `onceItHasAPlace()` already closes the empty tab once placed).
- Note: `download` did not hang: it heard the page go and said the tab closed before the download finished, though the file was saved. The tab is kept for that command, and otherwise closes once the file has a place. Going back and closing only for an `agent-page` download would leave a tab listed at the file's address where the chat has no downloads folder.

### L. Problem reports and feedback built before the workspace host reports its connections omit ChatGPT/Grok people and connected app accounts from redaction

- Status: fixed `a0bf603ca2`
- Severity: Important
- Where: [get-signed-in-user.ts:70](/apps/studio/src/electron-main/lib/get-signed-in-user.ts#L70), [get-signed-in-user.ts:125](/apps/studio/src/electron-main/lib/get-signed-in-user.ts#L125), [problem-reports.ts:1016](/apps/studio/src/electron-main/lib/problem-reports.ts#L1016)
- What: `knownSignedInPeople()` now reads ChatGPT and Grok account identities from `hostAccountPeople()`, which is empty until the workspace host boots and sends `noteHostConnections`. `signedInPeople()` (`get-signed-in-user.ts:125-135`) waits for `users.getMe` and `claudeAccountStatusKnown()`, but never awaits `hostConnectionsTold()` and has no disk fallback when the host has not started or failed to start. Similarly, `appAccounts()` (`problem-reports.ts:1016-1018`) returns `{ names: [], people: [] }` whenever `!appsReady()`, skipping the `connectedAccountsIn(workspaceMachineDir())` disk fallback at line 1027 even though `workspaceMachineDir()` is known from launch. Startup problem reports, pending-problem redaction, or feedback sent before the host boots therefore run `createReportRedactor` without the person's ChatGPT/Grok names/emails or connected app handles.
- Fix: In `signedInPeople()`, await `settled(hostConnectionsTold())` alongside `claudeAccountStatusKnown()` (with a fallback when the host has not reported); in `appAccounts()`, drop the `!appsReady()` early return and fall back to `connectedAccountsIn(workspaceMachineDir())` when `!appsReady()` or `namedAppAccounts()` fails.
- Note: until the host has told of a ChatGPT or Grok account, main reads the names from the key files, and the apps' accounts, on every computer, from the workspace's files here where no run answers. A report does not wait for the host, since one that never starts tells nothing.

### M. Nits

- Status: fixed `0187bf0dde` (1), not a defect (2), declined (3), (4), (5)
- Severity: Nit
- Where: [feedback-bar.tsx:76](/apps/studio/src/client/components/window/feedback-bar.tsx#L76), [host-link.ts:94](/apps/studio/src/client/rpc/host-link.ts#L94), [index.ts:33](/packages/workspace/src/logic/server/index.ts#L33), [suggest-next-message.ts:140](/packages/workspace/src/lib/settings/suggest-next-message.ts#L140), [answer-tab-asks.ts:732](/apps/studio/src/client/components/window/answer-tab-asks.ts#L732)
- What: Five small defects (plus 1 similar in `agent-pages.ts:323-344`): (1) `feedback-bar.tsx:76` has a space inside the Tailwind arbitrary value `dark:bottom-[calc(1px/var(--app-zoom, 1))]`, splitting it into two invalid classes so dark mode loses the 1px zoom-compensated bottom offset. (2) `HostLink.usePort` (`host-link.ts:94-97`) calls `this.#tellUp()` on `"close"` even for an already-replaced port, and `refetchCutOffQueries` (`host-link.ts:363-371`) does not check `followed.get(query) !== query.state.error`, so a late `"close"` from the previous port cancels and restarts in-flight refetches on the new port. (3) `workspaceServerLogic` (`packages/workspace/src/logic/server/index.ts:33-82`) does not track a `stopped` flag in its cleanup callback, so stopping while `listenWithPortFallback` is in flight leaves the started loopback HTTP server open. (4) `SuggestNextMessage.#changed` (`suggest-next-message.ts:140-148`) sets `this.#kept = on` before `updateJsonRecord` resolves, so a transient write failure is never retried on later changes. (5) `handOver` (`answer-tab-asks.ts:732-743`) discards `hrefOf`'s `{ refused }` message and returns the generic `"the window did not open a tab."` instead of returning `href` as `open` and `replace` do.
- Declined because: (3) the app never stops a `Workspace`, whose server ends with its process; only tests, the evals and a script do. (4) what failed to save is this computer's copy of the last known answer, the choice itself is safe in the store, and the next launch writes the copy again. (5) no one reads either sentence: the one caller checks first that the file is there and drops the answer.
- Note: (2) `usePort` closes its own end of the port before, and Chromium fires no `close` on a port whose own end is closed. The lines in `agent-pages.ts` name no failure, and none was found there: the listener and the timer are both cleared on each way out.

## Not covered

- Test-only files (`*.test.ts`, `*.test.tsx`), eval harness scripts (`packages/workspace/evals/`), and documentation-only commits.
- Files touched before `f75b28d8ee` that did not change in `f75b28d8ee..39d72631f8` (already covered by `2026-12-26-workspace-host.md`).
