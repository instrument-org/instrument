#!/usr/bin/env bash
# PreToolUse hook on Bash: refuses a session's first commit until that session
# (or subagent) has loaded the instrument-commit-message skill, and hands over
# the skill in the refusal, so a writer reads the rules before taking the style
# from `git log` and the retry goes through. Once the skill is in the
# transcript every later commit goes straight through. Anything unexpected lets
# the command run: this is a reminder, and scripts/commit-subject.sh is the check.
input=$(cat)

# A string field of the hook's JSON input, still JSON-escaped.
field() { grep -oE "\"$1\" *: *\"([^\"\\\\]|\\\\.)*\"" <<< "$input" | head -1 | sed -E "s/^\"$1\" *: *\"(.*)\"$/\1/"; }

# Where a command starts: the start, or after ; & | ( or a newline, past any
# VAR=value prefixes. A path or word named as an argument (ls, rg, sed) is not one.
start='(^|[;&|(]|\\n)[[:space:]]*([[:alpha:]_][[:alnum:]_]*=[^[:space:]]*[[:space:]]+)*'
commit="${start}git([[:space:]]+-[cC][[:space:]]+[^[:space:]]+)*[[:space:]]+commit(-tree)?([^[:alnum:]_-]|$)"
commit+="|${start}((ba)?sh[[:space:]]+)?([^[:space:]]*/)?scripts/commit\.sh([^[:alnum:]_.-]|$)"
grep -Eq -- "$commit" <<< "$(field command)" || exit 0

# A commit in another repository follows that repository's rules. The folder is
# the last cd or git -C before the commit, else the session's; one that can't be
# read, such as a shell variable, counts as this repository. -I keeps Python from
# loading a module, such as a json.py, out of the folder the session is in.
here=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --path-format=absolute --git-common-dir 2> /dev/null)
there=$(python3 -I -c '
import json, os, re, subprocess, sys
data = json.load(sys.stdin)
command = data["tool_input"]["command"]
folder = data.get("cwd") or os.getcwd()
commit = re.search(r"\bcommit(-tree)?\b|scripts/commit\.sh", command)
before = command[: commit.start()] if commit else command
for match in re.finditer(r"(?:(?:^|[;&|(\n])\s*cd|\bgit\s+-C)\s+(\"[^\"]*\"|\x27[^\x27]*\x27|[^\s;&|)]+)", before):
    path = os.path.expanduser(os.path.expandvars(match.group(1).strip("\"\x27")))
    folder = os.path.join(folder, path)
print(subprocess.run(["git", "-C", folder, "rev-parse", "--path-format=absolute", "--git-common-dir"], capture_output=True, text=True).stdout.strip())
' <<< "$input" 2> /dev/null)
[[ -n "$here" && -n "$there" && "$here" != "$there" ]] && exit 0

transcript=$(field transcript_path)
[[ -n "$transcript" ]] || exit 0
# A subagent's own calls are in its own transcript beside the session's, a
# workflow's subagents one folder further down.
agent=$(field agent_id)
if [[ -n "$agent" ]]; then
  for transcript in "${transcript%.jsonl}"/subagents/{,workflows/*/}agent-"$agent".jsonl; do
    [[ -f "$transcript" ]] && break
  done
fi
[[ -f "$transcript" ]] || exit 0
# This refusal hands over the skill itself, so the refusal counts as loading it.
marker='The instrument-commit-message skill follows'
grep -Eq "\"skill\":\"([^\"]*:)?instrument-commit-message\"|\"file_path\":\"[^\"]*instrument-commit-message/SKILL\\.md\"|$marker" "$transcript" && exit 0

skill="$(dirname "${BASH_SOURCE[0]}")/../../.agents/skills/instrument-commit-message/SKILL.md"
reason="Check this commit message against the rules below, then commit again; git log has older subjects that break them, so do not copy those. Later commits in this session go through. $marker:"
python3 -I - "$reason" "$skill" << 'PY' || exit 0
import json, sys
reason, skill = sys.argv[1], sys.argv[2]
text = open(skill).read()
print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": reason + "\n\n" + text}}))
PY
