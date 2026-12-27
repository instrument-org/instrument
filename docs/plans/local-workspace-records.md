# Keep a workspace's records on this computer, and copy them to the workspace folder

Status: open. Steps 1 to 4 and 6 to 8 are built: the copier runs in a process of its own (`local-records/copier.ts`, started by Studio's `records-copier.ts`, through the `instrument-records-copier` launcher on macOS) and copies the chats, the synced stores, the activity log and each device's whole files (`device.json`, `tab-groups.json`, `chat-list.json`, `status.json`), and Settings › Storage shows how far it is behind, with a toast while chats are downloading; the local copy's size is not shown yet. A blob not in the local copy yet shows as unavailable rather than being read through from `.instrument/`, so the main process opens nothing there for records. The migrations set aside into `.pre-chats/` in the workspace folder, and the copier moves it into the machine folder's `1.x-upgrade-leftovers/`. The launch's upgrades of the workspace folder run before the copier starts and still read it on the main process: the converters, gated by `workspace.json`, and on every launch a few listings (`Topics/`, `Chats/`, the drafts). None opens a synced store: the steps over the stores (the 1.x projects, the memories' and projects' front matter, the projects' markers, `Apps/`, where `Chats/` folders went, the project name repair) run in the background once the copier has looked through the workspace folder, against the local copy, and what an earlier step has for a store is held in the machine folder until then. `Memory/` and `Skills/` are read where they are, passing over a file kept by name only and giving up on a slow read. Step 5 is not built.

## Problem

Everything the app keeps for a workspace (chat logs and blobs, drafts, the synced stores, the activity log) is read and written in the workspace's `.instrument/`. When the workspace is in a folder a sync service owns, every one of those reads and writes goes through the service, and the window waits on it. A backed-up iCloud Drive made a whole app stop loading while an app keeping its state in the home folder worked beside it ([finding](../findings/icloud-backlog-freezes-the-app.md)). Making each kind of read safe on its own has taken three rounds so far, and a read blocked in the kernel can't be canceled, so every stuck read still holds a thread.

## Decision

The records live on this computer. The workspace folder carries them between computers.

- **The local copy** is in the workspace's machine folder, `<userData>/machine/<local id>/records/`, laid out like `.instrument/` (`chats/`, `devices/`). Every reader in the app, the window, the chat index, `ChatRecords`, `heldStore` and the agent's `$INSTRUMENT_CHATS`, reads only the local copy. Every write lands there and is answered once it is on local disk.
- **Sending** copies this device's files out to `.instrument/` in the background. An append-only file (a session log, a settings file, a synced store, the activity log) gets the bytes past what was last sent, kept per file in `workspace.db`. A file rewritten whole (`state.<device>.json`, `tab-groups.json`, notes) is replaced through a temporary file and a rename. A blob or attachment is copied once, with `clonefile` where it is 1 MB or more and both sides are on one APFS volume, so it takes no space until the service evicts the folder's copy and downloads it again.
- **Taking in** reads other devices' files from `.instrument/` into the local copy, whole lines only, as they change (the watch `arrivals.ts` already keeps). A file the service keeps by name only is skipped and tried again later.
- **Neither side ever waits on the workspace folder in a path a person waits on.** Sending and taking in are one program, the copier, in a process of its own; the main process never opens a file in the workspace's `.instrument/`. On macOS a small launcher, built like `instrument-seatbelt`, turns off downloading on read (`setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_PROCESS, IOPOL_MATERIALIZE_DATALESS_FILES_OFF)`) and then starts the app's binary as Node running the copier, so a read of a file the service evicted fails at once with `EDEADLK` rather than waiting. The copier asks for that file's download without reading it and comes back to it. It also stops touching the folder while two of its own operations are past their time limit. The main process starts it, restarts it if it dies, reads its status, and kills it at quit; the next launch carries on from the positions in `workspace.db`.
- **The files and their format don't change.** Other devices, older builds and the phone app read `.instrument/` exactly as now. The local copy holds the same files under the same names, so the fold, conflict copies and every format rule in [chat-records.md](../architecture/chat-records.md#changing-the-format) apply unchanged.
- **One path on every computer**, synced folder or not. A workspace that is not in a synced folder still gets a local copy; on APFS the large blobs cost nothing, and elsewhere the doubled blob space is measured before anything special is done about it.

## How it fits the rules that keep data

- A device appends only to its own files, and only to its own files in the local copy. Sending is the one writer of this device's files in `.instrument/`.
- Sending never appends to a file the service evicted, since an append makes the service download it first. Its local copy is the whole truth, so it replaces that file through a rename, which downloads nothing.
- A device's own file in `.instrument/` that is longer than its local copy (restored from a backup, or a seed that missed lines) is taken in before anything is sent past it, so no line is lost and none is sent twice.
- A synced store opens from the local copy. Its own file not being readable still fails the open, as now.
- Taking a chat out deletes nothing of the local copy. A chat trashed on another device is moved whole into `records/removed/` and moved back if it returns, so a line written as it moves lands in the moved file; one trashed here keeps in `records/trashed-from-folder/` every file of the folder's copy it can't tell the local copy has, this device's own included where another build wrote it, and is put back from there. Each is dropped a month after.
- Put Back is kept on disk: `records/trashed-from-folder/<id>/` is made as Trash takes the chat out of the workspace folder, and the copier puts back any chat there whose local copy is back, at its start and every pass, until the workspace folder has every file of it. A chats folder that is there and empty is followed like any listing; one that is missing is not.

## Seeding

The first launch of a build with this, for each workspace, copies `.instrument/` into the local copy, `clonefile` first, and reads nothing it doesn't have to:

