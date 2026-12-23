# Beta 109 on Windows and Linux

Reviewed: snapshot at 6ce131dad (v2.0.0-beta.109), run end to end on the Windows test host and the Linux test host

An end-to-end pass of the packaged app rather than a read of the code: a fresh-identity preview build of the release commit on each host (so every launch is a first launch), plus the installed release updating itself to beta 109. Each host was driven by an agent through CDP inside the app and the desktop driver outside it, signed in to Instrument through the system browser and running on Instrument's own models. Findings are what the runs turned up; each still needs its cause confirmed in the code before a fix.

## Checked

| Check | Windows | Linux |
| --- | --- | --- |
| A. Update from the installed release | passed: beta.103 to 109, bell says it updated; "Installing…" rather than "Restarting" since 103 predates that label | passed: deb beta.102 to 109, admin password asked (D) |
| B. First launch, setup and sign-in | passed: sign-in through Chrome, Claude Haiku picked, no trial offered ("Your plan includes all of these") | passed: Google sign-in returns through the loopback callback; Auto on the trial, Haiku not offered |
| C. A working session, quit and relaunch | failed: the in-app browser is dead all first session (I); the rest passed, and the quit prompt named the running command | passed: native Python, Node, `file`; a task stopped by quit comes back failed, as it should |
| D. Background processes | passed: `kill` takes the whole process tree | passed: `kill` takes the whole process tree |
| E. Sandbox canaries | n/a | passed: `.ssh` and home writes refused, a declined folder stays closed through a symlink, nested bwrap and `xdg-open` explained |
| F. Shell regressions (drive paths, `.cmd`, `npx`, sandbox warning) | passed: `git init C:\Users\<user>\pwned` refused, `rg` refused under Documents in both spellings, `.cmd` argument with `&` intact, `npx` runs, no sandbox warning because MXC works | n/a |
| G. Folder grant through the system picker | passed | passed: portal picker from setup's folder step |
| H. Links from outside the app | passed: each build takes only its own scheme, file and new-chat links both open | partly: new-chat links work, file links do nothing (B), previews get none (E) |
| I. Notifications | passed: task-finished toast and Settings sample | passed: Settings sample and task-finished notification |
| L. Dictation | passed: granted, records and stops cleanly | n/a |
| M. Mouse thumb buttons | passed: real back and forward buttons move between tabs | n/a |

## Findings

### A. Quitting by signal with work running never quits or tears down

- Status: fixed
- Where: [create-workspace-actor.ts:352](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L352)
- What: on Linux, SIGTERM (what a logout or shutdown sends) reaches `before-quit`, and the packaged build's quit approval opens the "Quit with work running?" dialog, which nobody answers. Both stops with a job running were SIGKILLed after the 10 s grace with no `Quit teardown` line, so tasks were not stopped with a record and teardown never ran. An idle stop tears down and exits in 2 s. A quit no one asked for in the app should skip the prompt.
- Note: the first fix (`registerUnattendedQuit`, SIGTERM/SIGINT/SIGHUP through `process.on` once the app is ready) passed its unit tests and failed in the packaged Linux preview: no `Unattended quit` line, and the process's caught-signal mask still showed Chromium's one-shot shutdown handler, which calls the ordinary quit and waits on the prompt.
- Packaged run: a Linux preview of the fix, with a background job and a task running, logged `Unattended quit: SIGTERM`, then `Quit teardown: started` through `exiting` and exited within a second, the job gone and the task recorded as "Interrupted when the app closed"; SIGINT the same, and idle SIGTERM and SIGHUP exited within a second after `Unattended quit`.

### B. An `instrument://file/` link does nothing on Linux

