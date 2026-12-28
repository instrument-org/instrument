# The Claude Agent SDK is going to refuse the history a Claude account chat replays

**Status:** contained, checked 2026-12-23 against Agent SDK 0.3.354, which we pin, and 0.3.357. We send the SDK no assistant messages; history goes to Claude Code as a transcript we write, whose format is undocumented.

## What the SDK will refuse

`query()` takes a stream of user messages. An `assistant` message, or a `system` message with subtype `compact_boundary`, pushed into that stream gives the process warning `CLAUDE_SDK_PROMPT_HISTORY_ITEM_DEPRECATED`: "Sending conversation history this way is deprecated, and a later release will refuse it with a TypeError. To continue an earlier conversation, pass its session ID in the resume option, and pass only user messages."

A replay sent that way would not have fallen back to text on that day. The TypeError ends the SDK's input loop, so the step fails with "Claude Code process aborted by user", and a retry fails the same way. With the pinned SDK patched to throw where it warns, five of five replaying steps failed before reaching the model, two of them first tries and three retries, while new chats and turns of a running process worked.

## Which steps replay

A step replays history whenever its Claude Code process has not seen all of the chat: a chat from another computer, a transcript that no longer reads, changed tools or instructions, a chat that comes back after another provider answered, the message after a reply the person stopped, a task that carries its parent's step, and a one-off request with history.

## What we do

[`replay-transcript.ts`](../../packages/ai-gateway/src/lib/providers/claude-account/replay-transcript.ts) writes the history but for its last message as a Claude Code transcript, on its own or after an entry of the one Claude Code left, and the process forks it at the last entry written. The step then sends only the last message, and the file is removed when it ends.

`resume` and moving a transcript file between computers are documented. The entries are not, so a Claude Code release can read them differently:

- **It reads none of them, or not the last.** Claude Code fails on the entry it was told to start at, before any reply, and the same step goes on as text (`coldStartContent`). The log says "did not start on the transcript written for it", and the app reports it once the text went through. Renaming an entry's `message` or changing its `type` ends here.
- **It passes over some and still starts.** Claude Code says nothing of it, and the model answers from less history. Renaming `uuid`, `parentUuid` or a user message's `content` ends here. `replay-transcript-claude-code.test.ts` catches it before a release ships, by reading what Claude Code sends the model.

On a person's computer, `unreadHistory` looks for the second after each replay that keeps a transcript: Claude Code writes the conversation it read into its new transcript, so a block of ours missing there never reached the model. That one answer has already been given from less history. The app then reports how many blocks were left out, drops the session, and gives Claude Code all history as text until it restarts. One-off requests (a title, a question asked beside a chat) keep no transcript and are not checked, and neither is a picture or thinking left out on its own.

Both reports go through [`report-unseen-error.ts`](../../apps/studio/src/electron-main/lib/report-unseen-error.ts): sent to us at once where the person has error reports sent automatically, and otherwise kept on the computer. History left out also waits in Help, naming the chat, for the person to send or dismiss.

The app runs only the Claude Code its Agent SDK names, or, until that one is downloaded, an older one no older than `OLDEST_CLAUDE_CODE`. It never runs a newer one, so the format changes under it only when we bump the SDK.

## Before any bump of the SDK

`replay-transcript-claude-code.test.ts` drives the real Claude Code against a stand-in for Claude's API, so it needs no account and spends nothing. CI runs it on Linux and Windows, and `scripts/land.sh` runs it before a change to the SDK's version lands. To run it by hand: `CLAUDE_ACCOUNT_LIVE=1 pnpm --filter @instrument-org/ai-gateway exec vitest run src/lib/providers/claude-account/replay-transcript-claude-code.test.ts`.

Then run `continuity.live.test.ts` beside it on a computer signed in to Claude Code, where Claude has to answer from the replayed history.

The unit tests fake the SDK and pass whatever it does.

## What else was weighed

- **`SessionStore`** is marked alpha, and its entries are the same undocumented format. The SDK also runs a store-backed session in a temporary config folder it deletes afterwards, which leaves out the Mac keychain sign-in and our resume records, and it refuses `persistSession: false`, which one-offs use.
- **Writing to Claude Code's input past the SDK** depends on the program going on taking what its SDK has deprecated. Nothing says whether it will.
- **Text for every replay** loses pictures in the history, tool calls as calls, signed thinking and the prompt cache.

Claude Code adds a line naming a file to each picture a person attaches when it comes in on its input. A picture replayed from a transcript has no such line.
