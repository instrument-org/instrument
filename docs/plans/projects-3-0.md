# Plan: projects 3.0

Status: done. Neil's question on unpinning below is settled (the third option); the one on pinned groups is still open, and the build takes its first option. Whether a second computer's projects fold cleanly is [a follow-up](../follow-ups/projects-mixed-version-duplicates.md).

A project stops being a folder in the workspace's `Projects/` and becomes a record the app keeps, over any folder the person picks. In the sidebar, the projects pinned on this computer are wells of their open tab groups. The decision and what it rests on are in [projects are records over any folder](../decisions/2026-12-02-projects-are-records-over-any-folder.md).

## What changes for the person

- **Any folder.** Any folder can be a project. The app writes nothing into it except `AGENTS.md`, and only when the person asks for one. A new empty project gets a suggested folder at `Projects/<name>` in the Instrument folder, and a folder made there is never added on its own.
- **Wells.** The projects pinned on this computer are wells in the sidebar, under a small "Projects" heading right below search, above the pinned groups. A well's name folds it. Its + opens the project's page as a new tab, whose row reads the project's name and wears its mark.
- **The project's page.** It is the new-tab view for that project, with the box first and focused. It shows the instructions, the files, and the chats, and sending turns the tab into the chat. It stays that project's: its box has no Project button, and nothing typed in it files the chat elsewhere. A plain new tab that picks a project (the Project button, `/project`, or the first project named with @) stays a new tab, the project shown only on the button.
- **The Projects page.** The sidebar's Projects heading opens a page of every project, newest chat first, with a search, New Project, and a pin on each row. The side panel lists no projects.
- **Filing.**
  - A chat is filed under a project in three ways only: the project the prompt box shows when it is sent (the + page and the chip), the "Add to <project>" offer, and the crumb's picker.
  - Dragging a row or tab is layout and never files a chat.
  - A loose row whose project isn't pinned here wears the project's corner badge.
- **⌃1 to ⌃9** count the rows that are visible, so a folded well's rows are skipped.
- **Deleting a project.** Delete Project… asks, with two boxes off by default: also move the primary folder to the Trash, and also delete the project's chats. A third, on by default, pauses the project's scheduled chats, where it has any. Left unchecked, the folder and the chats stay, and its chats read as unfiled and stop using its instructions. The folder is offered only where it is on this computer, no other project in use has it or a folder inside it, and it is none of the folders Files keeps in place nor `Projects/`; main judges it again before trashing. The toast's Undo puts back the project and everything that went to the Trash. `instrument projects retire` keeps both, always.
- **Renaming.** Renaming changes the project's name. It renames the folder too only when the app made that folder in the default location, and says so when the new name is taken there.
- **A missing folder.** When a folder is missing or on another computer, the well and the page offer Locate…. Another computer shows where the folder was, as text.
- **The agent.** It can do everything the UI does with projects: create, set the mark and color, add and remove folders, write instructions. It can make a project on a folder outside its chat's reach only after the person allows it on a permission card.
- **CLAUDE.md.** It is read wherever `AGENTS.md` is read, when there is no `AGENTS.md` beside it.

## Data model

| What | Where | Synced |
| --- | --- | --- |
| Project record: `created`, `name` (new), `about`, `color`, `emoji`, `icon`, `legacyId`, `retired`, `home` (new), `hints` (new), `madeFolder` (new) | `projects` synced store | yes |
| The project's folders on this computer, primary first | `<machine>/project-folders.json` (new) | no |
| Wells: the pinned projects, in order, each with `folded` | `layout` kept file, key `project-wells.v1` (new), written only by main | no, per device |
| A tab group's project (layout: which well it sits in) | `project` on the group member, as today | no |
| A chat's project (filing) | the chat's `project` setting, as today | yes |

- **`home`** is a path relative to the workspace (`Projects/Kitchen remodel`), set only for a folder inside the workspace. Another computer resolves it without asking.
- **`madeFolder`** is `true` when the app made the primary folder in the default `Projects/`: New Project sets it when it makes the folder, adoption sets it for a 2.x project's folder, and Locate… clears it. Renaming moves the folder only when it is set, so a record written before it existed keeps its folder where it is.
- **`hints`** are `{ folderName?, shownPath?, rootCommit?, remote? }`. They offer a match on another computer or after a move, and are shown as "was at ~/Dropbox/Reno". They never grant or open anything. `shownPath` is relative to the home folder and is display text only.
- **Ids.** A new project over `Projects/<name>` in the workspace takes `unusedFolderId(basename(folder))`, the id a 2.x build gives the same folder, so a build that hasn't upgraded agrees with an upgraded one on a project made there. A project over any other folder takes an id of its own, since a folder's name says nothing about which project it is.
- **Retired is deleted.** Delete Project sets `retired: true` and never deletes the key: chats, drafts and groups keep the id. A retired project reads as no project for filing, the crumb, the badge and the agent's instructions. Its name and mark stay readable for history.
- **Names** are unique among live projects. The agent addresses projects by name.
- **A folder may back several projects.**
- **Why not `permissions.json`.** Folder paths stay out of it. Reset Permissions replaces it whole, a 2.x build strips any field it doesn't know nested in a project there, and a 2.x project dialog rewrites a project's list. Its `projects` key is read once at migration and left for 2.x builds.
- **Moving the Instrument folder** rewrites `project-folders.json`, through `rewrite-stored-paths.ts`.

## Migration

One new launch step after the existing chain in `upgrade-workspace.ts`. It runs once per computer and is recorded in the machine folder, and is not recorded while a project folder cannot be read. On a computer that has recorded it, it runs again over the folders that still have a marker.

