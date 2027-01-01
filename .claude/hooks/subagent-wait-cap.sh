#!/usr/bin/env bash
# PreToolUse hook on Bash: gives a subagent's turn at most 4 minutes of
# foreground commands. A subagent's prompt cache lasts 5 minutes (a session's
# lasts an hour), so a longer wait means its whole context is written again, at
# 25 times the price of reading it. Commands sent in one turn can run one after
# another, so each gets what is left of the turn's 4 minutes: the age of its
# call in the agent's log, which has the call once an earlier one has run.
# Claude Code moves a command to the background when its time is up, tells the
# agent so, and the agent goes on waiting with the cache warm. Anything
# unexpected lets the command run as it was asked.
input=$(cat)
grep -q '"agent_id" *: *"[^"]' <<< "$input" || exit 0
python3 -I -c '
import datetime, json, os, sys, time
LONGEST_MS = 240_000
SHORTEST_MS = 5_000
call = json.load(sys.stdin)
asked = call["tool_input"]
if asked.get("run_in_background"):
    sys.exit()
left = LONGEST_MS
log = os.path.join(call["transcript_path"][: -len(".jsonl")], "subagents", "agent-" + call["agent_id"] + ".jsonl")
try:
    with open(log, "rb") as f:
        f.seek(max(0, os.path.getsize(log) - 2_000_000))
        for line in f:
            if call["tool_use_id"].encode() in line and b"\"tool_use\"" in line:
                sent = datetime.datetime.fromisoformat(json.loads(line)["timestamp"].replace("Z", "+00:00"))
                left -= int((time.time() - sent.timestamp()) * 1000)
                break
except (OSError, ValueError, KeyError):
    pass
left = max(left, SHORTEST_MS)
if asked.get("timeout", 120_000) > left:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "updatedInput": {**asked, "timeout": left}}}))
' <<< "$input" 2> /dev/null
exit 0
