# Projects are records over any folder

Date: 2026-12-02

Carried out by [the projects 3.0 plan](../plans/projects-3-0.md).

## Context

Through 2.x a project was a folder in the workspace's `Projects/`. The app found projects by listing that folder and reading the `.instrument-project` marker it wrote into each one, named each project after its folder, and renamed a project by moving its folder. The agent reached a project's folder only because `Projects/` sits inside the Instrument folder.

People's real projects live elsewhere: a code repository, a client folder in Dropbox, a folder of tax documents. The 3.0 design, Neil's wells and project page reviewed over four wireframe rounds, treats any folder as a project.

## Decision

- **The record.** A project is a record in the synced `projects` store, with its own name, mark and color.
- **Folders.** Each computer keeps that project's folders in its machine folder, primary first.
- **What the app writes.** It writes nothing into a project's folder except `AGENTS.md`, on request. There is no marker and no special `Projects/` folder. `Projects/` in the Instrument folder is only where a new empty project's folder is suggested.
- **Pins.** Which projects are pinned is per computer, like tab groups.
- **Deleting.** Delete Project retires the record and touches no folder.
- **Renaming.** It renames a folder only when the app made that folder in the default location.
- **Synced hints.** The synced record may carry display-only hints about where the folder was (its name, a home-relative path, git remote and first commit). They are shown on another computer and offered as a match. They never open or grant anything, which keeps the machine-folder rule: what reaches a folder on this computer lives only in its machine folder.
- **Markers at migration.** The migration deletes every marker after recording it, and folds the duplicate a not-yet-updated 2.x computer can make back into the original. Keeping markers for older builds was weighed and rejected. A 2.x computer that hasn't updated sees a wrong view until it does, and nothing is lost, while the markers would stay in people's folders.

## Consequences

- About 2,000 lines of folder scanning, marker handling and the sidebar's project view go.
- Reading projects costs a store read and one file, where it used to list and read every project folder on each message.
- Reset Permissions no longer forgets where projects are.
- A project made on one computer appears on another unpinned, showing where its folder was, until the person picks the folder there.
