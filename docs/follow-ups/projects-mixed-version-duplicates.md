# Whether a second computer's projects fold cleanly after 3.0

**Status:** open · **Check after:** 2026-12-16, or once a workspace synced across two computers has run 3.0 on both for a week · **Last checked:** never

## What we're waiting to learn

3.0 turns each project folder in `Projects/` into a record over its folder and deletes the folder's `.instrument-project` (`adoptProjectFolders` in `packages/workspace/src/lib/chat/adopt-project-folders.ts`), once per computer. Computers update on their own schedules, so a 2.x build on a second computer can meet a folder whose marker the first computer already deleted. It then gives that folder a new id and writes a new marker. When the second computer updates, its adoption is meant to fold that second id into the named record: retired, with `legacyId` naming the winner, and read as the winner from then on (`projectAliases`). The unit tests cover the fold; it has never run on two real computers.

## The signal

- **Folded:** the project list shows one live project per folder; the second id's record is `retired` with `legacyId` set; chats filed under the second id show under the winner; no `.instrument-project` is left in any project folder.
- **Duplicate kept:** two live projects with the same name or `home`, or a well for each.
- **Marker left:** an `.instrument-project` still in a project folder after both computers ran 3.0, or a `Projects: left <folder> as it was` warning in the launch log.
- **Neither seen:** no computer ran 2.x after another adopted, so the window never opened. That is the common case, and leaves the fold untested rather than proven.

## Where to look

A workspace the team syncs across two Macs: `find <workspace>/Projects -name .instrument-project`, the projects store's records (`projects.list` over the workspace RPC, or the devices' `projects.jsonl`), and the launch log's `Projects:` lines. Problem reports that mention a project showing twice.

## What each answer means

- **Folded:** close this as resolved.
- **Duplicate kept:** read which claim lost in `adoptProjectFolders` (a record that already had a name, or a `home` spelled differently), fix the match, and add the case to `adopt-project-folders.test.ts`. A later launch does not run adoption again, so the fix also needs a one-time pass over computers already marked adopted.
- **Marker left:** read the reason the warning gives. A marker whose project has no record is expected and harmless; one that could not be deleted is a permission or sync-conflict problem to look into.
- **Neither seen:** move the date once, then close as not recurring.

## Result
