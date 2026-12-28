# A project rename cut short leaves the old folder name behind

**Status:** open, low impact, found by reading and not reproduced. Left until the whole rename is worked on.

Renaming a project whose folder the app made renames the folder with it (`updateProjectNow` in [`projects.ts`](../../packages/workspace/src/lib/chat/projects.ts)). The workspace process does this in order:

1. renames the folder on disk (`moveDefaultFolder`);
2. writes the folder rules and chats' grants where it went (`movePermissionPaths`);
3. tells main (`projectFolderMoved`), which moves the open tabs, bookmarks, Favorites, recents, downloads and drafts (`projectFolderReader` in [`follow-move.ts`](../../apps/studio/src/electron-main/lib/follow-move.ts));
4. writes the project's own record, with its new name and folder, and this computer's list of its folders.

Nothing says ahead of step 1 that the rename is under way, so an app or workspace process that ends between two of these steps leaves the later ones undone, and no later launch makes them. The window is a few milliseconds.

- **The project's own record is the bigger half.** It keeps the old name and the old folder, which is gone, so the project shows as one whose folder can't be found, under the name the person had just changed. Its folder is there under the new name, with everything in it, and the person has to point the project at it. This order was there before the workspace had a process of its own.
- **What main keeps by path is the smaller half.** The news reaches only the listeners there at that moment and is stored nowhere, so a tab, a bookmark or a Favorite in the project stays on the old name.

## If it is taken up

Fix the whole rename at once: note the intended rename, with the project's id and its new name, in a file in the machine folder before step 1, and have the next launch finish the project's record, the permission paths and main's stores from that note.

`stored-path-moves.json` (`noteMovesAhead` in [`rewrite-stored-paths.ts`](../../packages/workspace/src/lib/rewrite-stored-paths.ts)) already has a launch finish the permission paths, the project's list of folders and main's stores after a move that was cut short. A move noted there and nothing else would close the smaller half and leave the project's record on the old name, which is why it was not done alone.
