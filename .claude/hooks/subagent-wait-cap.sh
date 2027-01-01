#!/usr/bin/env bash
# PreToolUse hook on Bash: gives a subagent's command at most 4 minutes in the
# foreground. A subagent's prompt cache lasts 5 minutes (a session's lasts an
# hour), so a longer wait means its whole context is written again, at 25 times
# the price of reading it. Claude Code moves the command to the background when
# the time is up, tells the agent so, and the agent goes on waiting with the
# cache warm. Anything unexpected lets the command run as it was asked.
input=$(cat)
grep -q '"agent_id" *: *"[^"]' <<< "$input" || exit 0
grep -Eq '"timeout" *: *[0-9]{6,}' <<< "$input" || exit 0
python3 -I -c '
import json, sys
LONGEST_MS = 240_000
asked = json.load(sys.stdin)["tool_input"]
if asked.get("timeout", 0) > LONGEST_MS and not asked.get("run_in_background"):
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "updatedInput": {**asked, "timeout": LONGEST_MS}}}))
' <<< "$input" 2> /dev/null
exit 0
