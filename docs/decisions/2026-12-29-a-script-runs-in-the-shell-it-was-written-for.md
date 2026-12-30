# A script runs in the shell it was written for

Date: 2026-12-29

Narrows [the shell stays just-bash](2026-10-12-the-shell-stays-just-bash-and-real-programs-do-the-rest.md) and extends [programs on the PATH run natively](2026-10-12-programs-on-path-run-natively.md), under which `./script.sh` with a `#!` line already ran in its own interpreter while `bash script.sh` was read by just-bash.

## Context

A repo's own script failing in a chat led to comparing just-bash with GNU bash on what repo scripts use. just-bash had no `trap` and left `BASH_SOURCE` empty, and the second is the worse: `cd "$(dirname "${BASH_SOURCE[0]}")/.."` succeeds in the wrong folder, so a cleanup script would clean whatever folder the call was in. just-bash also has no `$!`, job control, `select` or `coproc`.

The scripts agents write are the opposite case. In one person's chats over sixteen weeks (8,885 `bash` calls), all 141 runs of a script file named with `bash` or `sh` were of files in a chat's work folder, and 104 of them called `agent-browser` or `instrument`, which exist only in just-bash. Among 1,238 shell scripts in that person's repos, 363 used something just-bash lacks.

## Options weighed

- **Real bash for every script file.** Rejected: it breaks most of the scripts agents write.
- **Real bash for a script with a `#!` line.** Rejected: of 111 scripts agents had left in work folders, 90 had one, and 45 of those called `agent-browser`.
- **Read the script for what it needs.** Rejected: what a script calls is not reliably in its text.
- **Only fix just-bash.** Done as well, for Windows and for a repo cloned into a work folder, but it can't cover job control, and each gap is found by a person's script failing.
- **By folder.** Chosen: who a script was written for is where it is.

## Decision

`bash script.sh` and `sh script.sh` run in the computer's own shell when the script, links followed, is outside every chat's work folder, the temp folders and the skills folders. just-bash runs the rest, and gains `trap` (EXIT, ERR, RETURN) and a `BASH_SOURCE` that names the script.

It opens nothing. The sandbox and the folder rules hold the script as they hold any program, `/bin/bash script.sh` and `./script.sh` could already run it that way, and the script reaches less than one in just-bash does: no `instrument`, no connected apps, no browser.

## What it costs

- A script saved in a project that calls `agent-browser` or `instrument` is refused there, with what to do.
- On a Mac with no newer one installed, `bash` is Apple's 3.2, as it is in the person's own terminal, so a script using associative arrays that just-bash ran prints an error there, and unless it has `set -e` it can carry on with wrong names: every word used as a key is one slot, and a rename script gives several files one name. `mapfile` leaves its list empty the same way. The tools are Apple's too, so `stat -c` and `date -d` print an error and nothing else, which arithmetic reads as 0, and a script that deletes by age finds every file old. The agent is told to write a script it saves in the person's folders for the computer's own shell and tools (`savedScriptText`).
- On Windows every script stays in just-bash.

## What would change it

Agents often saving scripts that call our commands into people's projects, which would mean making those commands work from a real shell, or a bash on Windows we can count on.
