# Plan: a background pass that decides what finished chats keep

Status: open. Not started. It waits until token costs are low and the cheapest models are good enough to run a pass like this eagerly.

A process runs on a cadence over a project's chats, or the whole app's, and harvests and updates what they should keep: memories, app guides, skills. It replaces the skill note the working agent once got mid-turn, which made it save too much and then stopped saving at all ([finding](../findings/site-recipes-carry-over-as-skills.md#removed)). Other agents moved this to a background job too: Claude's synthesis, ChatGPT's "Dreaming", Codex's idle extract-then-consolidate, Letta's sleep-time agents.

## What holds whatever its shape

- Never a model call after each turn. Background AI the chat doesn't show is kept to deterministic one-off calls like a title.
- What it saves shows where people can see it, as a memory the chat saves does ([memory](memory.md)).
- An eval shows it does not save too much before it is on for anyone.
