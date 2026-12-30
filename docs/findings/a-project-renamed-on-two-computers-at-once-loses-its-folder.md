# A project renamed on two computers at once loses its folder

**Status:** open, seen in two of five tries on two Macs sharing an iCloud Drive workspace, recorded 2026-12-29.

Renaming a project whose folder the app made renames the folder and then writes the project's record with the new `name` and `home` (`updateProjectNow` in [`projects.ts`](../../packages/workspace/src/lib/chat/projects.ts)). When two computers rename the same project before either has the other's change, two different judges settle it: the newest record wins in the `projects` store, and iCloud Drive picks which folder rename stands. Nothing makes the two agree. When they don't, both computers end with one project named "Plot A" whose record points at `Projects/Plot A`, and one folder, `Projects/Plot B`. The project shows as one whose folder can't be found on both, and stays so across restarts. Nothing in the folder is lost, and the person can choose it as the project's folder.

[A project rename cut short](a-project-rename-cut-short-leaves-the-old-folder-name.md) ends in the same state on one computer.

## What would fix it

Each computer's own `projects.jsonl` still has the line that lost, with the `home` it gave the folder. Where a project the app made a folder for (`madeFolder`) has no folder at its `home`, look at the `home` every other line of it names, and where exactly one of those is there and is no other project's, rename that folder to the record's `home`. Both computers come to the same rename, so it matters little which does it first. It has to wait until the synced stores and the folder have caught up, or it would act on a rename that is still arriving.
