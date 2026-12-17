# A sandboxed tool reports the wrong cause

**Status:** two cases fixed, the rest listed below, checked 2026-12-15.

## Context

A program the sandbox refuses something rarely says so. It maps the refusal to the nearest failure it knows, and the agent believes it: Hex's command line said Hex was not running while it was, and `gh` said a good token was invalid, which had the agent tell the person to sign in again and stop a release.

## What we found

The macOS profile's service rules were run against about forty commands, beside the same commands with no sandbox, then one rule at a time where the answer differed. These gave a wrong or empty answer rather than a refusal:

| What is closed | What the tool says | What the agent gets |
| --- | --- | --- |
| Signals, which closed `kill(pid, 0)` too | `hex status`: "Hex is not running" | macOS answers signal 0. On Linux and Windows the process is hidden, and `hiddenProcessNote` says so |
| The Keychain, and on Linux the session bus its secret service is on | `gh auth status`: "The token in default is invalid"; `gh repo view`: HTTP 401 | For `gh` and `stripe`, run by name: a refusal until the person connects the command line as an app, then the sign-in itself ([agent-sandbox.md](../architecture/agent-sandbox.md)). From a script: nothing |
| The same | `gh api` on a public endpoint: exit 0, signed out, 60 requests an hour rather than 5,000 | The same as the row above |
| The same | `security find-identity`: "0 valid identities found" | nothing |
| Apple Events, refused to any sandboxed sender | `utmctl list`: exit 0 and an empty list | nothing |

`gh` names the source of the token it tried, and `default` is what it says when it found none, so that text is never a token GitHub turned down.

Unaffected on macOS: https in `curl`, Python and Node, `git` over https, `xcodebuild -version`, `swift`, ad-hoc `codesign`, `mdfind`, `defaults read`, `system_profiler`, `pbpaste`, and Claude Code's and Codex's own sign-ins, which were in files on the Mac measured.

On Linux, loopback and the system bus answer, and `systemctl --user` fails saying it cannot reach the bus. On Windows nothing was run for this: Hex's check there is `OpenProcess`, and [windows-sandbox.md](../architecture/windows-sandbox.md) records that a held program sees only its own processes and an empty credential store.

### A sign-in that is read and renewed, and not saved

Some tools renew a sign-in by spending the one on disk. Where a command may read that file and not write it, the service accepts the old sign-in once, the new one is lost, and the person's own terminal is signed out. Render's command line did this against a stand-in service with made-up tokens: one command in the sandbox, then `render login` asked for in the terminal. Neon's and Railway's did the same. With the folder closed to reading as well, the terminal stayed signed in, so the three folders are sign-in places (`places.ts`) and ask first. The same is why `stripe` gets its Keychain and config folder to write, not only to read.

Railway documents that it replaces the sign-in on each renewal. Neon's and Render's real services were not asked.

Sentry's `sentry` (cli.sentry.dev) and `vercel` renew the same way: Sentry's server replaces both the access and the refresh token on each renewal (`ApiToken.refresh`), and Vercel's CLI changelog has a renewal by another process leave its own refresh token unusable. `sentry` keeps its sign-in in a WAL-mode SQLite file, `~/.config/sentry/cli.db`, which it cannot open where it may read it and not write it ("unable to open database file"), while any other program could read the token in it; so `~/.config/sentry` is a sign-in place too. Vercel's `~/Library/Application Support/com.vercel.cli` is already asked for on its own card, as other apps' files are. A yes to either folder opens it to changes, so a renewal is saved.

## How other agents' sandboxes compare

- The macOS profiles of Codex, Grok Build (a copy of Codex's), Anthropic's sandbox-runtime and MXC all deny by default and allow `signal (target same-sandbox)`, so the same pid check fails in each. None lets signal 0 through.
- They also list the sysctls, Mach services and IOKit classes a program may use, and their comments record what broke before each was added (Python's semaphores, OpenMP, Java, Go's certificate checks). Our profile allows by default, so none of those apply to it.
- Codex, sandbox-runtime, MXC and DeepSeek's harness give a Linux command its own process namespace, as ours does.

## What might resolve the rest

macOS reports each Keychain refusal to the system log by process, and of ten commands tried only `gh`'s two and `security`'s caused one, so `SeatbeltRefusals` could carry the refusal of a service as it does a file's, which would reach any other tool, and `gh` in a script.

When a tool the agent runs says something is missing, signed out or not running, run it outside the sandbox before believing it.
