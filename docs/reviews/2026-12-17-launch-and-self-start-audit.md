# Launch, self-start and no-way-out audit

Reviewed: snapshot at `604c361a5`

An audit for one class of bug: the app making itself or the computer unusable with no way out for the person. Two incidents set the class. A login shell the app spawns at launch could start the app again, each copy spawning another shell, until macOS ran out of processes (`ac014b949`). A workspace move that ran before any window aborted the process on every launch (`b69724842`). Both were work that runs on every launch, before a window, where one bad condition repeats or multiplies and nothing bounds it, and in both the person could not reach the updater to receive a fix.

Five readers each took one lens: self-start and environment leaks, respawn and retry loops, the launch path, the app's own destructive file operations, and the update path. Everything is traced statically unless a finding says otherwise.

## Triage notes

- **A, B, C are fixed.** A second reader checked A, B, D, F, G, H and J against the cited lines and found each described accurately.
- **D and E are the ones that turn any other launch bug into a stranded install.** The recovery window (a window opened in the app's place after two launches that did not open) answers D once it lands.
- **K, L, O: reproduce before fixing.** Each depends on Windows or installer behavior nobody ran.
- **T through Z came from a second reading of the workspace move** and sit after S. What the app itself makes at a workspace's top level, for deciding G and Y: `.instrument/` with its `.moved-` and `.partial-` siblings, `Files/`, `Projects/`, `Memory/` and `Skills/`, and from earlier builds `Apps/` and `Drafts/`. Everything else there moves too: dotfiles, a `.git`, other programs' folders.
- **M through S are lower:** slow launches, growth, and conditions that need an unusual setup.

## Findings

### A. The registry lock and the move lock spin forever, before the single-instance lock, on a lock that can't be made or read

- Status: fixed `568eec90d`
- Impact: critical (the app never opens, one core pinned per launch attempt, every further launch joins it)
- Where: [workspaces.ts](/apps/studio/src/electron-main/lib/workspaces.ts) `withRegistryLock`, [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts) `withMoveLock`
- What: `withRegistryLock` skipped both its two-second deadline and its wait whenever the lock file could not be created for a reason other than existing (a data folder that can't be written, a full disk that refuses the create) or a stale lock could not be removed. `withMoveLock` looped without waiting on a lock that exists and can't be read.
- Verification: the registry loop body, copied, was still looping after six seconds against a read-only folder. Both tests show 5000 tries against the code before the fix.

### B. Apps opened from the app inherit the runtime bin folder on PATH, so `node` in their shells is the app

- Status: fixed for `open` and `xdg-open` in `30610f63d`; open for `shell.openPath` on Windows and Linux, which takes no environment
- Impact: high (the app comes forward or reopens from any new shell in a terminal or editor opened from it; before `ac014b949` that launch also ran the PATH read with the same PATH, a way into the process loop)
- Where: [open-path.ts](/apps/studio/src/electron-main/lib/open-path.ts), [open-external.ts](/apps/studio/src/electron-main/lib/open-external.ts), [utils.ts](/apps/studio/src/electron-main/rpc/routes/utils.ts), [setup-bin-directory.ts](/apps/studio/src/electron-main/lib/setup-bin-directory.ts)
- What: main's PATH starts with the runtime `bin/`, and `open` hands the caller's environment to an app that was not already running. A shell there whose rc files run `node` with no other Node ahead of it (nvm's `nvm use`) starts the app.
- Fix for the rest: the PATH programs run with as a workspace value, with main's environment left as launched ([the host move](/docs/plans/workspace-in-its-host-process.md), stage A item 5).

### C. The PATH read's mark outlives the read, and a launch carrying it exits silently

- Status: fixed `7431bb082`
- Impact: medium (the app never opens from a terminal or session whose rc files left something running during the read)
- Where: [shell-path-probe.ts](/packages/workspace/src/lib/shell-path-probe.ts), [boot.ts](/apps/studio/src/electron-main/boot.ts)
- What: the mark `ac014b949` sets stayed in the environment of a tmux server, an editor daemon or an imported session environment, and any later launch from there exited before the log. The mark is now a time, honored for a minute.

### D. The updater starts only after the workspace opens, so a launch that dies earlier never reaches a fix

- Status: fixed (a launch that threw, two in a row that died or hung until quit, or one more since the recovery window was up, opens that window in a process of its own, with Check for updates and Download)
- Impact: critical (no way out without reinstalling by hand)
- Where: [index.ts](/apps/studio/src/electron-main/index.ts) (`await startWorkspace()` ahead of `createStudioAppUpdater` and `pollForUpdates`), [boot.ts](/apps/studio/src/electron-main/boot.ts), [handle-boot-failure.ts](/apps/studio/src/electron-main/lib/handle-boot-failure.ts)
- What: before the first update check a launch must get through the Velopack hook, the keychain check, all of `setup-environment.ts` (a pending move, the settings and machine-data migrations), the single-instance lock, `setupBinDirectory` and the workspace actor's start. A crash, hang or throw in any of them repeats on every launch. The failure dialog offers no update or download, and on Windows a fix already downloaded is not applied at launch.
- Fix: a path to the updater that needs none of that. The recovery window is one; an update check that starts before the workspace opens is another.

### E. Nothing brakes a bad release

- Status: open (a list of blocked versions was planned and dropped, for the reasons in [blocking a bad release](/docs/plans/blocking-a-bad-release.md); [withdrawing a release](/docs/architecture/releasing.md#withdrawing-a-release) stops copies that have not downloaded)
- Impact: critical together with D
- Where: [update-status.ts](/apps/studio/src/electron-main/lib/update-status.ts), [create-app-updater.ts](/apps/studio/src/electron-main/lib/create-app-updater.ts), [update-velopack.ts](/apps/studio/src/electron-main/lib/update-velopack.ts), [idle-restart-policy.ts](/apps/studio/src/electron-main/lib/idle-restart-policy.ts)
- What: a release installs unattended on macOS and Windows once the person steps away. Reverting the feed does not withdraw a build already staged, which still installs on the next quit. No version can be blocked or required remotely, no rollout is staged, and downgrades are off, so the only lever is a higher version, which a build that dies at launch cannot fetch.
- Fix: decide which of a staged rollout, a blocked-version list read before install, and an install that re-checks the feed is worth having.

### F. A workspace move past its records copy has no attempt cap and copies again from nothing before any window

- Status: fixed (a failed step is counted, and the fourth launch to find three gives up what is left; it is said only in the log)
- Impact: high (the app does not open for the length of the copy on every launch, or ever on a hang)
- Where: [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts) (`copyAttempts` around step 1 only, `moveTheRest` at step 4, the outer catch), [move-entry.ts](/packages/workspace/src/lib/move-entry.ts)
- What: only step 1 counts attempts. A throw or a forced quit in steps 4 to 6 (one locked file, a full target, a name the target can't hold) leaves the move pending, and the next launch deletes the partial copy and starts over, synchronously, before the lock or a window. A failure step 1 survives resets its own count, so a full target recopies the records on every launch. No screen shows or cancels a pending move.
- Fix: count every step, give up after two as step 1 does, and say so once the app is open.

### G. Moving the workspace moves everything at the old folder's top level, and the confirmation names only chats

- Status: open (the confirmation says "your chats and files" since the fix for W; what moves is unchanged)
- Impact: high (the person's own files relocated unasked; across volumes the originals are removed after the copy)
- Where: [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts) `moveTheRest`, [storage-section.tsx](/apps/studio/src/client/components/settings/storage-section.tsx)
- What: `moveTheRest` moves every top-level name but `.instrument`. Where the workspace is a folder picked "as it is" with the person's files already in it (Documents is only warned about), a later Move takes all of them, and Settings says "Instrument will restart to move your chats there."
- Fix: a product decision: move only what the app made, or say what will move and how much before the restart.

### H. The agent's `python`, `uv`, `pip` and `git` put `bin/node` on PATH without `ELECTRON_RUN_AS_NODE`

- Status: fixed (`nodeExecEnv` merged at the three spawn sites; `pip` and `uvx` run through `uv`'s)
- Impact: medium (a script or git hook that calls `node` starts the app: the window comes forward, the call returns nothing and exits 0)
- Where: [python.ts](/packages/workspace/src/lib/shell-commands/python.ts), [git.ts](/packages/workspace/src/lib/shell-commands/git.ts), [uv.ts](/packages/workspace/src/lib/shell-commands/uv.ts), [pip.ts](/packages/workspace/src/lib/shell-commands/pip.ts)
- What: `nodeExecEnv` is merged for `node`, PATH programs, ffmpeg, 7-Zip and office, and not for these four.
- Fix: merge it there, or on macOS and Linux make `bin/node` a two-line launcher that sets the variable, as `npx` and `pip` are, which covers every PATH leak there at once.

### I. A throw while the workspace opens lands before any handler

- Status: fixed (`boot.ts` catches a throw while `before-ready` and `setup-environment` load and hands it to `handleBootFailure`, which notes it so the next launch opens the recovery window)
- Impact: medium (a raw JavaScript error dialog and a process with no window and no lock, on every launch while the file stays as it is)
- Where: [setup-environment.ts](/apps/studio/src/electron-main/setup-environment.ts) (`openWorkspace()` at module scope), [before-ready.ts](/apps/studio/src/electron-main/before-ready.ts)
- What: crash diagnostics and `handleBootFailure` are registered after the `setup-environment` import. Inside it, the machine preferences store rethrows any read error but a missing file, and `claimUnplacedMachineDir` renames and makes folders bare.
- Verification: the handlers' order was read; the store's throw was read in the library, not run.

### J. The update install at setup's folder step has no cap across launches

- Status: fixed (counted with the automatic restart's two attempts per version)
- Impact: medium (the app keeps quitting under the person while they pick a folder)
- Where: [index.ts](/apps/studio/src/electron-main/index.ts) `installAtFolderStep`, [idle-restart-policy.ts](/apps/studio/src/electron-main/lib/idle-restart-policy.ts)
- What: "one try" is per launch. The idle restart records attempts and stops at two; this path records none, so an install that fails and brings the old version back is tried again within 30 seconds of every launch.
- Verification: that a failed install relaunches the old version is taken from the updater doc, not observed.

### K. On Windows a cleanup failure after an update passes its check deletes the package, and it downloads again every hour

- Status: open
- Impact: medium (no update ever installs on that machine, silently)
- Where: [update-signature.ts](/apps/studio/src/electron-main/lib/update-signature.ts), [update-velopack.ts](/apps/studio/src/electron-main/lib/update-velopack.ts)
- What: the unpacked copy is removed in a `finally` with no retries over about 170 new executables; one still held by a scanner throws, the passed check becomes a rejection, and the caller deletes the good package. The retry is the hourly poll, with no backoff or cap.

### L. The move lock waits with no timeout on a dead launch's reused pid

- Status: open
- Impact: medium on Windows, where pids are reused quickly and helper processes run as the same program
- Where: [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts) `withMoveLock`, [workspaces.ts](/apps/studio/src/electron-main/lib/workspaces.ts) `liveHolderOf`

### M. Every registry path is resolved synchronously, several times, before any window

- Status: open
- Impact: low to medium (a slow or hung launch with nothing on screen while any registered folder is on a share that is unreachable but not cleanly gone)
- Where: [path-identity.ts](/apps/studio/src/electron-main/lib/path-identity.ts), [workspaces.ts](/apps/studio/src/electron-main/lib/workspaces.ts)

### N. The registry is rewritten every launch without a sync, and a damaged store resets silently

- Status: open
- Impact: low to medium (after a power cut the app asks for its folder as if it were lost; a store that fails to parse is replaced by defaults on its next write, with no copy kept)
- Where: [workspaces.ts](/apps/studio/src/electron-main/lib/workspaces.ts), [preferences.ts](/apps/studio/src/electron-main/stores/workspace/preferences.ts)

### O. A chat delete interrupted mid-trash leaves a note that drops the chat from sync

- Status: fixed
- Impact: medium (the chat is passed over by the copier, or an hour later removed from the workspace folder with no Trash entry)
- Where: [trash-chat.ts](/packages/workspace/src/lib/trash-chat.ts), [copier.ts](/packages/workspace/src/lib/local-records/copier.ts)
- Verification: reproduced by a test that ends the app between the note and the move. A launch drops the note of any chat still in the local copy, and the copier drops one an hour old in place of removing the chat.

### P. Disk use that only grows

- Status: open
- Impact: low
- What: a skill environment per hash of the skill's files, never pruned ([skill-environments.ts](/packages/workspace/src/lib/skill-environments.ts)); the uv, pnpm and npm caches under the runtime folder; work folders of chats deleted on another computer ([work-dir-reap.ts](/packages/workspace/src/lib/chat/work-dir-reap.ts)).

### Q. A staged update installs while the system shuts down or logs out

- Status: open
- Impact: low probability, high cost if the swap is cut short
- Where: [unattended-quit.ts](/apps/studio/src/electron-main/lib/unattended-quit.ts), [update-velopack.ts](/apps/studio/src/electron-main/lib/update-velopack.ts)

### R. `ELECTRON_RUN_AS_NODE` reaches apps a PATH program starts, and the person's `NODE_OPTIONS` reaches the records copier

- Status: open
- Impact: low (an Electron app the agent opens starts as bare Node and exits; a copier that exits at start is retried every 30 seconds and chat records never reach the workspace folder)
- Where: [path-program.ts](/packages/workspace/src/lib/shell-commands/path-program.ts), [records-copier.ts](/apps/studio/src/electron-main/lib/records-copier.ts)

### S. Smaller ones

- Status: open
- `watchFolder` re-arms a failing watcher every 150 ms with no backoff ([folder-watch.ts](/packages/workspace/src/lib/folder-watch.ts)).
- A relaunch on Windows and Linux replays the link or file the app was started with ([relaunch.ts](/apps/studio/src/electron-main/lib/relaunch.ts)).
- A restart while the updater reads busy quits plainly with an update still staged ([relaunch.ts](/apps/studio/src/electron-main/lib/relaunch.ts)).
- `INSTRUMENT_TEST_COPY` naming a folder that is not the app's deletes `bin`, `uv` and `skills` in it ([runtime-dir.ts](/apps/studio/src/electron-main/lib/runtime-dir.ts)).

## The workspace move, read again

A sixth reader took the move alone, end to end, after F and G. Probes ran on macOS with a second volume made from a disk image; Windows and Linux were read.

### T. A pipe in the person's files hangs a move across volumes on macOS, and a socket fails it

- Status: fixed (a folder with either in it is copied entry by entry, which leaves them out)
- Impact: critical with a pipe (the app never opens again), high with a socket (the move fails on every launch)
- Where: [move-entry.ts](/packages/workspace/src/lib/move-entry.ts) `copyEntrySync`
- What: `ditto` waits forever on a named pipe nothing writes to and exits 1 on a socket (a dev server's stale `dev.sock` in a project). The copy runs before any window.
- Verification: both run against `ditto`; the pipe held it until it was killed.

### U. A copy from a case-sensitive volume to one that folds case merges two names into one file, and the original is deleted

- Status: fixed (a `ditto` copy with fewer entries than the original throws before anything is set aside)
- Impact: high, narrow (one file's contents lost for good)
- Where: [move-entry.ts](/packages/workspace/src/lib/move-entry.ts) `copyEntrySync`, `moveEntrySync`
- Verification: `Notes.md` and `notes.md` on a case-sensitive APFS image became one file and `ditto` exited 0; with the check the copy throws. A copy to exFAT, where `ditto` adds `._` files, passes.

### V. A second launch finishes a stuck move's later steps under the running app

- Status: fixed (every step left waits while another live process has the workspace open)
- Impact: medium (on Windows and Linux, where a shortcut or a sign-in link starts a process: the folders chats are working in move from under them)
- Where: [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts) `makeMove`
- What: the stand-down for a live holder covered only the steps before the registry entry names the target. The move runs ahead of the single-instance lock.

### W. What a move that stops partway leaves behind

- Status: fixed
- Impact: medium
- Where: [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts)
- What: stored paths were written only when the whole old folder had moved, so what did move was still named by its old path; a `<name>.moved-*` aside whose delete had failed was carried into the target as a folder of its own on the next try; and a move given up left its partial copy beside the target, and the original's records set aside in the old folder, for good.

### X. Off macOS, a link the target can't hold is left out of the person's files

- Status: open (said in the log since the fix for W; the link is still left out, as it is for the records)
- Impact: medium (a package manager's or a virtualenv's links gone on a network share, or where the account may not make symbolic links)
- Where: [move-entry.ts](/packages/workspace/src/lib/move-entry.ts) `copyLinkSync`

### Y. A workspace moved out of the app's own data leaves its finished work and projects in the home folder's Instrument folder

- Status: declined (the folder plan's rule stands: finished work the old output folder holds stays where it is, and nothing is lost)
- Impact: low. Setup's folder step comes up for every workspace still in the app's data and offers the folder in Documents, so this takes an install whose finished work is in the home folder's Instrument folder (first used after `57d155235`, not opened since `9246172a7`), or a person who picks another folder; the Files folder then looks empty after the move
- Where: [create-workspace-actor.ts](/apps/studio/src/electron-main/lib/create-workspace-actor.ts) (`outputDir`), [workspace-move.ts](/apps/studio/src/electron-main/lib/workspace-move.ts) `moveTheRest`
- What: for a workspace in the app's data, `Files/` and new `Projects/` are in the home folder's Instrument folder, which the move does not take; afterwards both are read from the workspace folder.

### Z. Nothing in the app says a move stopped or was given up, and a second Move replaces one still pending

- Status: open
- Impact: low to medium (the reasons are in the log only; a pick made while an earlier move is unfinished drops what that move had left to do)
- Where: [open-workspace.ts](/apps/studio/src/electron-main/lib/open-workspace.ts), [workspaces.ts](/apps/studio/src/electron-main/rpc/routes/workspaces.ts) `move`

## Checked and found bounded

The workspace host (three restarts, growing delays), the records copier (one restart per 30 seconds), the workers, renderer reloads, the idle restart (two attempts per version), the updater's polling, port binds, agent request retries, crash reporting and logging, the pending move's and the machine-data move's stand-down while a live process has the workspace open, the app's own recursive deletes (the `studio/no-junction-following-fs` rule and the helpers in `move-entry.ts`), chat and workspace deletes (to the Trash), and migrations at launch (each caught and retried on the next).