1. **Read.** Read today's projects with the folder reader, frozen in a `legacy-projects` module that only migrations use.
2. **Record.** For each project, write `name` (the folder's name) and `home: "Projects/<name>"` into its record.
3. **Folders.** Write its folder list: `<root>/Projects/<name>` first, then any other folders `permissions.json` lists for it.
4. **Markers.** Delete each `.instrument-project` once its contents are recorded.
5. **One project per folder.**
   - If two ids claim the same `home`, the named record wins.
   - The other is retired, with `legacyId` pointing at the winner, and is read as the winner.
   - This catches the duplicate a 2.x build makes when it finds a project folder with no marker during the mixed-version window and gives it a new id.
6. **Wells.** Seed `project-wells.v1` with the 5 projects whose chats moved most recently, skipping retired ones.

**The mixed-version window.** Each computer updates in the background on its own schedule, so mixed versions last hours to days.

- A 2.x build on another computer that finds a migrated folder makes a project with a new id and writes a marker. That computer's view is wrong until it updates, and nothing is lost.
- Its own migration then folds that duplicate into the original under step 5.
- A project a 2.x build makes outside `Projects/` doesn't exist; 2.x builds only make them inside it. One it makes inside `Projects/` during the window is adopted when that computer updates.

## Stages

Each stage lands on its own, with tests, checked with `pnpm check-and-test:ci` in the worktree.

1. **Record and folders file, nothing visible.**
   - Add the new record fields and `project-folders.json` with its reads and writes.
   - Add the `legacy-projects` freeze, the migration step and the duplicate guard.
   - `listProjects` reads the record and the folders file.
   - Stop writing markers anywhere (`saveProjectId`, `keepProjectId`, the id-file writes).
   - Add the path rewrite.
   - Every migrated project still lives in `Projects/`, so behavior is unchanged.
2. **The agent.**
   - Reach, the extra-folder rules, `$INSTRUMENT_PROJECT` and the transcript watch come from the folders file.
   - The `data-project` part gains `folder` and `missing`.
   - The model text and system prompt describe a project as a record over a folder.
   - Instructions come from `AGENTS.md`, else `CLAUDE.md`, in the primary folder, and the workspace root does the same.
   - `instrument projects` reaches parity with the UI. `create --folder` and adding folders are gated on reach or a permission card.
   - A missing or deleted folder (including mid-run) leaves the chat working, with the note saying so.
   - Setup-change cards and live changes key by id.
   - New projects' default folder moves from the workspace root's `Projects/` to `outputFolderPath()/Projects/`, once nothing joins `projectsDir()` with a project's name. The two differ only for a workspace kept in app data.
   - `instrument projects set` still says a rename moved the folder and that writing to the old one makes a new project; it says what `updateProject` did instead.
3. **Any folder in the project sheet.**
   - The New Project sheet suggests the default folder and can pick an existing one.
   - Edit Project gets Other folders and Locate….
   - Renaming follows the rule above.
   - The in-app instructions editor goes; Edit opens the file, Create writes an empty `AGENTS.md`.
   - Files stops treating `Projects/` as protected.
   - Delete Project replaces retire wording.
4. **Sidebar refactor, no new look.**
   - Delete `sidebarProjectAtom`.
   - Every make, drop and draft takes its project explicitly; a drop's place carries its container's project.
   - New chats file only from the prompt box's project.
5. **Wells.**
   - Add `project-wells.v1` and its main ops.
   - `listProjects` lists a folded-in second id (`projectAliases`) as a retired copy of its project; seeding resolves a chat's or a group's project through it, so a well is never seeded for the copy.
   - Wells in the list, folding, ⌃1 to ⌃9 over visible rows.
   - Drops on a well and between wells; dragging a well.
   - Delete the project view, tiles and banner.
6. **The project's page and the panel.**
   - + opens the page as a tab (New Tab row).
   - The page shows the instructions, files and chats, and offers Locate… when the folder is missing.
   - The Projects page lists every project with New Project.
   - The crumb and ⌘K open the page.
7. **Filing and badges.** The "Add to <project>" offer over the box, and the corner badge on loose rows and on the group's icon in the tab bar while the sidebar is closed.
8. **Docs and a real run.**
   - Update `system-overview.md`, `synced-stores.md`, `agent-sandbox.md`, `threat-model.md`, `drafts.md` and `windows.md`.
   - Run the app on a copy of a real 2.0.11 workspace to check the migration end to end.

Stages 1 and 2 change stored data and what the agent reaches. Read them against [changing the format](../architecture/chat-records.md#changing-the-format) and the [threat model](../architecture/threat-model.md) before they land.

## Waiting on Neil

These touch stage 5 only. Until he answers, the build takes the first option of the one still open.

- **Unpinning a well with open groups:** decided, the third.
  1. its groups stay as loose badged rows;
  2. they close after a confirmation that names any running chat;
  3. the well stays dashed until they close. It drops under New, where its groups go to the top of the loose rows, keeps them together in each window that has them open, and its unfilled pin pins it again ([windows.md](../architecture/windows.md)).
- **Pinned groups:** always above the wells, or allowed among them.

## Not in 3.0

- **Nested instructions:** `AGENTS.md` below the project folder. A git repository's own is handed over when the agent first works there ([repository instructions](../architecture/system-overview.md#repository-instructions)); others below the project folder are still not read.
- **Shell start folder:** starting the shell in the project folder instead of the chat's work folder. Check with an eval first.
- **Spring-loaded wells:** springing a folded well open while a Finder file is dragged over it.
- **A Projects item in the left sidebar:** Neil's wish for its own item and page, to judge once wells run.
