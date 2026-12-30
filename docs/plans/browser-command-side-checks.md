# Make a browser click start fewer programs

Status: done. The checks and the follow-up snapshot go over the daemon's socket ([`agent-browser-checks.ts`](../../packages/workspace/src/lib/shell-commands/agent-browser-checks.ts)), and a click starts one program. Not measured on Windows. [What it came to](#what-it-came-to) has the numbers; what comes before it is the case for the change as it stood.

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

A click whose page goes to another document while the read waits for its requests starts a ninth, one more load wait. An `open` starts five: itself, a load wait, the snapshot and two tab lists, one of them to say where its tab stands. Most others that read or act on the page start two, itself and a load wait; a `reload`, a `dialog` answer or a command about tabs starts four to eleven.

The checks came one at a time, each for a reason that still holds: ending an action with a snapshot (`a0f64cff4f`) saves the model a whole step, then the live regions (`f4d3503d7f`), the pause (`17988bf5ae`) and the hold for a page's requests (`92f7e62c62`). None of them is the problem. Starting a program for each is.

## What it costs

Whole clicks in the app, each a bash call of its own on a small local page, on a busy fast Apple silicon Mac (median of 12 to 14):

| Page | Whole click |
| --- | --- |
| Out of sight | 237 ms |
| Out of sight, with a live region that stays quiet | 569 ms |
| On screen, before the pointer's glide was halved | about 615 ms |
| On screen, since | about 420 ms |

- **Program starts.** In a headless browser under the app's macOS profile, a click's eight starts took 204 ms, two took 113, one took 96 and none took 77. One start through the profile is about 12 ms on that Mac, 21 ms on an older Intel laptop, and 20 ms with no profile on an older Windows desktop. Each start also writes the config file, and on Windows makes, reads and deletes two output files.
- **agent-browser's scroll wait.** Since 0.45.1 every input waits two frames and at least 32 ms for scrolling to settle (`scroll_settle.rs`), about 42 ms of a click in a headless browser. Upstream's shorter wait applies only to a Chrome agent-browser launched. For ours the shorter wait would save about one frame, so it is not worth asking for alone.
- **The live region wait.** A page with a live region that announces nothing holds the read until 500 ms after the action began (`LIVE_REGION_SETTLE_MS`), which takes back most of what fewer starts save there.
- **The pointer's glide**, only on a page on screen: 70 to 190 ms by distance.

Program starts were about 2% of the time in browser calls in the chats looked at. This is worth doing for clicks that feel quicker, and not worth a wrong read.

## The way

**The CLI runs the agent's own command, and the workspace sends its checks and the follow-up snapshot to agent-browser's daemon itself.** The CLI is a thin client: its first command starts a daemon for the session, and each command is one line of JSON over a local socket, answered with one line. A click goes from eight starts to one.

- The CLI has just made sure the daemon is up, so starting it, its settings, its version check and the text of the agent's own command all stay the CLI's.
- The checks run in the daemon's own tab and selected frame. Done through `BrowserConfig` they would have to track both: only the daemon knows the frame `frame` picked, and which tab it moved to after a close.
- They still go through the CDP bridge, so its local-file and tab checks apply.
- It works with no window too, so ordinary evals run the same path.

What it takes:

- A client that connects to `<session>.sock` in `AGENT_BROWSER_SOCKET_DIR` (on Windows, the loopback port in `<session>.port`), writes one line with an id and reads one, with a timeout and a cancel.
- The CLI for a check when no daemon answers: before a session's first command, and after five idle minutes.
- The snapshot's delta read from the reply's data, where `startLine` counts from 0 and the CLI's text from 1. A reply's `warning` and `data.webmcp` ride on whichever command comes next, so the reader has to pass them on.
- The 20 ms pause as a plain timer, its length measured again with the program starts around it gone.
- A check at each agent-browser upgrade, in the script that records its output, since the unit suite refuses to start the real binary. Upstream documents nothing about the socket and calls the HTTP route that relays to it internal. The commands used here kept their shape from 0.28.0 to 0.45.1; how settings and the daemon's start travel did not, which is why those stay with the CLI.

Turned down:

- **Every check through `BrowserConfig`**: for the frame and the tab above, and evals with no window would keep a second path.
- **The agent's own command over the socket too**: about 20 ms more, for taking over the CLI's argument parsing and printed text.
- **`batch`**: the hold for a page's requests and the notes run between the commands.
- **Owning clicks and snapshots over our own connection**: OpenCode's desktop browser does, in about 10,900 lines, with many fixes for cross-site frames and the order of navigation events. If it is ever wanted, Playwright takes a transport object in place of a socket, though the snapshot the agent reads would change.
- **agent-browser's `--observe`**: 30 to 300 ms slower a call, no better in evals.

Worth trying after: run the next command's load wait and first live region read while the model is thinking, dropped if the page changed. Bonker does, and its click went from 66 to 32 ms with a second between commands.

## What has to stay true

- **The same tab.** A check looks at the tab the CLI's own commands go to, which can change during a bash call (`tab`, `click --new-tab`, a tab that closed).
- **The load wait still orders things.** A command sent during a navigation is held by the browser until the new document commits. The hold for a page's requests also relies on the wait's round trip to have brought in the requests the page started.
- **An open dialog blocks nothing.** The pause runs nothing in the page because a script there would wait behind a dialog the action opened.
- **Every check stays bounded and optional.** One that fails or runs out of time never fails the agent's command.
- **Canceling the bash call stops waiting for them.** The daemon finishes a command it has been sent either way, and runs one command at a time for a session, so a check that is given up still holds the agent's next command.
- **It works without the app's window.** An eval with no window (`hasNoWindow`) drives a browser agent-browser starts for itself, whose daemon answers the same way.
- **What the agent reads does not change.**

## Checking it

- Time the same four clicks in the app, on a Mac and on Windows, where nothing here was measured.
- Count the programs a `click`, an `open` and a `snapshot` start, from each call's `ran`: a click goes from eight to one.
- In the running app: a click that navigates, a form that submits, a save that announces a message, an action that opens a dialog, a link that opens a tab, a tab that closed, and a read inside a selected frame. Each gives the agent the same text as before.

## What it came to

Whole clicks in the app as above, 40 a row, the two ways alternating in one running app (median, and the slowest tenth):

| Page | Program starts | Socket |
| --- | --- | --- |
| Out of sight, computer busy | 323 ms, 500 | 230 ms, 417 |
| Out of sight, computer calmer | 273 ms, 477 | 245 ms, 512 |
| On screen, computer busy | 493 ms, 548 | 429 ms, 450 |
| On screen, computer calmer | 446 ms, 478 | 428 ms, 449 |

A check takes 0.5 to 2 ms over the socket and 6 through the CLI in a headless browser with no profile.

Part of what the starts cost had been doing work. A read is held only for requests that have started, and the time the starts took let in the ones a page begins a moment after the click. In the app, with a request started a set time after the click, 8 reads each:

| After the click | Program starts | Socket, no pause | 20 ms pause | 50 ms pause |
| --- | --- | --- | --- | --- |
| 50 ms or less | 8 right | 8 | 8 | 8 |
| 75 ms | 8 | 1 | 8 | 8 |
| 100 ms | 7 | 0 | 0 | 8 |

So the pause went from 20 ms to 50, which gives back 30 ms of each click and loses no read the program starts caught.

What the agent reads came out the same both ways, in 116 timed clicks and in 35 calls that navigate, submit a form by button and by Enter, announce a message, open and answer a dialog, open, switch and close tabs, act in a selected frame, mute and fail. With the socket, a download saves its file, and a command after the daemon was killed starts another and goes on.
