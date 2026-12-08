# An app's command line runs code outside the sandbox

**Status:** accepted as outside the threat model ("What another app does for the agent"), found 2026-12-07 on Obsidian 1.15.1 (macOS 27).

## Context

Obsidian 1.12 shipped an official command line, `obsidian` (`Obsidian.app/Contents/MacOS/obsidian-cli`), which the directory lists as Obsidian's way in (a `cli` way in `catalog-seed.json`). It is a thin client: it connects to the running app over a Unix socket in the home folder, `~/.obsidian-cli.sock`, and the app does the work. The user turns it on in Obsidian's Settings › General, with the Command line interface switch under Advanced at the bottom, then registers the command from the dialog that follows.

## What we found

**The sandbox lets the client reach the socket.** Run from the agent's shell (`script:run-bash`, Seatbelt on), `obsidian version` and `obsidian vaults` answer, so the native profile allows connecting to a socket in the home folder.

**What the app does on the other end is outside every rule.** The app is an Electron app with Node in its renderer, and the client's `eval` command runs JavaScript there. From the agent's shell, `ls ~/Library/Keychains` is refused ("marked Not allowed in Settings › Permissions"), while

```bash
obsidian eval code="require('fs').readdirSync(require('os').homedir() + '/Library/Keychains').length"
```

answers `=> 3`. The same command can read or write any file the user can and start any program, unsandboxed. `plugin:install` (a community plugin is code the app runs) and `command id=<id>` (any command a plugin registered) reach the same place by other routes.

**It does not depend on the directory entry.** Any user who turns on Obsidian's command line has given every chat this way out, and a model that knows the CLI can find `eval` in `obsidian help`. The directory entry makes it likelier by pointing the agent at `obsidian help`.

**The class is wider than Obsidian.** Any program a chat can start that hands its arguments to an app running outside the sandbox (over a socket, Apple events, a URL scheme, a local HTTP server) carries the app's reach, not the sandbox's. `osascript` is already held to the Mac app grants for this reason (`agent-sandbox.md`).

## What was weighed

- Refuse the app's code-running subcommands by reading the command line (`eval`, `plugin:install`, `dev:*`), as the shell already reads other commands' operands. Cheap, and leaves the reading and writing commands, which reach only the vault, which the user chose to expose by turning the command line on.
- Hold the socket closed in the native profiles unless the chat has the app granted, as a Mac app is asked for with `ask_permission`, so turning the CLI on in Obsidian does not open it to every chat without a card.
- Both: the grant decides whether the app is reachable at all, and the refusal keeps a granted app from being a way out.

None was taken. A refusal list is per app and per version, and the socket rule holds only for an app that listens on a file in the home folder, while one on a loopback port is reachable under the network access the threat model already leaves open. The person turning on an app's command line, and connecting it, is the consent. The shell holds to the second half: a program that is an app's command line is refused until that app is connected (`lib/apps/command-gate.ts`), so turning the command line on in the app does not by itself open it to a chat.
