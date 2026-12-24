# A new folder in the home folder needs no card

**Context.** Changing anything outside a folder the chat was given asks first ([the agent works at real paths](2026-10-11-the-agent-works-at-real-paths.md)). That rule keeps the person's existing files theirs, but it also covered a folder that did not exist yet. A card names only a path that is there, so "start a site in `~/bakery-site`" could be neither done nor asked for. macOS does not guard the home folder itself, so nothing but this rule stood in the way.

**Decision.** The shell's `mkdir`, and `git init` and `git clone` given a folder, make a new, visible folder directly in the home folder with no card, and the chat that made it reaches it from then on, its tasks included. A new, empty folder changes nothing the person has, and a card stops the chat until they come back to it.

**What still asks or is refused.** Everything the person already has asks as before, and other chats ask for the new folder too. Hidden names, places the rules name (Desktop, `~/.ssh`) and loose files directly in the home folder are refused. The native sandboxes are unchanged: a program that makes the folder itself is refused, and the refusal says to use `mkdir`.

**Rejected.**

- A card that creates the folder on a yes: it stops the chat over something that can do no harm, and needs a word of the agent's to tell a new name from a wrong one.
- A list of names to keep out, such as `~/bin`: the agent cooperates, and such a list is never finished.

**Limits.** A misspelled name can leave a stray folder.
