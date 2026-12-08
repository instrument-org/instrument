# Keep the agent's package installs out of synced folders

Status: done. Steps 1 to 3 are built (`dependency-folder-sync.ts`); step 4 was dropped.

## Problem

A project folder in iCloud Drive (Desktop & Documents sync included), Dropbox or OneDrive gets every file an install writes: a `node_modules` or `.venv` is tens of thousands of small files, which the service then uploads. On one Mac a coding agent's installs in Documents left iCloud about 50,000 uploads behind, and every app with files in iCloud waited behind them ([finding](../findings/icloud-backlog-freezes-the-app.md)). No sync service skips dependency folders on its own.

What already stays out: a chat's work folder (`~/.instrument/work/`), the pnpm store, the npm and uv caches and `__pycache__` (the runtime folder), and a `pip install` with no `.venv` nearby, which lands in the work folder (`nearestVenv`). The system prompt asks the agent to install, build and run a project from a copy in its work folder (`model-text/system-prompt.ts`), which is advice the model can skip. What still lands in a synced project folder: `pnpm install`/`add` in it (`pnpm-outside.ts`, `shell-commands/pnpm.ts`), `uv sync`/`uv venv` in it (`shell-commands/uv.ts`), and npm, yarn or bun the person installed.

## Decision

When Instrument's own `pnpm` or `uv` is about to make `node_modules` or `.venv`, it makes the folder empty first, marks it so the sync services skip it, then installs. It marks wherever the folder is, so a project moved into a synced folder later stays covered; the marks do nothing anywhere else. Pi marks its own extension folder the same way (`markPathIgnoredByCloudSync` in its coding agent).

- iCloud Drive: the `com.apple.fileprovider.ignore#P` extended attribute (macOS 12.3 and later; undocumented by Apple).
- Dropbox: the `com.dropbox.ignored` extended attribute (documented by Dropbox), `user.com.dropbox.ignored` on Linux.
- OneDrive and others with no ignore: nothing known to work; on a Mac the attributes are set anyway, and the command's output says the folder can upload.

A folder that already has files is never marked: marking a folder the service already holds removes it from the service and from the person's other devices. The exception is a folder that was marked before the command and that the command replaced: uv deletes and remakes `.venv` when it rebuilds one (`--clear`, a new Python), so the new one is marked after the command. A folder made for an install that wrote nothing is taken away again, since `node_modules` alone makes a folder a project to pnpm.

Only where a cloud service syncs the project (`cloudServiceOf` in the workspace package's `cloud-service.ts`, which Studio uses too) does the command's output get a note to the agent: that the folder was kept out (the first time only), or, for a service no mark is known to work for or a folder the chat may not write, that it can upload and the install belongs in a copy in the work folder. A dependency folder that already synced gets no note: removing it would also remove it from the person's other devices, which is not the agent's call.

## Not doing

- Suggesting a local folder for a new project when the Instrument folder syncs (step 4): with installs kept out wherever they are, a project's own files belong where the person keeps them.

- Moving installs out of the project by default: `node_modules` can't move for Node's resolution, and a `.venv` elsewhere surprises editors.
- Detecting a backlog after the fact: there is no public API for iCloud's upload queue.
- pnpm's global virtual store (only links in `node_modules`): experimental.
- Catching installs by programs Instrument didn't start (another agent, the person's own terminal).

## Steps

1. Done, on macOS 27.0.1 with iCloud Drive, checked from a second Mac on the same account. On a macOS test host with Desktop & Documents in iCloud: make an empty folder in Documents, set `com.apple.fileprovider.ignore#P`, install into it, and confirm with `brctl status` and on a second device that nothing under it uploads. Same for Dropbox's attribute where a Dropbox account is available. Stop here if iCloud ignores the attribute.
   - Result: a marked folder and everything in it read `isUbiquitousItem` false and `ubiquitousItemIsExcludedFromSync` true and never reached the second Mac; an unmarked sibling uploaded within seconds. Marking a folder already uploaded kept every local file and removed it from the second Mac. pnpm keeps a pre-made `node_modules` (same inode, attribute kept) through `install`, `add` and a reinstall from another store; uv keeps a pre-made `.venv` through `sync`, `run` and `venv`, and replaces it on `venv --clear` or a Python change. Dropbox was not checked: no account on hand.
2. Done. The marking helper and its tests (a new folder gets marked; a folder with files never does; a folder not in a synced place never does).
3. Done. Call it from the pnpm and uv install paths before they write, and add the output line.
4. Dropped (see Not doing). Projects: when a new project's suggested folder would be in a synced place, suggest a local one.

## How it is checked

- Unit tests over the helper with a fake service check.
- Step 1, recorded above, and the same through the agent's shell (`script:run-bash` with a folder in iCloud Drive attached): `pnpm add`, `uv add` and `uv venv --clear` each left the folder marked and out of iCloud, with the note on the first install only.
