# How long a provider's prompt cache outlives a reply

**Status:** open · **Check after:** 2027-03-22, or when a provider changes how long it keeps a cache · **Last checked:** 2026-12-22

## What we're waiting to learn

Whether four hours is still past the life of the caches people's chats use. `CACHE_COLD_AFTER_MS` in `packages/workspace/src/lib/session-baseline.ts` is when a returning chat may be given this build's system prompt, on the ground that its cache is gone ([decision](../decisions/2026-12-22-a-new-prompt-reaches-a-chat-after-hours-away.md)). Providers change this without notice, and OpenAI's API already documents up to 24 hours.

## The signal

In a chat's session logs, each assistant message's `metadata.usage` has `inputTokens` and `inputTokenDetails.cacheReadTokens`. For each reply that follows another in the same session, on the same `modelId`, with no `session-context` message or `data-contextRollover` part between them, divide its cache reads by the reply before's input tokens, and group by provider and by the time between the two. A share near 1 is a cache that lived; near 0, one that did not. A chat whose prompt was just written again has a `session-context` message between the two and says nothing.

## Where to look

The chat records of a computer used daily with more than one provider. A problem report that carries its chat's log keeps the same fields. Requests made with a person's own OpenAI or Gemini key are the ones the first count had none of.

## What each answer means

- **None live past four hours:** leave it, and move the date.
- **A provider many people use keeps them longer:** raise the constant past it, or give that provider its own.
- **All are gone well before:** leave it. A shorter wait would only bring a prompt sooner.

## Result

Checked on 2026-12-22 over one person's chats: past four hours, 0 of 59 follow-up requests still read from cache (53 on a ChatGPT account, 1 on Claude, 2 on Grok, 3 on Instrument). Between one and four hours, 10 of 44 did, all on ChatGPT.
