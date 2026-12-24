# The Claude Agent SDK is going to refuse the history a Claude account chat replays

**Status:** open, checked 2026-12-23. Agent SDK 0.3.354, which we pin, and 0.3.357 only warn. The release that refuses is not named.

## What the SDK will refuse

`query()` takes a stream of user messages. An `assistant` message, or a `system` message with subtype `compact_boundary`, pushed into that stream gives the process warning `CLAUDE_SDK_PROMPT_HISTORY_ITEM_DEPRECATED`: "Sending conversation history this way is deprecated, and a later release will refuse it with a TypeError. To continue an earlier conversation, pass its session ID in the resume option, and pass only user messages." The type of that input has only ever allowed user messages.

User messages with `shouldQuery: false`, the other half of a replay, are not named in the warning.

## What depends on it

`ClaudeCodeSession.replay` in [`session.ts`](../../packages/ai-gateway/src/lib/providers/claude-account/session.ts) pushes the assistant messages of our history. A step replays history holding one whenever its Claude Code process has not seen all of the chat:

- a cold start on a chat with any reply in it: no transcript on this computer (a chat synced from another one), a transcript that no longer reads, a changed set of tools or instructions
- a chat that comes back to the Claude account after another provider answered
- the message after a reply the person stopped
- a task's first step, when it carries its parent's step with it
- a one-off request with history and no process of its own

A turn the running process continues sends only user messages, and so does a restart that adds nothing but the person's next message.

## What happens on the day

The chat fails; it does not fall back to text. Measured with the pinned SDK's own check patched to throw where it warns, against a stand-in for Claude's API:

- A new chat, its second turn, and a restart followed by one message all worked.
- A message after another provider's reply failed, and so did each of two more tries. A cold start with history failed, and so did its retry. None of the five sent the model anything.

The TypeError ends the SDK's input loop, outside the `try` around `replayFrames` in [`language-model.ts`](../../packages/ai-gateway/src/lib/providers/claude-account/language-model.ts), so `coldStartContent` is never reached. The person sees "Claude Code process aborted by user", which names neither the SDK nor the history. A retry fails the same way, so the chat is stuck on the Claude account for good.

Nothing changes until we bump the SDK: the app ships the SDK it was built with and runs the Claude Code that SDK names.

## Before any bump of the SDK

1. Look for the refusal in the new release. Unpack it (`npm pack @anthropic-ai/claude-agent-sdk@<version>`) and search `sdk.mjs` for `CLAUDE_SDK_PROMPT_HISTORY_ITEM_DEPRECATED` and `Sending conversation history`. A warning is safe to take. A thrown `TypeError`, or neither string, is not until a replay has passed.
2. Run `CLAUDE_ACCOUNT_LIVE=1 pnpm --filter @instrument-org/ai-gateway exec vitest run src/lib/providers/claude-account/continuity.live.test.ts` on a computer signed in to Claude Code. Its "mac B", "foreign turn" and "drift" checks replay assistant messages, so a refusal fails them. The unit tests fake the SDK and pass either way.

## Ways out

- **Write the history as a Claude Code transcript and resume it.** `resume` is what the warning points to, and moving a transcript file between computers is documented. The entries inside are Claude Code's own undocumented format, so it needs a check against each release. Requests come out the same as today's, but for a line naming the file of each picture a person attached, which Claude Code adds to messages from its input.
- **`SessionStore`** is marked alpha, and its entries are the same undocumented format. The SDK also runs a store-backed session in a temporary config folder it deletes afterwards, which leaves out the Mac keychain sign-in and our resume records, and it refuses `persistSession: false`, which one-offs use.
- **Writing to Claude Code's input past the SDK** depends on the program going on taking what its SDK has deprecated. Nothing says whether it will.
- **Text, by `coldStartContent`**, always works and loses pictures in the history, tool calls as calls, signed thinking and the prompt cache. It is the floor, not a replacement.
