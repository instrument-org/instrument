# Do a browser command's side checks without starting the CLI

Status: open. Not started. It waits for the workspace to run in its host process ([workspace-in-its-host-process.md](workspace-in-its-host-process.md)), which moves the files it changes.

## Why

A `click` or `press` that is its own bash call starts eight `agent-browser` processes. Two do work only agent-browser can: the action, and the snapshot `Page after` ends the call with. The other six are checks the wrapper adds, in [`agent-browser.ts`](../../packages/workspace/src/lib/shell-commands/agent-browser.ts):

| When | Process | What it is for |
| --- | --- | --- |
| Before the action | `wait --load domcontentloaded` | The page has a document to act on |
| Before the action | `eval` of the live regions | What the page's messages said, to tell what the action changed |
| After the action | `wait 20` | A form's submit has started its navigation |
| Before the snapshot | `wait --load domcontentloaded` | A page the action opened has a document |
| With the snapshot | `tab list --json` | Names the page the snapshot is of |
| With the snapshot | `eval` of the live regions | What the page announced |

An `open` starts five: itself, a load wait, the snapshot and two tab lists, one of them to say where its tab stands. Any other command that reads or acts on the page starts two, itself and a load wait.

A process costs about 13 ms on a fast Mac and about twice that on an older Intel laptop; Windows is not measured. That is about 1% of the time in the turns looked at, so this is worth doing for a shorter click and for depending on agent-browser less, and not worth risking a wrong read for.

## What to do

Do the six in the workspace, through `BrowserConfig` (`sendCommand`, and what the app already knows about its tabs), as the hold for a page's requests does ([`page-requests.ts`](../../packages/workspace/src/lib/page-requests.ts)). The action and the snapshot stay with the CLI, which owns the refs and the delta.

Take them one at a time, each its own commit, starting with the ones that run nothing in the page: the 20 ms pause, then the tab list, then the two load waits, then the two live region reads.

## What has to stay true

- **The same tab.** A check looks at the tab the CLI's own commands go to, which can change during a bash call (`tab`, `click --new-tab`, a tab that closed).
- **The load wait still orders things.** A command sent during a navigation is held by the browser until the new document commits. The hold for a page's requests also relies on the wait's round trip to have brought in the requests the page started.
- **An open dialog blocks nothing.** The pause runs nothing in the page because a script there would wait behind a dialog the action opened.
- **Every check stays bounded and optional.** One that fails or runs out of time never fails the agent's command.
- **Cancelling the bash call cancels them.**
- **Without the app's window the CLI still does them.** An eval with no window (`hasNoWindow`) drives a browser agent-browser starts for itself, which `BrowserConfig` cannot reach.
- **What the agent reads does not change.**

## Checking it

- Count the processes a `click`, an `open` and a `snapshot` start, before and after: a click goes from eight to two.
- Time a click on a visible page and on one out of sight, on a Mac and on Windows.
- In the running app: a click that navigates, a form that submits, a save that announces a message, an action that opens a dialog, and a link that opens a tab. Each gives the agent the same text as before.
