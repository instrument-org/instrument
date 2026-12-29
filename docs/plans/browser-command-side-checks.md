# Make a browser click start fewer programs

Status: open. Not started. The approach is still to be researched (see [What to research](#what-to-research)). Building it waits for the workspace to run in its host process ([workspace-in-its-host-process.md](workspace-in-its-host-process.md)), which moves the files it changes.

## Why

A `click` or `press` that is its own bash call starts eight `agent-browser` processes, one after another except the last two. Two do work only agent-browser can: the action, and the snapshot `Page after` ends the call with. The other six are checks the wrapper adds, in [`agent-browser.ts`](../../packages/workspace/src/lib/shell-commands/agent-browser.ts):

| When | Process | What it is for |
| --- | --- | --- |
| Before the action | `wait --load domcontentloaded` | The page has a document to act on |
| Before the action | `eval` of the live regions | What the page's messages said, to tell what the action changed |
| After the action | `wait 20` | A form's submit has started its navigation |
| Before the snapshot | `wait --load domcontentloaded` | A page the action opened has a document |
| With the snapshot | `tab list --json` | Names the page the snapshot is of |
| With the snapshot | `eval` of the live regions | What the page announced |

A click whose page goes to another document while the read waits for its requests starts a ninth, one more load wait. An `open` starts five: itself, a load wait, the snapshot and two tab lists, one of them to say where its tab stands. Any other command that reads or acts on the page starts two, itself and a load wait.

The checks came one at a time, each for a reason that still holds: ending an action with a snapshot (`a0f64cff4f`) saves the model a whole step, then the live regions (`f4d3503d7f`), the pause (`17988bf5ae`) and the hold for a page's requests (`92f7e62c62`). None of them is the problem. Starting a program for each is.

## What it costs

Starting the CLI only to print its version, median of 30:

| Computer | One start | Through the macOS sandbox, as the app starts it |
| --- | --- | --- |
| Fast Apple silicon Mac | 5 ms | 12 ms |
| Older Intel laptop | 9 to 10 ms | 21 ms |
| Windows desktop, several years old | 20 ms | none |

The first start after the file has been idle is slower, once: about 18 ms on the fast Mac and about half a second on the other two. On that Windows desktop any small program took the same 20 ms, so the cost there is Windows starting a process, not agent-browser.

Worked out from those and not measured: up to about 80 ms of a click on a fast Mac and about 150 ms on Windows or an older Mac, so 2.5 to 5 seconds over 30 clicks. That was about 1% of the time in the turns looked at, most of which is the model. An overloaded computer, or an antivirus program that scans each start, would make it worse, and neither is measured.

So it is worth doing for clicks that feel quicker and for depending on the CLI less, and not worth risking a wrong read for.

## Ways to do it

**1. Do the six checks in the workspace.** They go through `BrowserConfig` (`sendCommand`, and what the app already knows about its tabs), as the hold for a page's requests does ([`page-requests.ts`](../../packages/workspace/src/lib/page-requests.ts)). The action and the snapshot stay with the CLI, which owns the refs and the delta. Eight starts become two. One check at a time, each its own commit, starting with the ones that run nothing in the page: the pause, then the tab list, then the two load waits, then the two live region reads.

**2. Send commands to agent-browser's daemon directly.** The CLI is a thin client: the first command starts a background daemon for the session, and every command after it is one line of JSON over a local socket, answered with one line of JSON. The daemon holds the browser connection, the refs and the snapshot revisions. The workspace could write those lines itself and start no process for any of the eight, the action and the snapshot included. Tried against 0.45.1 in a small page in a headless browser, on a busy fast Mac outside the macOS sandbox, median of 20:

| Command | Through the CLI | Over the socket |
| --- | --- | --- |
| `tab list` | 5.8 ms | 0.2 ms |
| `get url` | 8.8 ms | 0.5 ms |
| `snapshot -i` | 9.0 ms | 2.0 ms |
| `click` | 65.8 ms | 51.5 ms |

- Refs and `--delta` revisions carried across the two: a ref from a CLI snapshot worked in a socket click, and a socket snapshot counted on from the CLI's revision.
- The socket is `<session>.sock` in the folder `AGENT_BROWSER_SOCKET_DIR` names, which the app already sets. On Windows it is a loopback TCP port, written to `<session>.port`. `<session>.version` says which version answers.
- It is not documented as something to build on, so a new agent-browser version could change it without notice.
- The CLI does work the workspace would take over: starting the daemon, and starting it again when it has gone or its settings changed, turning arguments into the JSON, the settings it attaches to each command, knowing which commands are safe to send twice, and writing the text the agent reads (a delta comes back as data, and the CLI writes the sentence).
- The daemon runs one command at a time for a session.

**3. Send several commands in one start.** `batch` takes a list and runs it in one process, over the same socket. The wrapper refuses it to the agent, whose list would skip the wrapper's rules, but could use it itself. The hold for a page's requests, the bounds on each check and the notes between them all run between commands, so this fits least well.

**4. Own more of it.** Take over the parts of agent-browser the app leans on, as bash commands were, up to running clicks and snapshots over the app's own connection to the page. [The wrapper's decision](../decisions/2026-07-10-managed-agent-browser-wrapper.md) turned this down because it would duplicate the CLI. It stays the largest piece of work and the one that ends the dependency.

These combine. 1 and 2 both keep agent-browser's own click and snapshot, 2 removes the most starts for the least new browser code, and 4 can follow either.

Tried before: building `Page after` on agent-browser's own `--observe`, which returns what an action changed in the same command. It added 30 to 300 ms to a call and did no better in evals.

## What to research

- **Is the socket safe to build on?** Whether upstream would document it or keep it steady, how often its messages changed between releases, and whether anything else speaks it. Its MCP server is no shortcut: it starts the CLI for each tool call.
- **What does the CLI add between the arguments and the socket?** Read `cli/src/main.rs`, `cli/src/commands.rs`, `cli/src/connection.rs` and `cli/src/output.rs`, with `cli/src/native/daemon.rs` for the other end. The size of that is the size of option 2.
- **Where do the 50 ms inside a click go?** They are in the daemon or the page, so no option but 4 or a change upstream reaches them. In the app the commands also pass through the CDP bridge, which this did not measure.
- **What do canceling and a lost reply do** when the command has reached the daemon and there is no CLI process to stop?
- **How do others do it?** What each runs per action, how it names elements, and how it decides a page has settled:
  - In `agent-reference`: `agent-browser` and `agent-browser-fork`, `orca` (its built-in browser is driven through agent-browser), `browseros`, `bb`, `openclaw` (`extensions/browser`), `openwork`, `kangentic`.
  - To add: Playwright and its MCP server, Puppeteer, `chrome-devtools-mcp`, Stagehand and browser-use.

What should come out is one recommended way, what it takes, and what it would do to a click's time.

## What has to stay true

- **The same tab.** A check looks at the tab the CLI's own commands go to, which can change during a bash call (`tab`, `click --new-tab`, a tab that closed).
- **The load wait still orders things.** A command sent during a navigation is held by the browser until the new document commits. The hold for a page's requests also relies on the wait's round trip to have brought in the requests the page started.
- **An open dialog blocks nothing.** The pause runs nothing in the page because a script there would wait behind a dialog the action opened.
- **Every check stays bounded and optional.** One that fails or runs out of time never fails the agent's command.
- **Cancelling the bash call cancels them.**
- **Without the app's window the CLI still does them.** An eval with no window (`hasNoWindow`) drives a browser agent-browser starts for itself, which `BrowserConfig` cannot reach.
- **What the agent reads does not change.**

## Checking it

- **Before building anything, time whole clicks in the app**: on a visible page and on one out of sight, on a Mac and on Windows, split into program starts, the page and the waits. The times above are of the programs alone.
- Count the processes a `click`, an `open` and a `snapshot` start, before and after: a click goes from eight to two, or to none over the socket.
- In the running app: a click that navigates, a form that submits, a save that announces a message, an action that opens a dialog, and a link that opens a tab. Each gives the agent the same text as before.
