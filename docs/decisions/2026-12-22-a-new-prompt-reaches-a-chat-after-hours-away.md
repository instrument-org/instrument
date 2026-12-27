# A new system prompt reaches a chat after hours away

Date: 2026-12-22

Narrows [A chat's start is written once, and what changes is told after it](2026-10-15-a-chats-start-is-written-once.md), which kept a chat's system prompt until its window rolled over.

## Context

A chat is stored with the system prompt it began with, so the provider's cache of the conversation keeps matching. A release's new prompt reached it only at a rollover, which most chats never have, or when a build raised `SESSION_CONTEXT_VERSION`, which rewrites every chat once, warm caches included, and depends on someone remembering to. So a person returning to a chat days later was answered under an old release's instructions, with the cache those instructions were kept for long gone.

An earlier build rewrote the start after 60 minutes, and that was removed because an hour is no proof a cache is gone ([plan](../plans/immutable-session-context.md)). Rewriting whenever the prompt differed was removed because two computers on different builds would rewrite the chat on every switch.

## What a cache outlives

Counted over one person's real chats: of the next requests in a session, on the same model and with nothing rewritten between, how many still read at least 80% of the last one from cache.

| Time since the last reply | ChatGPT account | Claude account | Grok account | Instrument |
| ------------------------- | --------------- | -------------- | ------------ | ---------- |
| 10 to 60 minutes          | 92 of 106       | 14 of 14       | 1 of 7       | 1 of 5     |
| 1 to 4 hours              | 10 of 34        | 0 of 3         | none seen    | 0 of 7     |
| Over 4 hours              | 0 of 53         | 0 of 1         | 0 of 2       | 0 of 3     |

What providers document can be longer. Claude keeps a cache for five minutes or an hour. OpenAI's API keeps one for around 30 minutes and up to 24 hours. Gemini and DeepSeek keep some for hours or longer, best effort.

## Options weighed

**Raise `SESSION_CONTEXT_VERSION` with each release that matters.** Kept for a change that cannot wait, not as the ordinary way: it rewrites warm chats and is a step to forget.

**Wait 24 hours, the longest OpenAI documents.** Rejected: a chat used every day is never away that long, so it would keep its old prompt until a rollover.

**A wait for each provider.** Rejected: the numbers are best effort, change without notice, and are unknown behind a router.

**Wait four hours, and rewrite only a prompt that differs.** Chosen. Where a cache did outlive four hours, a rewrite costs one uncached request for each prompt a chat is brought up to, not one for each absence.

## Decision

`lib/session-baseline.ts` also writes a session's baseline again when all of these hold, each read from the session's own messages and none from a clock:

- the newest message is one the person sent, four hours or more after the last reply;
- the stored system prompt is not the one this build writes;
- the stored baseline is not marked with a newer `SESSION_CONTEXT_VERSION`.

Only a message the person sent, since that one carries a note for each thing that changed since the session was last told. A scheduled run carries only some of those notes (the date, the computer, folders, memory, skills and apps), and any other wake (a finished job) none, so an older note in the history could contradict the new baseline with nothing after it to settle which is current. A chat that only ever runs on a schedule therefore keeps its prompt until its window rolls over or the person writes in it.

Two computers on different builds each bring a chat to their own prompt, at most once per four hours away.
