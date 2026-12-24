# The chrome-devtools CLI

Performance traces, Lighthouse, heap snapshots. Not driving: for anything `studio-drive` covers, it is the same job through a daemon that goes stale, on a port it guesses wrong.

```bash
CDT=.agents/skills/studio-chrome-devtools/scripts/cdt

$CDT list_pages                                               # page ids
$CDT performance_start_trace 1 --reload true --autoStop true
$CDT --workspace documents --as mine take_heapsnapshot 1 /abs/path/app.heapsnapshot
```

Every tool that acts on a page takes its id from `list_pages` as the first argument; `evaluate_script` takes it as `--pageId`. Every tool category is on by default, memory and extensions included, so `start` needs no category flags.

`cdt` resolves this checkout's port through `studio-drive.mjs port` (with the same `--workspace`, `--clean-room`, `--scenario`, `--as` or `--port` placed before the tool name), starts the daemon against it when it is not already pointed there, and sets both quieting variables, so output is the answer rather than the answer plus an update nag. Reaching for `pnpm exec chrome-devtools` directly means picking the port and remembering the variables yourself, and 48160 is almost certainly someone else's window.

The CLI sees only the app's own page. A tab's web page is a `<webview>` guest, a CDP target of type `webview` that `list_pages` leaves out, so the CLI cannot profile it; reach it through `studio-drive` (`tab(name).page()`) instead.

A trace of a page load reloads the app and prints its insights:

```bash
$CDT performance_start_trace 1 --reload true --autoStop true
```

For an in-page interaction (opening a modal, switching tabs, rendering a task), record without a reload, act, then stop with a file: the raw trace is saved and a summary printed, though the CLI's insights are built around navigations and say little about an interaction.

```bash
$CDT performance_start_trace 1 --reload false --autoStop false
scripts/studio-drive run … -e '…'                              # the interaction
$CDT performance_stop_trace 1 --filePath /abs/path/trace.json.gz
```

To time an interaction inside one `studio-drive` run instead, drive CDP's `Tracing` domain directly (`Tracing.start`, do the thing, `Tracing.end`, collect `Tracing.dataCollected`). Either way, mark the interaction with `performance.mark` so the window is findable in the events afterward.

- `--browserUrl` belongs on `start`; later subcommands talk to the daemon.
- The daemon outlives invocations and keeps its old version after a package upgrade. `stop` then `start` to pick up a new one, or to clear a stale socket behind an `ENOENT`.
- `evaluate_script` takes a function string, arrow or `function () { ... }`, not a bare expression. (`scripts/studio-drive js` accepts either.)
- Input commands exist beyond the obvious ones: `press_key` takes combinations like `Control+Shift+R`, plus `type_text`, `handle_dialog`, `upload_file`, `screencast_start`. `studio-drive` covers the same ground without the daemon.
