# Skills from attached folders

Status: done. A chat lists, autocompletes and loads the skills in its project's folders and the folders attached to it, read from `<folder>/.agents/skills` and `<folder>/.claude/skills` (`folderSkillSources` in `skills.ts`, `chatSkills` and `chatFolderSkills` in `lib/chat/chat-skills.ts`). Four things differ from the proposal below, each for a reason given under [What landed](#what-landed): a project's folders count as well as attached ones; the model hears of them in a state note of their own (`data-folderSkills`), not in the session's catalog, which had moved to the context message and so lost the freshness the proposal counted on; `load_skill` names their origin `folder` rather than `external`; and only the two conventions above are read. A folder the chat may not read contributes nothing. The real-agent run under Verification was not done.

A folder the person attaches is reached at its own path ([the decision](../decisions/2026-10-11-the-agent-works-at-real-paths.md)), so read the `/mnt` mount paths below as that path.

## Problem

A folder the user attaches is often a code repository, and a code repository is the one place the skills directory conventions mean what they claim. Such a folder contributed nothing to the catalog: its `.agents/skills/` was readable if the agent thought to look there, but it was not listed, not autocompletable, and `load_skill` could not resolve a name in it. The same held for a project's folder, which is often a repository too: a chat whose project was a repository with `.agents/skills/friend-invite/SKILL.md` never saw that skill and improvised from the repository's other docs, while the project's `AGENTS.md` reached it.

This is also the case that makes the sibling plan's removal of `<workspace root>/.agents/skills` a correction rather than a loss. That source claimed to hold skills belonging to a code repository while sitting beside the workspace's own skills folder, which is not one. Read inside a chat's folder, the same convention says something true.

## What landed

**Which folders.** The folders of the project the chat is filed under (its primary folder first, then its other folders, those on disk: `projectFolderPaths`) and the folders granted to the chat, attached or allowed on a card, that are still on disk. Not the folders every chat reaches (the home folder, the Instrument folder, folders Settings allows everywhere): those are places, not a body of work with skills of its own, and the home folder's conventions are already machine sources. A folder anywhere counts, the Instrument folder and Documents included; a project's folder in `Projects/<name>` is read like any other.

**Which conventions.** `.agents/skills`, which most agents read from a repository, and `.claude/skills`, Claude Code's. The vendor-private ones the proposal listed (`.codex`, `.cursor`, `.gemini`, `.opencode`) are left out until a real folder carries one; adding one is a line in `FOLDER_SKILL_DIRS`. Only the folder's top level is read, as proposed.

**Reach.** A skills folder is read only where the chat's rules let it read (`reachOf(..., "read")` is `allow`), and a skill whose real directory, past a link, is somewhere the chat may not read is dropped. So a folder rule of Not allowed inside a project, or a skill linked in from a closed folder, lists nothing and loads nothing. These folders skip the macOS guarded-folder wait the machine sources have (`skillFolderToSkip`): the chat reaches them already, and the app reads a project's `AGENTS.md` there anyway.

**Names.** A folder's sources take its name as their id, numbered where another source or an earlier folder has the name (`claude-2`), so a skill reads as `my-repo:friend-invite`. A folder's skill ranks last (`SOURCE_RANK`): it never takes the plain name from a workspace, bundled or other agent's skill, and is then qualified by its folder's id. Two conventions in one folder defining one name collapse to the first scanned (`.agents`). Identical copies still collapse into the higher-ranked one, keeping the folder's id as an alias.

