# Measuring

The scripts named here are in `.agents/skills/studio-chrome-devtools/scripts/`. `scripts/studio-drive` is at the repo root.

## Measuring the renderer

Count before timing. This machine is usually busy, so a frame time from one run says little about the next, while a count of what happened does not move with load: how many commits, which components rendered and why, how many RPC messages and bytes each procedure sent. `perf-probe-page.js` records those from ahead of the renderer's first script, and two sequences install it and report per scenario:

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/perf-screens.mjs --allow-reload --workspace documents
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/perf-chat-turns.mjs --allow-reload --clean-room perf \
  --args '{"prompts":["Without using any tools, write 600 words on lighthouses."],"watch":["MessageScrollerItem"]}'
```

`perf-screens` covers boot, an idle window, a walk of the screens, and opening chats. `perf-chat-turns` streams turns into one new chat on Workers AI and reports each turn's `kbPerUpdate` and `fibersPerCommit` beside the session's size: a cost that grows with the session rather than with the update is the thing to look for. `watch` names components whose renders it explains (`prop:children`, `state`, `context-or-forced`), which is what tells a missing memo from a parent that rebuilds its children. Both need `--allow-reload`, since installing the probe reloads the window.

Long animation frames come back too, and those do depend on load: compare them only between runs taken side by side, ideally alternating, and say which machine they came from. The counts are the same in a dev run and a production build, so a dev run answers render and wire questions. Load time (parse, code cache, bundle size) needs a production build, made in a worktree of your own: a build replaces the `out/` that every dev instance of its checkout runs from.

`perf-tab-groups` builds a window of five groups and eighteen tabs (Files, a chat and its task, the browser and a page, the app's own screens, an empty group up front), then counts commits, fibers, the components behind them and RPC per procedure over an idle, every group switch and every tab switch, with median, low and high per kind. It opens screens by plain `goto`, which files each into the group up, so the window has one window tab as a person's does. `skip` leaves screens out for an A/B.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/perf-tab-groups.mjs --allow-reload --quiet --workspace documents
```

