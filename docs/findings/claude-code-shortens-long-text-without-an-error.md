# Claude Code shortens long text without an error

**Status:** contained, checked 2027-01-01 against Claude Code 2.1.354. Every route we use carries more than the app sends, and a test against the real program holds that. Outside a replay, nothing on a person's computer notices when text was shortened.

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

`unreadHistory` checks what Claude Code read on a person's computer, but only after a replay. A note or a result given to a running process is not checked.

## Another way to send notes

Notes could go on the input as messages, which has no limit we found. Claude Code then tells the model they are the person's words, which is why they go through a hook (`49a42fcced`).