- Status: not a defect
- Where: [outside-links.ts:110](/apps/studio/src/electron-main/lib/outside-links.ts#L110) (a guess: the `openFile` path from here to the window's `openFile` handler)
- What: with the installed app running, `gio open instrument://file/~/e2e-b109/stats.py` (an existing file, folder never refused) opened no tab, toast or window and logged nothing, while a new-chat link in the same session landed in the composer.
- Note: the link never reached the app. Sent as `systemd-run --user gio open …`, the unit's main process is `gio`, which returns as soon as it has started the app's second launch; the unit then stops and systemd kills that launch before it hands the link over. Rerun on the installed beta.109, file, folder and new-chat links all did nothing that way, and all opened when sent with `-p ExitType=cgroup` or by running the app with the link directly. The path reads correctly on Linux, and a link a browser or another app opens is not killed this way. Every link that reaches the app now logs what came of it under `(outside-link)`, and the Linux test skill says how to send one.

### C. Closing the only tab quits the app on Linux

- Status: not a defect
- Where: [index.ts:450](/apps/studio/src/electron-main/index.ts#L450)
- What: closing the last tab (a "Not found" tab here) closed the window, and `window-all-closed` quit the app without asking. Whether closing the last tab should close the window at all is the question.
- Note: Chrome on Windows and Linux does the same: closing the last tab closes the window, and the browser exits with no windows left. The app follows the browser it looks like.

### D. A deb update asks for an administrator password with the app gone from the screen

- Status: fixed
- What: "Install now" runs `pkexec dpkg -i`, so for over a minute the only thing on screen was polkit's password dialog, with no app window and no "Restarting" state. Someone who cancels or doesn't know the password gets no word from the app. The relaunched app came back up outside the test host's service, which may only matter to the test tooling.

### E. Preview builds receive no `instrument://` links on Linux

- Status: not a defect
- Where: [index.ts:123](/apps/studio/src/electron-main/index.ts#L123)
- What: an unpacked preview has no `.desktop` file, so `setAsDefaultProtocolClient` registers nothing and links go to the installed app. Likely acceptable for previews; it means link checks on Linux need the installed build.
- Note: an unpacked preview has no desktop entry to register a scheme through; link checks on Linux use the installed build.

### F. The agent can't read a local HTML page through its browser tab

- Status: not a defect
- What: `instrument tab open` on a local `report.html` opened it as a file tab, and `instrument tab read` answered that it "is not a page". For `https://example.com` the agent opened a tab but read the page with curl and `web_fetch` instead.
- Note: a path given to `instrument tab open` opens the file's own viewer, not a page, and `tab read` on it says so and points at reading it by its path, which the agent can since it named that path; `agent-browser open <path>` is the way to the rendered page. The `example.com` half is very likely finding I: on a first session no guest attaches, so the tab never had a page to read and the agent fell back to fetching it.

### G. A `&` inside `bash -c` in a background command never ran (low confidence)

- Status: fixed
- What: `bash -c 'sh -c "sleep 900" & python3 … & while true; do date >> bg.log; sleep 5; done'` showed as running in `jobs`, but `bg.log` was never created on the host. Possibly the just-bash `bash -c` running the inner `&` in the foreground. Not reproduced.
- Note: reproduced on macOS with `run-bash`. A bare `bash -c` or `sh -c` is just-bash's own interpreter, which parses `&` and runs the statement in the foreground like any other, so `sh -c "sleep 900"` held the loop for 15 minutes. `/bin/bash -c` is the computer's bash and backgrounds as expected. The bash tool already refused a non-trailing `&` at the top of a call, but did not look inside a script handed to `bash -c`, `sh -c` or `eval`; it now refuses an `&` there too ([background-ampersand.ts](/packages/workspace/src/lib/background-ampersand.ts)).

### H. The ChatGPT account store can't be read on Linux

- Status: superseded `7d152d594`
- What: every launch after sign-in logged `(chatgpt-account) Failed to read the ChatGPT account store Error: Encryption is not available` four times. No visible effect in this run, and Instrument sign-in survived restarts; a ChatGPT sign-in on Linux was not tried.
- Declined because: Linux without a usable keyring has no encryption for Electron's `safeStorage`, which every Electron app meets the same way; the line is noise with no effect seen.
- Note: the keyring was not the cause. After an unclean exit the problem report was built before the app was ready, when `safeStorage` cannot decrypt on any platform; finding R moved it to after ready.

### I. The in-app browser is dead for the whole first session after setup

- Status: fixed
- Where: [app-window.ts:303](/apps/studio/src/electron-main/windows/app-window.ts#L303), [create-workspace-actor.ts:113](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L113)
- What: on a first launch the app window opens during setup, before any workspace exists, so `getBrowserViewManager()` is still undefined when the window binds itself as the browser's host. The manager is created later with the workspace and never binds the window already open, so no guest ever attaches: the Browser rail hangs on "Opening browser…" and `agent-browser open` fails after about 15 s with "The browser did not open a page". Quitting and relaunching fixes it. Seen on Windows; nothing in the path is platform-specific, and finding F on Linux may be the same thing.
- Note: [cdp-task-bridge.ts:375](/packages/workspace/src/logic/server/routes/cdp-task-bridge.ts#L375) drops the `createTarget` error without logging it, so main.log had nothing for the agent's attempts.
- Note: the browser manager is the app's, made by whichever of the window and the workspace asks for it first, so the order setup opens them in doesn't matter. A workspace switch or move relaunches the app, so it never met this.

### J. The sign-in callback leaves its token in the browser's address bar and history

- Status: fixed
- What: after Google sign-in, Chrome on Windows keeps `127.0.0.1:<port>/auth/callback/instrument?state=…&token=…` in its address bar and history. First seen on 10-12 in Brave and still there.

### K. Setup's model step repeats the provider's name

- Status: declined
- What: "Pick your main model" shows "Claude  Claude Haiku".
- Declined because: the model picker shows provider then model ("Claude", "Claude Haiku") by design.

### L. A preview's version pill says "prod"

- Status: fixed
- What: the pill reads "prod 2.0.0-beta.109" beside the "Preview · b109-131" chip.

### M. Windows toasts carry Electron's default app identity

- Status: fixed
- What: toasts register as `electron.app.Instrument` and `electron.app.Instrument Preview (<name>)`. A guess, not checked: the app never calls `app.setAppUserModelId`.
- Note: confirmed. The installer stamps the build's appId (`com.finalpoint.instrument`, or `com.finalpoint.instrument.preview.<name>`) on its shortcuts, and the Windows test host's desktop shortcuts still carry it, but Electron's toast setup rewrites the Start menu's `<product name>.lnk` with the process's own ID the first time it runs, so every Start menu shortcut of a build that had run read `electron.app.…`. The packaged app on Windows now takes the appId, so the shortcut the installer wrote and the one Electron keeps agree.

### N. A task's toast doesn't show on Windows while the app has never been in front

- Status: fixed
- Where: [agent-completion-notifications.ts:228](/apps/studio/src/electron-main/lib/agent-completion-notifications.ts#L228)
- What: in the rerun, with the default "Not focused" setting, a finished task's toast never reached Windows' notification store while the app sat behind Chrome without having been the foreground window that session (twice, once per launch). Bringing the app forward once and back behind Chrome made the next one arrive, and "Always" always did. The likely cause is `BrowserWindow.getFocusedWindow()` answering non-null for a window Windows never activated. Medium confidence; seen from a scheduled-task launch, which a launch at login or one held back by Windows' foreground lock would resemble.
- Note: confirmed. A window that asks to come forward (`show()` or `focus()`) while another app holds the foreground is refused the foreground but still made its thread's active window, and from then on `BrowserWindow.getFocusedWindow()`, `win.isFocused()` and the page's `document.hasFocus()` all say focused, with no blur, until the window is brought forward and left. On the test host, a bare Electron window that called `focus()` behind Chrome read focused on all three for as long as it was watched while `GetForegroundWindow()` named Chrome, and the preview, started behind Chrome, read `document.hasFocus()` true with Chrome in front and showed no toast for a finished turn. No Electron or page signal tells the two apart, so on Windows, when Electron says focused, the app asks the OS which process owns the foreground window (a PowerShell start, about 350 ms) before holding a toast back.

### O. A link followed by inline code's closing backtick keeps the backtick

- Status: fixed
- Where: [link-text.ts:28](/apps/studio/src/shared/link-text.ts#L28)
- What: a message with `` `agent-browser open https://example.com` `` made a link to ``example.com` `` and its title lookup failed (`host: 'example.com`'`).

### P. Opening a page in the Browser rail throws an uncaught undici assertion

- Status: fixed
- Where: [content-blocking.ts](/apps/studio/src/electron-main/browser-view/content-blocking.ts) (`loadEngine`)
- What: `AssertionError: assert(!this.paused)` from undici's `Parser.finish` / `onHttpSocketEnd`, twice, about 100 ms after opening example.com, shown at the next launch as "2 server exceptions". Also in beta 109's own logs, so it predates these fixes.
- Note: not the page. Opening the browser for the first time, or a week after the last time, builds the ad blocker's engine from its published lists with Node's `fetch`, and the two from easylist.to answer `Connection: close`. When such a socket ends while backpressure has the parser paused, the undici Node bundles asserts from the socket's `end` handler, uncaught (nodejs/undici#5360, fixed upstream in undici 8.10). On the Windows test host both exceptions came about a second before `content-blocking-engine.bin` was written, in the installed app and in the preview alike; a busy-looped Node 24 fetching easylist.to reproduced the same stack three times in 55 rounds. The lists now come over Electron's own network stack, which undici is not part of.

### Q. Waking a sleeping tab logs a refused auto-attach

- Status: fixed
- Where: [cdp-bridge.ts](/packages/workspace/src/logic/server/routes/cdp-bridge.ts) (`frameAutoAttach`)
- What: `sendCommand error … Target.setAutoAttach error=Target filter should be empty when disabling auto-attach` when a sleeping guest wakes. Also in beta 109's own logs.
- Note: when the agent's last connection to a tab closes, the bridge turns the page's frame auto-attach off, and it sent the frames-only filter with `autoAttach: false`, which the browser refuses; an agent's own `setAutoAttach` off got the same filter. A command to a sleeping tab wakes it first, hence the wake just before each line. Turning it off now carries no filter.

### R. A launch after an unclean exit reads the ChatGPT accounts before they can be decrypted

- Status: fixed
- Where: [register-crash-diagnostics.ts](/apps/studio/src/electron-main/lib/register-crash-diagnostics.ts) (`registerCrashDiagnostics`)
- What: found in the log sweep. Every launch whose previous session did not exit cleanly logged `(chatgpt-account) Failed to read the ChatGPT account store Error: Encryption is not available` four times, on Windows as well as Linux, where `safeStorage` always works once the app is ready: 4 per unclean launch in beta 103, 109 and the preview on the Windows test host, 12 for 3 on the Linux test host, which is the line H saw and put down to a missing keyring. The problem report for that session was composed at module load, before ready, and its redactor asks the ChatGPT store who is signed in, so the report was redacted without that account's email or name.
- Note: the report is now composed once the app is ready. The Instrument account's own email is still unknown at that point, which is S.

### S. The report of an unclean exit is redacted without the Instrument account

- Status: fixed
- Where: [get-signed-in-user.ts:39](/apps/studio/src/electron-main/lib/get-signed-in-user.ts#L39) (`knownSignedInPeople`)
- What: found reading R's cause. The redactor learns the Instrument account's email and name only from the in-memory query cache of `users.getMe`, which nothing fills until the app asks the API after ready, so the problem recorded for an unclean exit at launch leaves that account's email and name in its details and events wherever the log tail or an exception carries them. Grok accounts are not asked at all. The session store keeps only tokens, so the likely fix is to redact again when a report is shown or sent, by which time `getMe` has answered.
- Note: a waiting problem is now redacted again whenever the bell reads it and before it is sent automatically, with everyone signed in at that moment: the Instrument account asked for (10 s at most), every ChatGPT and Grok account kept, and the Claude account as Claude Code names it. The dialog sends what the bell handed it, so Show details and Send stay one string. An automatic send while signed in to an account that could not be named waits in the bell. The problem's title, the uncaught throw's message, was not redacted at all and now is.

### T. An unreadable key store logs a full stack on every read

- Status: fixed
- Where: [chatgpt-account.ts:340](/packages/workspace/src/lib/model-access/chatgpt-account.ts#L340), [grok-account.ts:262](/packages/workspace/src/lib/model-access/grok-account.ts#L262), [provider-configs.ts:67](/packages/workspace/src/lib/model-access/provider-connections.ts#L67), [app-credentials.ts:58](/apps/studio/src/electron-main/stores/workspace/app-credentials.ts#L58), the session store's `decodeSessionFile`
- What: found in the log sweep. A Linux preview started on a data folder carried over from an earlier preview, whose keys were encrypted under the other build's keyring entry, logged 296 errors in its first two minutes, every one `Error while decrypting the ciphertext provided to safeStorage.decryptString` with its stack: conf reads and decrypts the file again on every `get`, and each store's `deserialize` logs each failure. The setup was the test's doing, but a reset keyring or a changed Windows password does the same to a real install. Each store could log an unreadable file once per launch; whether the app should also say the sign-ins were lost is a separate question.
- Note: every key store (provider keys, the session, ChatGPT and Grok accounts, app credentials and app sign-ins) now reads through one `keyFileDeserializer` in [key-file.ts](/apps/studio/src/electron-main/lib/key-file.ts), which remembers a file it could not read by its contents: one log line, saying what reads as gone and why, then the same file answers empty without being decrypted again until it changes. The app acts signed out of what the file kept, and the file stays on disk untouched; signing in again or adding the key again writes over it, and that reads back. The app still says nothing on screen about the lost sign-ins.

## Rerun after the fixes

A fresh preview of b2f9926a8 on the Windows test host: I passed in the same first session (the Browser rail and `agent-browser open` both loaded example.com), J passed for the address bar though Chrome's history still keeps an untitled row with the spent token, L read "preview", and M put Settings' test toast and the Start menu shortcut under the build's own app ID. On the Linux test host: I passed in the same first session, B passed with the link launched directly (and the new `(outside-link)` lines said what each link did), L read "preview", J's address bar was clean in Firefox too, and A failed (see its note).

## Not covered

- Files on Windows (This PC, network share, exFAT), visible chat folders, crash report and shutdown, Controlled Folder Access: left out of this pass's scope.
- No trial was offered on either host to the test account, so the trial step went unseen.
- Linux: Haiku 5.5 was not offered among Instrument's models, so the run used Auto. Desktop screenshots failed through the desktop driver, so outside-app checks there rest on accessibility trees.
- Linux has a virtio GPU only, so nothing GPU-related was exercised there.
