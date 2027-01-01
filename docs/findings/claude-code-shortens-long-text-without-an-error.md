# Claude Code shortens long text without an error

**Status:** contained, checked 2027-01-01 against Claude Code 2.1.354. Every route we use carries more than the app sends, and a test against the real program holds that. On a person's computer, the app reports any text that arrives short.

Claude Code puts a limit on most of the ways text reaches the model. Over it, the request still succeeds: the model gets a file path and the first 2 KB, or a text that stops partway, and nothing tells us. Claude account chats have met it twice, each time as a model answering from text it never got: a tool result over 50,000 characters (`f8bcc78c2b`), and notes beside a tool's results (`97d7fa4bc7`).

The second looked like messages arriving in the wrong order. A chat's tasks had all finished and their reports went in together, oldest first, so the first 2 KB was the oldest report, which said the others were still working. The chat repeated that to the person. Order was never wrong.

## The limits

| Text | Limit | Over it | What we do |
| --- | --- | --- | --- |
| A tool's description | 2,048 characters | cut | `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` |
| A tool's result | 50,000 characters, or up to 500,000 where the tool asks | a path and the first 2 KB | every tool asks for 500,000, and ours cap their own output near 50,000 |
| A hook's text, which carries the app's notes beside results | 10,000 UTF-16 units for each hook, with none found on the total | a path and the first 2 KB | `hookTexts` packs whole notes into up to 12 hooks; more than that goes as a turn of its own |
| A message on the input | none found at 600,000 characters | | |
| History from a transcript | none found at 600,000 characters | | |

Claude Code also has a limit of 25,000 tokens on an MCP result, which we raise with `MAX_MCP_OUTPUT_TOKENS`. A result of 180,000 characters arrived whole without it, so a tool's own limit seems to win.

## What holds it

[`replay-transcript-claude-code.test.ts`](../../packages/ai-gateway/src/lib/providers/claude-account/replay-transcript-claude-code.test.ts) sends each of these past the size the app produces through the real Claude Code and counts the lines that reach the model, in a running process and again after a replay. It runs before a change to the SDK's version lands, so a new or lower limit fails there. Text sent by a new route needs a case in it.

On a person's computer, `shortenedTexts` looks after each finished step of a session that keeps a transcript. Claude Code writes what it gave the model ahead of the reply: a note, a result or a message as it was, or what it put in place of one. A text of ours that is not there whole is reported once until the app restarts, as counts and a length, and Help names the chat. That reply has already been given, and the chat goes on as it is. It does not see instructions, tool descriptions or pictures, and history is `unreadHistory`'s, which tells a result by its id and not its text. One-off requests keep no transcript. When the transcript is gone or not written within two seconds, the log says the check could not tell.

The same test runs the check over each of its steps, so a release that records text another way fails there instead of raising false alarms.

## Another way to send notes

Notes could go on the input as messages, which has no limit we found. Claude Code then tells the model they are the person's words, which is why they go through a hook (`49a42fcced`).
