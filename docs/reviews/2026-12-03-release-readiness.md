# Release readiness before 2.1

Reviewed: `81b0bf58b..3d0416a70`, with onboarding and first launch as a snapshot at `3d0416a70`

A production-readiness pass before 2.1, weighted toward onboarding and the states a person can be left in. Five readers worked blind with `REVIEW.md`, one area each: onboarding and first launch (setup, signing in, the upgrade introduction), account and usage-limit states, the renderer since `81b0bf58b`, Studio's main process since `81b0bf58b`, and the workspace package since `81b0bf58b`. Project records and pages were left out, since both 12-03 project reviews read them. Every finding below was read again at the cited lines before it was fixed or written. A, D, G, J, K, L, M and N were confirmed by a failing test or a probe; the rest are static traces. Nothing was run in the app.

## Findings

### A. Another reader of the chat list uses up a usage limit's lift, so the row keeps "Limit reached"

- Status: fixed `bb7e70f3e`
- Where: [usage-limit-lifts.ts:96](/packages/workspace/src/lib/chat/usage-limit-lifts.ts#L96), [chats.ts:270](/packages/workspace/src/lib/chat/chats.ts#L270)
- What: `listChats()` took every lifted chat off the shared list, so naming a chat or the agent's `window` command could take a lift before the live list read it, and the stopped chat's row and note never heard the usage was back.

### B. A reply already under way counts as the usage coming back

- Status: fixed `bb7e70f3e`
- Where: [chats.ts:982](/packages/workspace/src/lib/chat/chats.ts#L982)
- What: answers were counted from when they finished, so one streaming when another chat was refused lifted that chat, whose Continue then failed again.

### C. Instrument's own usage refusal names its reset in a field nothing read

- Status: fixed `bb7e70f3e`
- Where: [usage-limit-reset.ts:28](/packages/workspace/src/lib/usage-limit-reset.ts#L28)
- What: `error.resetsAt` was never read, so the row stood a week while the reply box's note said the limit had reset.

### D. The usage-limit card tells a key holder with a spent balance to wait for a reset

- Status: fixed `efdf73369`
- Where: [describe-message-error.ts:114](/packages/workspace/src/lib/describe-message-error.ts#L114), [message-error.tsx:238](/apps/studio/src/client/components/message-error.tsx#L238)
- What: the usage-limit class also covers a spent OpenAI balance, z.ai's recharge and expired package codes and opencode's credit limits, and the provider's own sentence was hidden for every classified error.

### E. Half an hour on the website with no plan counts as having one

- Status: fixed `25ddae8eb`
- Where: [client.ts:241](/apps/studio/src/electron-main/auth/client.ts#L241), [use-connect.ts:38](/apps/studio/src/client/hooks/use-connect.ts#L38)
- What: the wait's timeout and an RPC failure both ended as "signed-in", which setup read as ready: choosing AI was marked answered, the model step said the plan includes every model, and setup finished with no plan.

### F. "Try Google again" after a failed See plans starts a whole Google sign-in

- Status: fixed `d65b54750`
- Where: [choose-ai.tsx:535](/apps/studio/src/client/components/setup/steps/choose-ai.tsx#L535)

### G. Setup's plan read is never asked again after an error answer

- Status: fixed
- Where: [setup-facts.ts:183](/apps/studio/src/electron-main/lib/setup-facts.ts#L183)
- What: only a network change retried it, and reachability counts any HTTP response as online, so a 5xx left a subscriber on See plans for the launch.

### H. The upgrade introduction can return every launch

- Status: fixed
- Where: [coach-mark.tsx:86](/apps/studio/src/client/components/upgrade-intro/coach-mark.tsx#L86)
- What: a coach mark draws nothing while its target is missing (an extension's side panel in place of the app's), so its button can't be pressed and the intro stays due, opening with its blocking dialog.

### I. The side panel's Files rows open folders that may not exist

- Status: fixed `79c3df807`
- Where: [side-panel.tsx:1296](/apps/studio/src/client/components/window/side-panel.tsx#L1296)
- What: Downloads, Documents and Desktop were joined onto the home folder, which misses OneDrive's folders on Windows and translated ones on Linux; they also showed and then gave way to recent files on first show.

### J. Holding a tab's pickers for an agent can leave its page script installed

- Status: fixed `2ee915689`
- Where: [agent-pickers.ts:64](/apps/studio/src/electron-main/browser-view/agent-pickers.ts#L64)
- What: a setup step failing after the script went in, or the person's input arriving before its id came back, left `print()` and the file pickers answering Cancel in that tab for the rest of the debugger session.

### K. A notification's Allow answers a folder of sign-ins with less than the card says

- Status: fixed `25da6a749`
- Where: [agent-completion-notifications.ts:64](/apps/studio/src/electron-main/lib/agent-completion-notifications.ts#L64)
- What: "Can Instrument use “gh”?" with Allow, where the card shows the folder's place, the agent's reason and what the folder holds.

### L. Printing an SVG runs its scripts with the network open

- Status: fixed `df9d22b1d`
- Where: [print-file.ts:67](/apps/studio/src/electron-main/lib/print-file.ts#L67)

### M. Reports send data piped into a script, and the text an edit replaces

- Status: fixed `cdc8e28b9`, `e535a901c`
- Where: [report-outline.ts:313](/packages/workspace/src/lib/report-outline.ts#L313), [report-outline.ts:640](/packages/workspace/src/lib/report-outline.ts#L640)
- What: a heredoc into `python3 process.py`, `node tool.js -e <data>`, and `edit_file`'s `oldString` (the person's own code) went as written.

### N. Error and crash reports leave app account names in

- Status: fixed `92ce3c2d3`
- Where: [problem-reports.ts:102](/apps/studio/src/electron-main/lib/problem-reports.ts#L102)

### O. A task takes its chat's budget notice and writes the chat's handoff notes

- Status: fixed
- Where: [prepare-model-messages.ts:868](/packages/workspace/src/lib/prepare-model-messages.ts#L868)
- What: the task's history holds the chat's notes up to the fork, so it found the chat's notice, added none of its own, and the only notes path it was told was the chat's.

### P. Each edit to the handoff notes after a rollover adds another copy of the rollover notice

- Status: fixed
- Where: [prepare-model-messages.ts:797](/packages/workspace/src/lib/prepare-model-messages.ts#L797)

### Q. A request note that failed to save drops out of every later request's prefix

- Status: fixed
- Where: [llm-request.ts:382](/packages/workspace/src/logic/llm-request.ts#L382)

### R. A task is told the date again after its own rollover

- Status: fixed
- Where: [date-change.ts:35](/packages/workspace/src/lib/date-change.ts#L35)

### S. Installed builds give a path-only directory entry its whole host

- Status: fixed
- Where: [catalog.ts:555](/packages/workspace/src/lib/apps/catalog.ts#L555), from `5b59e003c` and `21f7ae0cf`
- What: builds before `homePathOnly` drop it while parsing the served directory, so Google Play Console claimed every Play Store page, and later Google Maps every Google search, on every installed build.

### T. Placing a workspace again after a failed start ignores the new folder

- Status: open
- Severity: S4
- Where: [workspaces.ts:558](/apps/studio/src/electron-main/rpc/routes/workspaces.ts#L558)
- What: with the run `placed` on folder A after `startWorkspace()` threw, picking folder B and Continue starts A again.

### U. Re-opening a lost folder can drop a finished setup record

- Status: open
- Severity: S4
- Where: [setup-state.ts:96](/apps/studio/src/electron-main/lib/setup-state.ts#L96)
- What: answers written into the workspace's own record before the computer-wide one is taken in make `carryMachineRecord` keep the new one and delete the old, on the first launch of a build with per-workspace records only.

### V. A link to an app that isn't installed shows as a chip, then turns into text

- Status: open
- Severity: S4
- Where: [inline-link.tsx:350](/apps/studio/src/client/components/inline-link.tsx#L350)
- What: drawn as a chip while `appForLink` is pending, and with `staleTime: Infinity` a link read before the app was installed stays text until reload.

### W. Print's Cancel is matched by Electron's message text

- Status: open
- Severity: S4
- Where: [print-file.ts:96](/apps/studio/src/electron-main/lib/print-file.ts#L96)
- What: `"Print job canceled"` is in Electron 45's binary today; a reworded one turns every Cancel into "Couldn't print the file".

### X. Notes, plus three similar

- Status: open
- Severity: S4
- What: `layer-focus.ts` keeps a `Map` entry for content whose close never fires; `connectBannersAtom` keeps an entry per closed tab; a PDF viewer download with two tabs on the same address goes to Downloads, not the agent's tab. Plus: `setUpAgainIfUnreachable` can rewrite another never-connected app of the same service; the ChatGPT usage split can show the website app's account, not the plan's; an older build reads only `handoff-notes.md`, the accepted mixed-version path.

## Not covered

The first window's empty states and sending a first message, Claude Code's install and sign-in, `upgrade-workspace.ts`'s migration steps, about 150 of the renderer commits in range (the site info card, toolbar strips, tab hover cards, tab groups moving to main, the Word and spreadsheet work), much of `browser-view/` (keyboard without focus, popups, page errors, focus guard), the preload, and the rollover commits the workspace reader listed as not reached.