`hidden-tabs-quiet` checks that tabs behind the one up go quiet, since a tab stays mounted while another is up and whatever it polls keeps going unseen. It opens one tab per kind of screen in the group up (Files at a folder, with a file open, Recents and This Computer; the browser's start and a page; Apps and an app's page; the chat list, a chat and a task; Extensions, release notes, a new tab), puts a fresh new tab in front, and counts every RPC frame per procedure over an idle (`idleSeconds`, 30). A `requests` entry is a hidden screen polling or re-reading: it fails the run (`quiet: false`, exit 1), and `alsoInBaseline` marks one that also went out from the shell before those screens were opened. `inbound` lists live streams that pushed, which should be only for a real change (a hidden page's guest put to sleep pushes `browser.live.targets` once). Tabs restored by its reload pile up across runs in one instance, so boot again for a count of only its own.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/hidden-tabs-quiet.mjs --allow-reload --quiet --workspace documents
```

## Measuring the main thread

Typing and pasting wait on the main process's thread twice: once for the key to reach the page and once for the paste's clipboard read. So input lag is a main-thread question, and the renderer's own timestamps cannot see it (`KeyboardEvent.timeStamp` is when the renderer got the event). Boot with the main process's inspector open and sample it:

```bash
scripts/studio-drive boot --purpose "main stalls" --inspect 9339
node .agents/skills/studio-chrome-devtools/scripts/main-stalls.mjs --port 9339 --seconds 15
node .agents/skills/studio-chrome-devtools/scripts/main-stalls.mjs --port 9339 --seconds 15 --profile main.cpuprofile
```

It drives nothing, so it is safe while someone is at the machine. Read `stallsOver.60` first: a paste-based dictation tool that restores the clipboard after 60 ms loses text on any stall past about 40 ms. A quiet main thread has none over 30 ms. `--profile` writes a CPU profile of the same window for DevTools' Performance panel, which names what held the thread.

The agent runs on the workspace host process's thread, not main's. `boot --inspect-host <port>` opens that process's inspector (a development run only, through `INSTRUMENT_INSPECT_HOST`), which `main-stalls.mjs --port <port>` and DevTools read as they read main's. The host's heartbeat leaves it alone while its inspector is open, so a breakpoint does not get it killed as unresponsive.

A packaged build refuses `--inspect` (a fuse), and `NODE_OPTIONS=--cpu-prof` writes nothing. Profile its launch with Chromium's own tracing instead: `--trace-startup=devtools.timeline,v8,v8.execute,disabled-by-default-v8.cpu_profiler,toplevel --trace-startup-file=<file> --trace-startup-duration=10`, whose CPU samples cover main's JS too, named but without script URLs. The file is Perfetto protobuf unless `--trace-startup-format=json`; read it with `uv run --with perfetto python` and `TraceProcessor`.

To see what a held workspace does to the app, `scripts/host-hold-demo.mjs` boots a fixture, holds the thread the workspace runs on, its host's, for 12 s through `debug.host.hold` mid-turn, and prints how long main was frozen and stalled (`debug.mainStalls`, since launch), how long a call to main took to answer during the hold, and whether the turn finished: `node .agents/skills/studio-chrome-devtools/scripts/host-hold-demo.mjs [--seconds 12]`. `debug.host.crash` ends the host as a crash does.

To measure at a real workspace's scale, boot against a copy of it. `cp -cR` makes an instant copy-on-write clone of an Application Support `workspace` folder into a directory of your own, and `boot` hands its environment to the app, so `INSTRUMENT_TEST_COPY=<that directory> SKIP_ONBOARDING=true scripts/studio-drive boot …` opens the copy's `workspace/`. A copy has no provider credentials, so it measures the app, not a model turn.

## Measuring a launch

A launch change is timed against the build before it, never guessed from one run: `launch-ab.mjs` launches two production builds in turn (A B B A, repeated) against copies of one seeded fixture, off screen, each from the warm state its own earlier launches left, and reads every boot mark the main log writes (`(boot) <name> at <n>ms`, `electron-main/lib/boot-timing.ts`) plus the window's first contentful paint over CDP:

```bash
INSTRUMENT_PREVIEW_NAME=launchab pnpm --filter @instrument-org/studio build
node .agents/skills/studio-chrome-devtools/scripts/launch-ab.mjs snapshot before                     # keeps apps/studio/out by name
# ...make the change, build again the same way...
node .agents/skills/studio-chrome-devtools/scripts/launch-ab.mjs --a before --b . --runs 10          # a snapshot, an out folder or a built checkout
node .agents/skills/studio-chrome-devtools/scripts/launch-ab.mjs --a origin/main --b HEAD            # two revisions, each built once in a detached worktree
```

To time one build against itself with a Labs flag toggled, pass the build as both and the flag per side: `--a . --b . --a-feature <flag>=off --b-feature <flag>`. The flag is written once the warm-up launch has made the workspace's machine folder, so it needs `--warmup` of 1 or more. For a timing table on development instances (launch to chat list read, first part, stop to idle, quit to exit, main's and the host's memory), use `pnpm --filter @instrument-org/workspace same-behavior timings [--rounds 4]` at each commit.

Build in a worktree of your own, since a build replaces the `out/` every dev instance of its checkout runs from. A lone `out` folder runs with this checkout's Electron, `node_modules` and `resources`, so both builds must share a lockfile. A revision's worktree and the snapshots stay in the fixture cache (`launch-ab/`) for the next run; `git worktree remove` one when done. An unpackaged build counts as development to the app, which is what lets the script hold its windows off screen.

It prints, per mark, each build's median, quartiles and range in ms from spawning Electron, and the paired difference of launches taken side by side, with how many pairs B won. The marks: `main entry` (the main bundle starts), `app ready`, `bootstrapPrimaryInstance`, `restoreAppWindows`, a window's `on screen` (when it comes up, or would, since the launch holds it off screen), `ready-to-show` (its first layout), `first render` and `chat list read` from its page, and `first contentful paint`. A new `logBootMark` shows up on its own. The paired quartiles of an A/A run on a busy machine sit within about 20 ms, so a paired difference inside that is noise; `--json <file>` keeps every launch's readings. A build without a preview name would register the installed app's link scheme with the system, so the script refuses one. It measures timings only: counts are what a check can gate on, never these.

## Driving a production build

A time a person would feel (app-feel, tab-feel, browser-feel, a frame) is read on a production build: a dev run's renderer is unminified React with the dev server's modules, and a tab group switch has read about 1.6 times as slow as on the same build (85 vs 54 ms to its first visible change, p50). A count (commits, components, RPC) comes out the same in both, so a dev run answers those. `boot --built <out folder>` runs a build in place of the dev server, with everything else a boot does: the fixture, the stand-in model, off screen, `stop` and every other command.

```bash
INSTRUMENT_PREVIEW_NAME=feel pnpm --filter @instrument-org/studio build      # in a worktree of your own
cp -cR apps/studio/out .tmp/release-out                                      # a dev boot writes over out/main and out/preload
scripts/studio-drive boot --purpose "feel release" --workspace documents --as release --built .tmp/release-out
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/app-feel.mjs --allow-reload --quiet --workspace documents --as release --args '{"out":"<folder>"}'
```

Build in a worktree of your own, since a build replaces the `out/` every dev instance of the checkout runs from, and with a preview name, which keeps `window.__studioDrive` in the build and a scheme of its own (boot refuses a build without one). Electron runs the folder unpackaged, with this checkout's dependencies and resources beside it, so the app counts it as development and keeps it off screen; never launch a packaged `.app` for this, which asks for the keychain on the person's screen. Main and the renderer are the build's bytes, and nothing restarts it when the app asks to (a workspace switch). Boot it beside a dev instance (`--as`) and alternate the runs (A B B A), so load on the machine falls on both; app-feel's `rows.jsonl` keeps each rep's times for pooling the runs.

## Measuring a web page against Chrome

How a page feels in the in-app browser is timed from what a person does in it, and against Chrome on the same computer: `browser-feel.mjs` drives one tab of either over its debugging port, on test pages it serves itself and three sites.

```bash
node .agents/skills/studio-chrome-devtools/scripts/browser-feel.mjs run --cdp $(scripts/studio-drive port $F) --label instrument --out instrument.json &   # waits for the tab
scripts/studio-drive run $F -e 'await omnibar.go("http://127.0.0.1:48911/start")'
node .agents/skills/studio-chrome-devtools/scripts/browser-feel.mjs run --cdp <chrome's port> --label chrome --open --out chrome.json
node .agents/skills/studio-chrome-devtools/scripts/browser-feel.mjs report chrome.json instrument.json
```

Start Chrome with `--remote-debugging-port`, a `--user-data-dir` of its own and a `--window-size` whose page matches the app's (the report's first lines give each page's size), and run the two one after the other with the other one quit. It reports medians over its rounds: first paint and load for a local page of 300 uncached files and for each site, frames drawn late during a wheel scroll, the wait from a key to the frame that shows it, and Back with whether the browser kept the page. The main log's `Main thread delay` line for the same minutes says how late the main thread ran. A development build's numbers are the browser's; its window's own are slower than a packaged build's.

## Measuring tabs with pages

What a person feels moving between many tabs that show web pages is timed from their input to the frame that shows the result: `tab-feel.mjs` opens 5, then 20, then 50 local page tabs across tab groups in a running instance and times a switch to a page tab and to a tab group whose page is awake (parked under 5 s), asleep or discarded, and a new page tab opened at an address, then drags the sidebar's edge and resizes the window with a page up.

```bash
scripts/studio-drive boot --purpose "tab feel" --clean-room tab-feel
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/tab-feel.mjs --allow-reload --quiet --clean-room tab-feel --args '{"out":"normal.json"}'
scripts/studio-drive stop --clean-room tab-feel
taskpolicy -c background scripts/studio-drive boot --purpose "tab feel" --clean-room tab-feel   # a slower computer's stand-in
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/tab-feel.mjs --quiet --clean-room tab-feel --args '{"label":"background","counts":false,"out":"background.json"}'
node .agents/skills/studio-chrome-devtools/scripts/tab-feel.mjs report normal.json background.json
```

Every time is in ms from the input event's own timestamp, as median (worst): `handler` (the window's main thread taking the input), `parked` (the pool taking the page left off its slot), `placed` (the pool putting the guest over its slot, which is all the app's own work), `mount` (a new guest's element), `request` (the page's request reaching the local server, so the app's setup shows apart from the network), `navigate`, `paint` (the page's own first contentful paint) and `shown`. `shown` is the one a person sees: each test page is one flat color, and it is the first screencast picture of the window whose pane has the page's color, so it holds whether the guest was parked, asleep or gone, to one frame. `blank` is how long before it the pane showed neither the page left nor the page asked for. A parked guest is painted while hidden, so nothing in the page can say when it came into sight; that is why `shown` is read from the window's pictures.

A page is discarded by ending its guest (`workspace.browser.close`), which leaves the tab to load its address again when shown, without the history a real discard keeps. `memoryLevelFile` takes the app's own path: boot with `INSTRUMENT_MEMORY_LEVEL_FILE=<file>`, pass the same file, and the run waits the 10 minutes a page is protected for before a critical level may close it.

The resize rows count, over every frame, how often the guest's box was not its slot's box and by how many px, and how often the page up and the parked pages were resized. A second pass under the perf probe (`counts`, which needs `--allow-reload`) gives commits, fibers, RPC messages and guest restyles per action, the numbers to compare across computers. Timings on a fast Mac understate a laptop: the `taskpolicy -c background` boot keeps the app's every process on the efficiency cores, which is the pair to read them against. `tabs`, `rounds` and `slowRounds` shorten a run, and `pictures: false` turns the screencast off to see what it costs.

To find where an action's time goes, pass `only` (the actions to run, by their names in the table) and `trace` (a folder): each action then runs under the CPU profiler and the folder gets `readings-<tabs>.json`, every reading with a timeline of its inputs, each guest's restyles and each picture of the pane in ms from the input, beside its `.cpuprofile`. A page `parked` before the next is `placed` is a bare pane for the time between. In the profile, `sendSync` is the window waiting on the main process, which a `<webview>`'s `getURL`, `getTitle`, `canGoBack` and `getZoomFactor` each do.

## Measuring how the window answers input

`app-feel.mjs` times one interaction at a time against the budgets in `app-feel-budgets.json` (a key in a text field ≤ 33 ms to the frame showing it, any press ≤ 50 ms, a tab, tab group or new tab's first visible change ≤ 100 ms and last ≤ 200 ms at p95, ≤ 2% frames dropped in motion and never two in a row, a drag's pointer move ≤ 35 ms p50 and ≤ 65 ms p95 to the frame showing it): a composer keystroke, ⌘T, ⌘W, ⌘1 and ⌘2, a tab switch, a group switch to a chat, to a task with its chat in a second tab and to a page hidden over 5 s, the side panel, ⌘K opened and typed into, a stand-in reply streaming with keys typed into it, a send timed from Return to the stand-in's request and the reply's first word (with the chat alone and with an article up beside it, and the RPC requests on the way, which is where reading the page shows), and dragging a tab, the split's divider and the sidebar's edge. Each runs `reps` times (10, or `APP_FEEL_REPS`) at full speed and with the window's renderers and helpers on the efficiency cores (`taskpolicy -b` by the PIDs under the instance's browser process, put back after), then under the perf probe for components rendered. `-b` is Darwin's background band, which throttles as well as moving to the efficiency cores, and it takes the GPU process too, so that pass is a heavily loaded laptop's worst case, with most frames dropped: compare its rows with each other and across changes, not against the full-speed budgets.

```bash
scripts/studio-drive boot --purpose "app feel" --workspace documents
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/app-feel.mjs --allow-reload --quiet --workspace documents --args '{"out":"<folder>"}'
```

It writes `rows.jsonl` (one row per step and cores, p50/p95/max) and `table.md` to `out`. Latency is Chromium's `EventLatency` from a trace, input to presentation; first and settled change come from a CDP screencast diffed frame to frame, with `settledBoxes` saying where on screen each rep's last change was; dropped frames are the app renderer's `PipelineReporter` states. A chord the window takes in main (⌘T, ⌘W, ⌘1, the side panel) never reaches the page, so those rows time from a mark the page puts down in the same evaluation that asks main to press it through its `before-input-event` chords, and have no latency. `keepPictures` writes a step's first rep's frames to `out`, for what the window showed on the way. Input goes over CDP and `sendInputEvent`, past the system's event queue. Its header has the args (`only`, `cores`, `keepTraces` for the raw traces). The window's own field log of slow interactions is the same measure in real use (`docs/follow-ups/slow-frames.md`).

## More measuring scripts

Each one's header has its arguments: `perf-new-tab.mjs` (what one ⌘T costs in a window of many tab groups), `perf-long-transcript.mjs` (a long chat read back, and what moves in it that the reader did not move), `many-tabs.mjs` (opens dozens of tabs, to time the others in).