- A file kept by name only goes on a list to take in later, not read on the spot.
- A chat shows up in the list once its logs, settings, state and notes are all in the local copy: until then it waits in `records/arriving/`.
- A blob not in the local copy yet shows as unavailable until the copier brings it, since a read through from `.instrument/` would be the main process opening a file there.

A computer that loses its local copy (a new Mac, a cleared app data folder) seeds again the same way.

There is no screen for it. While files are still coming in, a progress toast in the corner says so and opens Settings › Storage, which shows how far sending and taking in are behind and which chats are still missing or failed.

## Fallbacks

- A device's own log whose local copy and copy in `.instrument/` have both moved past the sent position (a downgrade to an older build that wrote in place, then an upgrade) keeps the lines only the folder's copy has in an `-aside-<time>` copy of the same log beside it, in the local copy and the folder, a name every build reads as a conflict copy; the folder's copy is then replaced with the local one. The activity log appends those lines to the local copy instead. Before each send, a hash of the already sent part of the copy in `.instrument/` is compared with the local copy's, and a mismatch is handled the same way.
- `workspace.json` gets a minimum app version, unused until a later change to the format needs older builds to stay out, as Joplin's `appMinVersion` does.

## Prior art

The apps that sync well over a file service keep the store they read and write on local disk and write something else to the synced folder in the background: Joplin (local SQLite, one file per item in the sync target), DEVONthink ("no one-to-one copy of the database in the sync location", and it refuses a database kept in a cloud folder), OmniFocus (local package, transaction files). Zotero, Final Cut Pro and Photos say not to keep their data in a synced folder at all. The two that read their data where the service keeps it, 1Password's OPVault and Scrivener, told people to work around the service, and 1Password later dropped folder sync. A separate, coarser format in the folder (OmniFocus's transactions, OPVault's 16 bands) cuts the file count but breaks older builds and the phone reading the same files; it stays an option for blobs alone, measured first.

## Drafts

Drafts stay in `.instrument/drafts/` for now: their folder is the record by design, edited by a file manager, the phone app and other devices, and they are rewritten whole by more than one writer. After the stop-gaps their reads are asynchronous and bounded. Moving them follows once the chats have moved, as their own decision.

## Stop-gaps

These ship first and stay worthwhile after the copy, since another device's files can always be missing:

1. No part of the window waits forever on one workspace file: the chat list's first update, a message's images, a chat's transcript, folder fingerprints and arrivals pass over files kept by name only and give up on a read past a time limit.
2. The app knows when the workspace is in a synced folder (iCloud Drive, Desktop & Documents sync, a File Provider service), says so where the workspace folder is shown, logs it with free disk space at launch, and includes it in problem reports.

## Steps

1. Stop-gaps 1 and 2.
2. The local copy for the synced stores and the activity log: the smallest files, one writer per device, enough to build sending, taking in and the positions in `workspace.db`.
3. Chats, released with step 2 and the copier's process, since step 2 alone fixes none of the freeze: the config's `chatsDir` names the local copy, so `chatDir()` and every reader through it follow; the copier learns chat folders (logs and settings append, state and notes replace, blobs and attachments copy once, a trashed chat leaves the folder); seeding; `$INSTRUMENT_CHATS` names the local copy. The copier moves to its own process with the launcher.
4. Settings › Storage shows how far sending and taking in are behind, the chats still missing, and the local copy's size; the progress toast opens it.
5. Drafts, as a decision of their own.
6. The person's files the app reads on every turn, `Memory/` and `Skills/`, stay where they are and are read there, with no second copy (`readTextPromptly` in `workspace-files.ts`). A file a cloud service keeps by name only is passed over without a read and its download asked for (on macOS through the copier's launcher, `instrument-records-copier download`), and every other read gives up past a time limit, which passes the file over for that turn. A memory passed over is left out of the turn's memory note, which takes it to hold what the chat was last told, so it is neither forgotten nor told again once it reads. A skill passed over is listed as not downloaded, and `load_skill` refuses it until it reads.
7. The 1.x migration's set-aside `.pre-chats/` moves to the machine folder as `1.x-upgrade-leftovers/`. In one workspace it was 85% of the files under `.instrument/` and 766 MB, uploaded for nothing.
8. The architecture docs (`system-overview.md` on-disk layout, `chat-records.md`, `synced-stores.md`) and the "Where things are" lines in `CLAUDE.md`.

## How it is checked

- `records/fake-sync.ts` already plays a sync engine that delays, evicts and makes conflict copies; sending and taking in are tested against it, with the fold coming to the same chat on every device.
- A read that never returns is reproduced on any machine with a FIFO at the path a reader opens: it blocks in the kernel on a pool thread until a writer opens it. Each stop-gap and the utility process are tested with one.
- On a real Mac: a workspace in iCloud Drive with `.instrument/` evicted (Finder's Remove Download or `brctl evict`), then launch, open the list and a chat with images, and quit. A stuck service is played by a FIFO, never by stopping `bird`: that stalls every app on the Mac using iCloud, the person's own Instrument included, and once left processes started before it unable to reach macOS's per-user services until the person logged out.

## Open questions

- Windows has no `clonefile` on NTFS; hard links into OneDrive are unsafe. Measure the blob space before choosing.
- Whether sending should wait while the service reports a large backlog, to avoid adding to it.
- A chat branched under an earlier build (3.0.4) from a chat whose messages keep their attachments in `attachments/<message>/` loses those attachments in the branch, since that build makes no `attachments/<message>/` folder in the branch and skips each copy into one as missing. Accepted: it needs a downgrade and a branch of a chat with attachments sent since the upgrade.
