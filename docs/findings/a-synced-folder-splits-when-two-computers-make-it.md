# A synced folder splits when two computers each make it

**Status:** open, last checked 2026-12-30. Setup waits for a folder it can tell is still arriving and asks before it opens one anyway. The copier waits for `chats/` and `devices/` in a folder just opened here. Nothing repairs a folder already split.

## What happens

Setup on a Windows PC ran in an iCloud Drive folder before the Mac's `.instrument/` had arrived, so it made its own. The Mac's came more than an hour and a half later. iCloud for Windows did not merge the two folders: it kept both and named the later one `(1).instrument`. The app reads only `.instrument/`, so the Mac's chats were on the PC's disk and on no screen, and the copier reported nothing arriving.

The dot is not the cause. The folder and everything in it synced, and a folder of any name would have collided. The odd name fits a client that puts `(1)` before the last dot, though Apple documents no rule for it.

What still allows it:

- **Open anyway**, after its warning.
- A pick in setup where none of the folder's visible contents have arrived either. `isArrivingWorkspace` in [`reach-workspace-record.ts`](../../apps/studio/src/electron-main/lib/reach-workspace-record.ts) has nothing to go by, and a new folder is the right answer when it really is new.
- Settings › Storage moving a workspace into such a folder, which has no such check.
- **`drafts/`, one level down.** Setup's wait ends when `workspace.json` can be read, which can be before the folders beside it arrive. The copier makes neither `chats/` nor `devices/` for up to a day after that (`foldersMayArriveUntil` in [`copier.ts`](../../packages/workspace/src/lib/local-records/copier.ts)), and sends to each once it is here. Drafts are written straight into the folder with no local copy, so the first draft makes `drafts/`, and another computer's drafts that arrive later would be under another name.

Given a `chats(1)/`, or a chat's own folder with ` (1)` on its name, the copier takes in nothing from it and logs nothing. Whether iCloud for Windows ever lists a folder's record before its sibling folders is not known.

## How other apps deal with it

Read at the commits linked. Cryptomator's and Joplin's licenses allow learning from them, not copying code into this repo.

- **Cryptomator** is the closest match, an app's own folder tree inside whatever folder a cloud service syncs, and the only one found that repairs a folder's conflict copy ([`C9rConflictResolver`](https://github.com/cryptomator/cryptofs/blob/25a856b1f578/src/main/java/org/cryptomator/cryptofs/dir/C9rConflictResolver.java)). Each folder has an id in a small file inside it, and its contents are stored under that id, away from its name. On a copy it moves the copy into place if the plain name is free, deletes it only when both have the same id, and otherwise keeps both under two names and tells the person's app. When either id file is missing or cut short it does nothing until the next listing, because "renaming is irreversible". That last rule came from a bug: it had compared a folder whose id file had not arrived, taken the two for different, and made two folders with one id ([cryptofs#355](https://github.com/cryptomator/cryptofs/issues/355)).
- **Joplin** has the same first-run race and is not hurt by it. A target with no `info.json` that this computer never synced with is set up as new ([`syncInfoUtils.ts`](https://github.com/laurent22/joplin/blob/77e5534084cb/packages/lib/services/synchronizer/syncInfoUtils.ts)), but its items are files with unique names at the top of the target, so there is no shared folder of its own to collide. Once a computer has synced, a missing `info.json` stops the sync, and it is checked again after every listing because on OneDrive one target's items can end up in two folders ([joplin#11489](https://github.com/laurent22/joplin/issues/11489)). A listing that would delete 90% of the items stops it too. The copier has both guards.
- **Syncthing** never treats two folders of one name as a conflict, only files, so it merges them. Its `.stfolder` marker is made only for a folder it has no history of, and a missing one stops the folder ([`model.go`](https://github.com/syncthing/syncthing/blob/522e0171184e/lib/model/model.go)), as `workspace.json` does here.
- **FSNotes** turns the losing versions iCloud hides on a Mac (`NSFileVersion`) into visible files beside the note ([`FileSystemEventManager.swift`](https://github.com/glushchenko/fsnotes/blob/9ac1c03266d1/FSNotes/Helpers/FileSystemEventManager.swift)). Nothing here reads those versions, which is how [a memory edited on two computers keeps one edit](a-memory-edited-on-two-computers-at-once-keeps-one-edit.md).
- **beancount-ledger-web**, by its pull request's description, keeps one file per device in a picked iCloud Drive folder, as this app does, and a computer joining an existing folder refuses an empty one rather than starting a new one there ([pull request 537](https://github.com/qiaoborui/beancount-ledger-web/pull/537)).
- **Obsidian** is closed source. Its help says iCloud Drive on Windows "may lead to file duplication or corruption" and to keep the vault downloaded ([help](https://obsidian.md/help/sync-notes)). Nothing found says it merges a split folder, and people on its forum clean up numbered copies by hand.
- **Logseq**'s current source has no iCloud conflict handling to read.

## What might resolve it

- **Ask in setup** whether the person already uses Instrument on another computer, or offer to join a folder apart from making one. An empty folder and one not arrived look the same from here, and only the person knows which it is.
- **Merge a split folder.** Every record has one device's id in its name, so copying what `.instrument/` lacks loses nothing: a simulation with the copier brought back every chat on both sides. Renaming the other folder into place without that left this computer's own chats and device folder out of the synced folder. From Cryptomator: decide only once both folders have what identifies them, retry at the next look otherwise, and remove a copy only when everything in it is known to be in the other. The two `workspace.json` ids differ in a split, so an id cannot say the folders belong together.
- **Report a copy.** A folder whose name is one of ours with a service's suffix is worth a line in the log even before anything merges it.
