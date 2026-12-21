# Whether a second computer's projects fold cleanly after 3.0

**Status:** resolved 2026-12-20: the fold worked on a synced workspace · **Check after:** 2026-12-16, or once a workspace synced across two computers has run 3.0 on both for a week · **Last checked:** 2026-12-19

## What we're waiting to learn

3.0 turns each project folder in `Projects/` into a record over its folder and deletes the folder's `.instrument-project` (`adoptProjectFolders` in `packages/workspace/src/lib/chat/adopt-project-folders.ts`), once per computer. Computers update on their own schedules, so a 2.x build on a second computer can meet a folder whose marker the first computer already deleted. It then gives that folder a new id and writes a new marker. When the second computer updates, its adoption is meant to fold that second id into the named record: retired, with `legacyId` naming the winner, and read as the winner from then on (`projectAliases`). The unit tests cover the fold; it has never run on two real computers.

One ordering defeats the fold ([review](../reviews/2026-12-03-projects-and-live-state.md#a-a-late-project-record-can-leave-two-live-projects-over-the-same-migrated-folder)). A project renamed in 2.x (Cooking to Kitchen) keeps its marker naming the original id. The first computer adopts `Projects/Kitchen` and deletes the marker. The marker's deletion syncs to the second computer before the first computer's projects record does, so 2.x there gives Kitchen a second id and a new marker, and the second computer then upgrades while the first one's record is still on its way. Its adoption sees no named record claiming `Projects/Kitchen`, names the second id, and deletes that marker. Once the logs meet, both ids are live projects with the same `home`, and chats and each computer's folder list stay split between them. Adoption runs again at launch on a computer already marked adopted while a folder in `Projects/` still has a marker, so the first computer can fold the second id into its own if it launches while the second computer's 2.x marker is in the folder, before the second computer upgrades; once the second computer has adopted and deleted that marker, nothing runs again.

## The signal

- **Folded:** the project list shows one live project per folder; the second id's record is `retired` with `legacyId` set; chats filed under the second id show under the winner; no `.instrument-project` is left in any project folder.
- **Duplicate kept:** two live projects with the same name or `home`, or a well for each.
- **Late record:** the duplicate above where both records carry a `name` and the same `home`, and neither is `retired`: one written by each computer's adoption, the second one's id first seen in that computer's `projects.jsonl` with no name (2.x's), shortly before 3.0 named it.
- **Marker left:** an `.instrument-project` still in a project folder after both computers ran 3.0, or a `Projects: left <folder> as it was` warning in the launch log.
- **Neither seen:** no computer ran 2.x after another adopted, so the window never opened. That is the common case, and leaves the fold untested rather than proven.

## Where to look

A workspace the team syncs across two Macs: `find <workspace>/Projects -name .instrument-project`, the projects store's records (`projects.list` over the workspace RPC, or the devices' `projects.jsonl`), and the launch log's `Projects:` lines. Problem reports that mention a project showing twice. For a late record, compare each device's `projects.jsonl` lines for the two ids: the `at` of the first computer's named record against the second computer's first line for its id.


## What each answer means

- **Folded:** close this as resolved.
- **Duplicate kept:** read which claim lost in `adoptProjectFolders` (a record that already had a name, or a `home` spelled differently), fix the match, and add the case to `adopt-project-folders.test.ts`. A computer already marked adopted runs adoption again only while a folder still has a marker, so the fix also needs a one-time pass over computers already marked adopted.
- **Late record:** this needs a repair that reconciles two named records over one folder from legacy identity (the marker each computer read), not from `home` alone, since several projects may share a folder on purpose. Add a test that delivers the marker's deletion before the adopting computer's record.
- **Marker left:** read the reason the warning gives. A marker whose project has no record is expected and harmless; one that could not be deleted is a permission or sync-conflict problem to look into.
- **Neither seen:** move the date once, then close as not recurring.

## Result

Checked 2026-12-19 on a workspace synced across three computers, all on 3.x. No project marker is left in `Projects/`, no `Projects: left` warning appears in the main log, and no two live projects share a folder. 15 retired records name another project as their `legacyId`, which is the fold doing its work.
