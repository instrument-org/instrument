# How many skills the agent saves on its own, and how many get used

**Status:** closed 2026-12-11, the note removed ([finding](../findings/site-recipes-carry-over-as-skills.md#removed)) · **Check after:** 2026-12-12 · **Last checked:** 2026-12-11

## What we're waiting to learn

`SKILL_NOTE` (`packages/workspace/src/lib/turn-note.ts`) asks the agent, once a turn has run five tool calls or got past a failed one, to keep what it learned about the user's things: in an app's guide, as a memory, or as a workspace skill. The evals show it saving on the jobs that should and not on two that should not ([site-recipes-carry-over-as-skills](../findings/site-recipes-carry-over-as-skills.md)), but not what a few weeks of ordinary use does to a workspace's `Skills/` folder: whether every site that took a few steps gets a skill nobody loads again, and whether the card each save puts under a reply becomes noise.

## The signal

In the team's own workspaces after two weeks of use, for each skill folder in `Skills/`:

- Whether a chat saved it: a call in a chat's records that names that folder in a `bash`, `write_file` or `edit_file` input.
- How many later chats loaded it: `tool-load_skill` parts whose output names that folder.
- How many turns carried the note: `data-requestNote` parts of kind `skill`, against turns overall.

## Where to look

`Skills/` at a workspace's top level and the chat records under `.instrument/chats/`.

## What each answer means

- **Most saved skills are loaded again:** keep it, and look at whether the saves' cards want a quieter look.
- **Many saved, few loaded:** raise the threshold, or limit the note to the browser and to files the user attached, and say what was left out in the note's comment.
- **Hardly any saved:** the eval jobs were easier than real ones in some way; read the turns that carried the note and saved nothing.

## Result

Checked a day early, in one team member's workspace over the two weeks the note ran: seven workspace skills were loaded by a chat, three of them in two or three later chats on different days. The same week the note stopped producing saves on Haiku 5.5 (1 of 6 on the eval jobs that should save), so it was removed rather than tuned.
