---
name: chat-records
description: Search or list what the agent did in chats, one or thousands, from their records: every command and tool call with its input, outcome, error and output, and what the person and the agent wrote. Use before writing a script or jq over `ses_*.jsonl`, and for "how did chats do X", "find the calls that failed with Y", or a raw record that a transcript or digest leaves out.
---

# Chat records

`script:chat-calls` lists the tool calls in chats' records, one row each. Read-only, a few seconds for thousands of chats.

```bash
chat_calls() { pnpm --silent --filter @instrument-org/workspace run script:chat-calls "$@"; }
chat_calls <folder> --tool bash --match 'agent-browser (click|fill)' --failed --since 2026-12-01
chat_calls <folder> --output 'No such file' --width 500
chat_calls <folder> --text --match 'invoice'             # words the person or the agent wrote, and calls
chat_calls <folder> --json | jq -r 'select(.tool == "bash") | .input.command'
```

- A row is `<time>  <tool>  <outcome>  <input>`, then its error and output, under a line naming the chat's folder and session, which `transcript-digest` takes as `<folder> --session <session>`. `--json` gives each row whole. `--help` lists every option.
- The last line, on stderr, is how many calls of how many it listed: quote both when you report a rate.
- It prints people's own words. Read them here; quote only counts in anything shared or committed.

A folder is anything holding `ses_*.jsonl`, to any depth:

- this computer's chats: `<userData>/machine/<local id>/records/chats`, `<userData>` being `~/Library/Application Support/Instrument` for the installed Mac app and `<local id>` the workspace's in its `workspaces.json`. The workspace folder's `.instrument/chats` is the copy that syncs, where a log can still be only in the cloud;
- one chat: its folder in either, the `Records folder` of Copy › Developer Details;
- eval runs: a results folder, which keeps each run's `record/`;
- problem reports' files: `reports files <id> --out <folder>/<id>` (`problem-reports` skill), with most text replaced by its length.

For how often commands fail, or whether a note helps, `script:agent-usage-report` counts the same calls (`transcript-digest` skill). To read one run, start with `transcript-digest`.

## The files

Each log is `<session>.<device>.jsonl`, one JSON record a line, the first being the session's header (`t: "session"`, with `parent` and `handle` on a task's). After it come `message`, `part`, `state`, `retract`, `rollover`, `stopped` and other records. A chat's settings (title, starred, archived, project, model) are `set` records in `settings.<device>.jsonl` beside them. `docs/architecture/chat-records.md` has the format.

A part is written again each time it changes, a call when it starts and when it ends, so a script of your own keeps the last line for each `part.toolCallId ?? part.metadata.id`; one that counts lines counts calls twice. Reuse `readLoggedParts` (`packages/workspace/scripts/lib/chat-logs.ts`), which does that. For records that are not parts, `jq` is enough:

```bash
# The sessions in a chat: the chat's own has no parent, each task names it.
head -qn 1 <folder>/ses_*.jsonl | jq -c 'select(.t == "session") | {id, parent, handle}'
```

Reading a record never changes a chat. Never edit one to set up a state you want to see: make it through the app, or seed a workspace.

A chat from 1.x or an early beta may have only a database. `script:query-chat-db <chat folder or .db> --schema`, then `--sql "<select>"`, reads it without changing it.
