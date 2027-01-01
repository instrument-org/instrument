# A synced folder splits when two computers each make it

**Status:** open, last checked 2026-12-31. Setup waits for a folder it can tell is still arriving, asks about one that looks empty, and asks before it opens one anyway. The copier waits for `chats/` and `devices/` in a folder just opened here. A folder already split is read whole, and stays in two.

## What happens

Setup on a Windows PC ran in an iCloud Drive folder before the Mac's `.instrument/` had arrived, so it made its own. The Mac's came more than an hour and a half later. iCloud for Windows did not merge the two folders: it kept both and named the later one `(1).instrument`. The app read only `.instrument/`, so the Mac's chats were on the PC's disk and on no screen, and the copier reported nothing arriving.

The dot is not the cause. The folder and everything in it synced, and a folder of any name would have collided. The odd name fits a client that puts `(1)` before the last dot, though Apple documents no rule for it.

What still allows it:

- **Open anyway**, after its warning.
- Answering No, or picking a folder synced by a service `cloudServiceOf` doesn't recognize, when none of the folder's visible contents have arrived either. `isArrivingWorkspace` in [`reach-workspace-record.ts`](../../apps/studio/src/electron-main/lib/reach-workspace-record.ts) has nothing to go by then, so setup asks the person.
- Settings › Storage moving a workspace into such a folder, which has no such check.
- **`drafts/`, one level down.** Setup's wait ends when `workspace.json` can be read, which can be before the folders beside it arrive. The copier makes neither `chats/` nor `devices/` for up to a day after that (`foldersMayArriveUntil` in [`copier.ts`](../../packages/workspace/src/lib/local-records/copier.ts)), and sends to each once it is here. Drafts are written straight into the folder with no local copy, so the first draft makes `drafts/`, and another computer's drafts that arrive later would be under another name.

The copier reads both halves of a split folder, and nothing in either is moved, renamed or deleted ([chat-records.md](../architecture/chat-records.md#a-workspace-folder-in-two-halves)). It covers a second `.instrument/`, a second `chats/` or `devices/` in it, and a second `blobs/`, `attachments/` or `notes/` in a chat, which each computer that adds to the chat makes where it sees none, for every service, whether or not `cloudServiceOf` recognizes it. Not read:

- Drafts in a second `.instrument/`: main reads and writes them in the folder itself, not through the copier.
- A second folder of one chat or one device (`<chat> (1)/`). One computer makes each, so nothing is known to split them.
- A second folder named with a computer's name after a hyphen (`.instrument-LAPTOP`), which a person's own `.instrument-backup` reads the same as. No service is known to name folders so (below).

A copy of a log or a synced store's file beside its original is read (`COPY_SUFFIXES` in [`file-names.ts`](../../packages/workspace/src/lib/records/file-names.ts)), and so is a draft in a day's second folder, since a draft is told by its id. What each service does with a folder two computers each made is under [What each service does](#what-each-service-does). Whether iCloud for Windows ever lists a folder's record before its sibling folders is not known.

## What each service does

Only iCloud for Windows has been seen splitting a workspace. OneDrive was tested by making the collision on purpose. The rest is read from documentation and from public repositories on GitHub, where people commit what a sync service did to a folder they keep code in.

- **iCloud for Windows** keeps both and renames one, `(1).instrument`.
- **OneDrive** merges them. On a Windows PC with a personal account (client 26.228), each side made its own `.instrument/` with a chat, a device folder and a `workspace.json`: the PC with OneDrive closed, the other side through the OneDrive website. When OneDrive started again, both chats and both devices were in one folder within ten seconds. It was the same when the folder around `.instrument/` was also made twice, and for seven folders made on both sides within the same few seconds with OneDrive running. No folder was renamed, and nothing the PC made was lost. The one file both sides wrote, `workspace.json`, kept the website's version, and the PC's became `workspace-DESKTOP-….json` beside it. A workspace whose id changes this way keeps its machine folder (`settleWorkspace` in [`workspaces.ts`](../../packages/workspace/src/lib/launch/workspaces.ts)). Files from the other side arrived as names only, and a first read of one took under 0.2 s. Not tested: a second computer running OneDrive in place of the website, a Mac, or a work account. A [Microsoft moderator's answer](https://learn.microsoft.com/en-us/answers/questions/5655076/duplicate-onedrive-folders-appearing-with-my-devic) says folders can get the device's name too, citing an article that speaks only of files; eight public repositories with 25 files named so had no such folder.
- **Google Drive** can split them, since two folders there may share a name. [One report](https://github.com/jsboige/roo-extensions/issues/5958) lists a whole folder as `Synchronisation (1)` beside files with `(1)`. Files also get `[Conflict]`.
- **Dropbox** is not known. Its help pages describe a renamed folder only for selective sync, letter case, spaces and character encoding, and call a "conflicted copy" a file.
- **Syncthing** merges them.

Folders named both ways, `.git (1)` and `(1).git`, are common in those repositories, from Windows and, for the first, Macs. Which service made each can't be told from the repository. `isFolderCopyName` reads both.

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

- **Read drafts in the other half**, once a report shows someone missing one.
- **Join the halves into one folder.** Not done, because which half the other computers have as `.instrument/` cannot be told from here: moving a chat out of the one iCloud renamed only on this computer would delete it on the others. The two `workspace.json` ids differ in a split, so an id cannot say either.
