# Problem reports send the scripts the agent wrote

Date: 2026-12-03

Partly supersedes [Feedback reports send an outline of the chat, never what the agent read](2026-10-31-feedback-reports-send-an-outline.md), whose rule sent every heredoc body and long quoted word as its length.

## Context

A report about a task that gave up while filling a playlist arrived with nothing that showed why. The agent had written a Python script that rewrote the page's add command in place and clicked, and three runs of it sent no request at all. The outline sent the script as `<2470 chars>`, its two patches as `<302 chars>` and `<397 chars>`, and every `agent-browser eval` as its length. One script stands in for dozens of tool calls, so an outline without it loses most of what the agent did.

## Options weighed

- **Keep sizing scripts.** Safe, and a report about scripted work shows only that a script ran.
- **Send every heredoc and long word.** It sends memory saves, task briefs and notes written to Markdown, which quote what the agent read.
- **Send what an interpreter runs.** The text is code the agent wrote. It can still hold values the agent read (a list of ids, a search phrase), which the redactor runs over as it does everything else.

## Decision

A report sends as written:

- a heredoc whose command is an interpreter (`python`, `node`, `bash`, `osascript` and the like), as in `python - <<'PY'`;
- the word an interpreter runs after `-c` or `-e`, and the script after `agent-browser eval`;
- what `write_file` and `edit_file` write to a file with a code extension (`.py`, `.js`, `.sh`, ...).

Every other heredoc body and long word still goes as its length, and so does the output of every call.

## Consequences

- A report of scripted browser or file work shows what the script did, so a failure inside it can be found without asking the person.
- What a script embeds from what the agent read goes with it: an accepted risk, as a failed run's stderr is.
