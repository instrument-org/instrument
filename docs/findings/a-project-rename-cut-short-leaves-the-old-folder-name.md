# A project rename cut short leaves the old folder name behind

**Status:** open, low impact, found by reading and not reproduced. Left until the whole rename is worked on.

Renaming a project whose folder the app made renames the folder with it (`updateProjectNow` in [`projects.ts`](../../packages/workspace/src/lib/chat/projects.ts)). The workspace process does this in order:

1. notes the move in `stored-path-moves.json` (`noteMovesAhead` in [`rewrite-stored-paths.ts`](../../packages/workspace/src/lib/rewrite-stored-paths.ts)), then renames the folder on disk (`moveDefaultFolder`);
2. writes the folder rules and chats' grants where it went (`movePermissionPaths`);
3. tells main (`projectFolderMoved`), which moves the open tabs, bookmarks, Favorites, recents, downloads and drafts (`projectFolderReader` in [`follow-move.ts`](../../apps/studio/src/electron-main/lib/follow-move.ts));
4. writes this computer's list of the project's folders and takes the move off the note;
5. writes the project's own record, with its new name and folder.

Where the workspace process ends partway, its next run finishes the rules, the grants and the list of folders from the note (`followMovesAhead`). Where the app ended with it, the next launch finishes those and main's stores (`rewriteStoredPaths`). Two things are left on the old name. The window is a few milliseconds.

- **The project's own record is the bigger half.** It keeps the old name, and for a folder in the workspace the old `home`, which is gone, so the project shows as one whose folder can't be found. Its folder is there under the new name, with everything in it, and the person has to point the project at it.
- **What main keeps by path is the smaller half**, and only where the workspace process ended before step 3 and the app went on. The news reaches only the listeners there at that moment, and the workspace's next run takes the move off the note without telling main, so a tab, a bookmark or a Favorite in the project stays on the old name.

## If it is taken up

Fix the whole rename at once: note the intended rename, with the project's id and its new name, in a file in the machine folder before step 1, and have the next run finish the project's record from that note and tell main where the folder went. Main has to tell such a move from one made in Files, which it followed as it was made: following that twice would move what the person has since put at the old name.