**Read-only.** To the app, yes: `editable` is false, Settings offers no delete, and nothing the app does writes there. To the agent, the folder is what it is: a project's folder or an attached one is read and write, and a skill in it is a file in it. `load_skill` says the skill belongs to one of the chat's folders and to change it in place only when the user asks for that folder's skills to change, else copy it into the workspace's `Skills/`. Making the skills folder read-only inside a writable folder would be a second access rule with no visible cause, the same objection as under [Running a skill's scripts](#running-a-skills-scripts).

**Origin.** `folder`, not `external`. Both mean the same trust (no dependencies set up), but `external` tells the agent the skill is in "a skills folder elsewhere on this machine", which is wrong for a skill in the repository it is working in. The `in-repo` origin stays only for an earlier build's stored results and the leftover case of a workspace skill linked out of `Skills/`.

**Dependencies.** Not installed, as proposed: a repository cloned an hour ago is not ours to run `pnpm install` or `uv` for. `load_skill` says they were not set up because the skill comes from one of the chat's folders, and to review it and install in a copy if it trusts it.

**What the model hears.** The proposal relied on the catalog living in `load_skill`'s description and being rebuilt per request. It no longer does: the catalog is in the session's context message, written once (`available-skills-context.ts`). Adding the chat's folders there would miss a folder attached, or a project set, after the session began, and folder skills are not machine-wide, so setup news (`setup-news.ts`) is the wrong channel too. They ride instead as a `state` part, `data-folderSkills`, on every message, as the project and its instructions do (`createFolderSkillsPart`), and the note is said when it differs from the last one: when a folder is attached, the project changes, or a skill in them changes. The note uses the catalog's markup (`catalogXml`) and the catalog's budget and degradation (`renderSkillCatalog`, 8,000 characters), applied before the part is stored so the part is bounded too. What does not fit is named the way a project's cut instructions name their file: each folder with skills left out, how many, and that `load_skill` takes each by the name of its own folder.

**Studio.** `skill.list` takes an optional chat; the composer passes its chat, so a slash offers the chat's folder skills. Settings and other surfaces list the machine's skills alone.

## Discovery

`folderSkillSources` takes the chat's folders and appends a source per convention each one has that the chat may read:

```
<folder>/.agents/skills    <folder>/.claude/skills
```

Only the folder root is scanned. At least one agent walks every directory between its working directory and the project root looking for `.agents/skills`, which is a sensible answer to a question we do not have: a chat has no working directory inside one of its folders, so there is no ancestor chain to walk and no reason to prefer one subdirectory's skills over another's.

The id does not reach the filesystem. `skillSourceRoots`, which the shell's skill mounts and the chat's read-only rules come from, is built from the machine sources alone; a folder's skills are read where the chat already reaches them. The id survives only in `skill.id`, `qualifiedName`, and the note, all of which are identifiers the agent reads rather than paths anything resolves.

## What `load_skill` returns

Instructions, the skill's folder, and a file list, as for every other skill: an attached-folder skill's folder is the path it already sits at. The agent can read it at whatever access the folder was granted. No mount, no copy, no relocation.

## Running a skill's scripts

The folder's access level decides nothing about reading. A read-only folder's skills are discovered, listed, autocompletable, and loadable exactly like any other, and its instructions are most of what a skill is.

What access would decide, if we let it, is whether a native binary can run the skill's scripts where they sit. A skill's scripts run where they are when the chat's rules let it read them; its dependencies are what is missing, since the app sets none up. The agent copies the skill into its work folder and installs there, which is already the pattern for a third-party skill and costs one bash line. Read-only and read-write folders behave identically.

Recorded and rejected for now: set up dependencies for a folder granted write access. It costs a second trust rule tied to an access toggle a user has no reason to connect with whether a skill's packages are installed.

## Trust

A chat's folder is a different trust class from every machine source. The others are either ours or something the user installed into their own home directory for an agent they run; this one can be a repository they cloned an hour ago to look at. Its `SKILL.md` descriptions reach the model in the folder skills note before the user has looked at any of it.

Two things hold. `escapeXml` stops a description breaking out of the note's markup, and the `folder` origin stops us installing its dependencies. Neither addresses instructions that are merely persuasive, and no rendering change would.

What the note can do is refuse to crowd out what the app ships: folder skills have a budget of their own, so a repository with hundreds of skills costs what the catalog does and no machine skill loses its description to it, and they rank last, so they never take a plain name from a skill the user authored.

## Free

- Deduplication, by canonical directory and then package fingerprint, so a folder that is also a checkout of something already indexed collapses on its own.
- Name collisions, through `qualifySkillNames`.

## Verification

`lib/chat/chat-skills.test.ts` covers the folders read, both conventions, a closed skills folder, a skill linked from a closed folder, and folder ids. `tools/load-skill.test.ts` loads a skill from an attached folder with no dependencies set up and keeps the plain name with a workspace namesake. `lib/folder-skills.test.ts` covers the budget and spillover, and the note.

Still to do: a real agent run, a prompt that only succeeds by using a skill that exists solely in a project's folder, across the model set, checking that the skill is found without being named in the prompt.
