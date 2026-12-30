# Where a workspace lives

How the app decides which workspace folder a process runs, where a new one goes, how one moves, and what a launch does with a folder it can't or shouldn't open. What is inside the folder and its machine folder is in [system-overview.md](system-overview.md#on-disk-layout).

## Which folder a process runs

A process runs one workspace folder, resolved in [`setup-environment.ts`](../../apps/studio/src/electron-main/setup-environment.ts) before any store opens ([`lib/launch/workspaces.ts`](../../packages/workspace/src/lib/launch/workspaces.ts) in the workspace package):

1. `INSTRUMENT_WORKSPACE` (a registered id or an absolute path) pins one for the process.
2. Otherwise `workspaces.json` at the userData root names the active one.
3. Otherwise the default.

Switching from developer settings restarts the app. Under `pnpm dev` that goes through `apps/studio/scripts/dev-supervisor.ts`, which starts electron-vite again on exit code 75.

## A new workspace

The app runs only from a workspace the person chose. A launch with nothing to open (an `unplaced` run in [`lib/workspace-run.ts`](../../apps/studio/src/electron-main/lib/workspace-run.ts), a first launch above all) opens none, settling only the default local id's machine folder. Setup's first step places the workspace in the folder the person picks (`workspaces.place`, [`lib/place-workspace.ts`](../../apps/studio/src/electron-main/lib/place-workspace.ts)), registered under that same local id, and starts it in the same process ([`lib/start-workspace.ts`](../../apps/studio/src/electron-main/lib/start-workspace.ts)) with no restart. `SKIP_ONBOARDING` skips that step, so it needs `INSTRUMENT_WORKSPACE`, and the launch refuses to start without one.

A pick in Settings or setup puts the workspace in a folder inside it named for the build flavor (`Instrument`, `Instrument Dev` or `Instrument Preview`, from `HOME_FOLDERS`), made on the move, unless the pick already has that name or already is a workspace (`checkFolderPick`, `workspaces.checkPick`). A pick with other files in it asks first whether to make that folder or use the pick as it is, and both screens ask through the same parts (`components/instrument-folder.tsx`).

A pick in a folder a cloud service syncs that has no `workspace.json` and already looks like an Instrument folder (`isArrivingWorkspace` in [`lib/reach-workspace-record.ts`](../../apps/studio/src/electron-main/lib/reach-workspace-record.ts)) is one another computer made, still on its way here. Setup writes nothing in it and waits on the page a launch waits on.

The rest of `.instrument/` can arrive after its record, so a synced folder setup opened as an existing one, or with **Open anyway**, has a wait in its machine folder (`cloudWaitSince` in `state.json`, [`lib/cloud-wait.ts`](../../apps/studio/src/electron-main/lib/cloud-wait.ts)). While it lasts, the empty lists of chats, projects and bookmarks say they are waiting for the service. It ends once another device's folder is in the local records and a whole look after that finds nothing arriving, or after a day.

## A move

A workspace moves only when the person picks a folder for it (Settings › Storage, the setup folder step, `workspaces.move`). One that earlier builds made in `userData/workspace` stays there until then.

The pick is recorded in the workspace's registry entry and the app restarts. The next launch moves its `.instrument/` there before any store opens ([`lib/workspace-move.ts`](../../apps/studio/src/electron-main/lib/workspace-move.ts)) and writes the paths it moved into the files holding them, so a stored path says where its folder is. That is `rewriteStoredPaths`, which also writes every store Studio owns, registered once at the start of the launch by `registerAppStoredPaths` in [`lib/app-stored-paths.ts`](../../apps/studio/src/electron-main/lib/app-stored-paths.ts): open tabs and their pages' histories, recent files, downloads, Favorites and bookmarks. `lib/workspace-move-paths.test.ts` moves a workspace holding one of everything and searches every file for the old address, and a new entry in the machine folder or a new synced store does not compile there until it says what it keeps.

A project's folder is renamed with the project while the workspace runs. The workspace notes the move in `stored-path-moves.json` before it renames the folder, and takes it off once the rules and the project's folders on this computer say where it went. The workspace writes the folder rules and the chats' grants in `permissions.json` before anything else (`movePermissionPaths`), so a folder closed inside it stays closed. Studio's stores are open, so they follow through the open stores (`followProjectFolder` in [`lib/follow-move.ts`](../../apps/studio/src/electron-main/lib/follow-move.ts)): a page on a moved file is told to its window at the new address first (`movePages`), then the windows are told where their tabs are, so no window sends the page there itself. The page then loads from its new place, unless it has unsaved input: that one stays as it is until it is next loaded, which goes to the new place. A file or folder renamed or moved in the Files tab, or put back by Undo, takes the same path (`followMove`) for everything but the folder rules, the projects' folders and the tabs: the Files tab it was done in follows it (`files-step.ts`), and any other tab open on it stays at the old address and says the file can't be found. The rules and the projects' folders are the host's: main notes the move in `stored-path-moves.json` and waits, up to 5 seconds, for the host to write them (`followInPermissions` in [`lib/permission-moves.ts`](../../apps/studio/src/electron-main/lib/permission-moves.ts)) before Files says it is done. Where the host doesn't answer, its next run follows the note before a chat runs, in the projects' folders and the handed-over files too, and takes the move off it once all of them are written; otherwise the next launch does. A project follows its folder and the folders added to it (`moveProjectFolders` in [`projects.ts`](../../packages/workspace/src/lib/chat/projects.ts)), whether they or a folder above them moved; [synced-stores.md](synced-stores.md#projects-and-memories) says what that changes for other computers. The rules follow the noted moves in the order they were made, whatever has an old name since (`permissionPathAfter`). A rule for a folder moved to the Trash stays on the path it came from, which is where a restore puts the folder back, by Undo or by the file manager.

A step that fails is tried again at the next launch, and given up after three launches it failed in. A move whose records have arrived while the disk with the old folder is away waits for that disk, however many launches that takes, and then moves the rest. Records still whole on that disk after such a wait stay there, since the disk may have been used on another computer meanwhile. A folder picked during the wait is moved to first, and the files on the disk follow there (`earlier` in the registry entry). Where the person moved the workspace's folder by hand during the wait and picked it again, the files on the disk follow to that folder too (`entryPlacedAt`), and the records left on the disk are never deleted, whole or set aside, since the folder picked may be an older copy.

The top level of a workspace in a picked folder is the person's and the output folder (`outputDir`). A workspace in the app's own data that 1.x or a 2.0 beta left stays there: a move of it is refused, and one picked in an earlier build waits, since the builds that convert it do so only there (`staysInAppData`).

## What a launch does with a folder it can't open

Before opening, the launch checks the folder ([`lib/workspace-refusal.ts`](../../apps/studio/src/electron-main/lib/workspace-refusal.ts)).

- **Missing, unreadable, or somewhere no workspace can be:** back to setup's folder step, which says why. There the person gets it back with Continue, finds it (re-pointing the entry of the same workspace, by the id in its `workspace.json`, so its machine folder, sign-ins and folder rules carry on, each path the app stored in the old folder written in the new one) or makes a new one.
- **A `workspace.json` a cloud service keeps by name only** ([`lib/dataless.ts`](../../apps/studio/src/electron-main/lib/dataless.ts), told by the file's flag, not its path): downloaded there off the main thread ([`lib/reach-workspace-record.ts`](../../apps/studio/src/electron-main/lib/reach-workspace-record.ts)), and the workspace opens by itself.
- **A folder or record not there, in a folder a cloud service syncs:** it may not have arrived yet, so setup waits for it (`lost-folder.tsx`, `reachLost`) and opens it by itself once it is here. Once the wait is late (`SYNC_WAIT_MS`, or offline), **Open anyway** makes a new workspace in it, for someone who took `.instrument/` out.
- **A record that is there but won't read:** never opened, since opening writes it again.
- **No `.instrument/`, in a folder nothing syncs:** opens as a new workspace with a notice in Help.
- **Made by a newer build:** refused in a window of its own that offers to update ([`lib/workspace-refusal-window.ts`](../../apps/studio/src/electron-main/lib/workspace-refusal-window.ts)), and no store opens.

## Which folders are allowed

`folderConcern` in [`lib/workspace-folder-check.ts`](../../apps/studio/src/electron-main/lib/workspace-folder-check.ts) decides, for every pick and open of a folder.

- **Refused**, only what would break the app: the home folder itself (its `.instrument` is the installed app's own `~/.instrument`), the app's own files (userData, the install folder, and every flavor's data folder in the home folder, `HOME_DATA_FOLDER_NAMES`), and a folder in or around another workspace.
- **Warned about**: around the home folder, Documents, Desktop or Downloads themselves, temporary folders, sign-in and startup folders, system folders, a disk's top, the apps' data. The person sees the warning where they pick and can go past it, and a launch opens such a folder as any other.
- **Synced by a cloud service** (iCloud Drive, Desktop and Documents while iCloud syncs them, a `~/Library/CloudStorage` service, and on Windows OneDrive and the home folder's Dropbox, Box and iCloud Drive folders: `cloudServiceOf`): picked and opened as any other. Each launch logs the service and its disk's free space ([`workspace-cloud.ts`](../../apps/studio/src/electron-main/lib/workspace-cloud.ts)).
