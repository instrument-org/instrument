---
name: studio-chrome-devtools
description: Use when working with Chrome DevTools against the Studio Electron app in this repo. Load this for Studio-specific connection details and page selection. Especially relevant when the user mentions Electron, `chrome-devtools`, `chrome-devtools-cli`, browser views, smoke tests, or debug routes, and when asked to boot, open, run or try a branch or commit on another Mac ("boot it on my laptop").
---

# Studio Chrome DevTools

How to drive and inspect the Studio Electron app.

`studio-drive.mjs` is the way in, and a script in the product's words is the way to use it: tabs, groups, sides, the composer, the omnibar, menus by item name, dialogs. Every word finds its target by role and accessible name, acts with real input, and returns once the app has settled, so a script never sleeps; a miss fails with what is on screen, the nearest names and a picture.

```bash
F="--workspace documents --as mine"

scripts/studio-drive boot --purpose "split" $F                 # once; off screen
scripts/studio-drive run $F -e 'await menu("New Tab in Split"); await composer.type("hi"); return state()'
scripts/studio-drive run $F sequence.js --args '{"chat":"red-and-blue-squares"}'
scripts/studio-drive run $F split                              # a scene: scripts/drive/scenes/split.js
scripts/studio-drive stop $F                                   # once
```

`run --purpose <p>` boots first when nothing is up. One `run` is one held connection, so twelve steps take about a second where twelve commands take minutes: write the sequence, and reach for a single command only for one question. The generic `chrome-devtools` skills know nothing of Studio (the port, a restart from a crash); read them only for the profiler ([The CLI](#the-cli-for-what-it-alone-can-do)).

## Words

A script is statements with every word in scope, `args` for `--args`, and a `return` for what to print; each step prints one line with its time. The same body runs from `-e`, a file, stdin (`run -`) or a scene name, so an inline script that earned its keep becomes a scene by saving it to `scripts/drive/scenes/<name>.js`. A file that default-exports `(app, args)` gets the lower-level `app` ([A module](#a-module-run-with-app)) with the words at `app.words`. `scripts/studio-drive words` prints this list from the code:

<!-- words:start -->
- `thing.nth(i)`: the i-th of several things with one name (0 first, -1 last)
- `thing.button(name) / .field / .toggle / .tab / .row / .item / .link / .find(role, name)`: one inside this one
- `thing.text()`: the words it shows; thing.see(text) waits for text inside it
- `thing.click({ button, count, modifiers, at })`: a real click at its middle (or at [fx, fy] of its box)
- `thing.dblclick() / thing.rightClick()`
- `thing.menu(...items)`: right-clicks it and picks the item (a path for a submenu); with no items, returns what the menu offers
- `thing.hover()`: the pointer rests on it until the app settles
- `thing.focus()`: puts the keyboard on it
- `thing.type(text)`: clicks into it and types, as keys would
- `thing.fill(text)`: replaces what it has with text
- `thing.value()`: what a field holds; thing.isOn(): a toggle's state
- `thing.exists()`: whether it is on screen now, without waiting
- `thing.wait({ timeout }) / thing.gone({ timeout })`: until it shows, or until it is no longer on screen
- `thing.box()`: its place and size in the window, in CSS px
- `thing.shot(file?)`: a picture of just it
- `thing.measure(...properties)`: its box and computed styles
- `thing.outline()`: the tree under it, as state() shows the screen
- `thing.drag()`: the start of a drag from it; see drag()
- `tab(name).close()`: its close button, shown on hover; tab().close() is File › Close Tab when the side has no strip
- `tab(name).page()`: the web page it shows
- `find(role, name)`: anything by its role and accessible name
- `button(name), link(name), field(name), toggle(name), row(name), item(name), heading(name), control(name)`
- `click(name)`: clicks whatever control has that name
- `see(text, { timeout })`: waits until the text shows, and fails with the screen when it does not
- `tab(name)`: a tab in the group up, by its title; tab() is the one up; tabs() lists every tab of the window's groups
- `group(name)`: a tab group's row in the sidebar; .open(), .close(), .menu(...)
- `side("left" | "right")`: one side of a split group, to look inside: side("right").button("Send")
- `groups()`: the window's groups, each with its sides and tabs
- `press(chord)`: a key or chord as a person presses it: "Escape", "Meta+t", "Shift+Meta+]". The window's own shortcuts hear it, then the page, then the menu bar's
- `type(text)`: types into what has the keyboard; fails when nothing has it
- `paste(text)`: pastes text into what has the keyboard, leaving the clipboard alone
- `menu(...items)`: picks an item in the menu that is open (the app's or a system one held for the run); with none open, in the menu bar: menu("File", "Print…") or menu("Print…")
- `menu.items()`: what the open menu offers, as lines
- `menu.close()`: closes the open menu
- `menu.bar()`: the menu bar's menus and items, as lines
- `dialog`: the dialog in front, the app's or a system one held for the run. dialog.text(), dialog.button(name).click(), dialog.answer(button), dialog.cancel(), dialog.choose(paths) for a file picker
- `composer`: the reply box of the side with the keyboard. composer.type(text), composer.send(text), composer.text(), composer.clear(), composer.button(name)
- `omnibar`: the address field of the page up. omnibar.go(address) opens it (in a new tab's box when no page is up), omnibar.type(text), omnibar.rows(), omnibar.pick(row), omnibar.text()
- `commandMenu`: ⌘K. commandMenu.open(), commandMenu.search(text), commandMenu.rows(), commandMenu.pick(name), commandMenu.close()
- `sidebar`: sidebar.toggle(), sidebar.isOpen(), sidebar.width(px) drags its edge, sidebar.button(name), sidebar.new() makes a group
- `settings`: settings.open(section?) opens Settings at a section, settings.toggle(name) a switch on it
- `toast()`: the toasts showing, as text; toast.button(name) inside the front one ("Undo")
- `chat(name?)`: a chat, opened from the command menu by name; chat() is the one up. .open(), .state() (title, working, model), .idle() waits for its agent to stop
- `files`: the Files screen. files.open(folder?) opens it, files.item(name) a file or folder in it (.click(), .dblclick(), .menu(...))
- `page()`: the web page up in the side with the keyboard, or the HTML file a file tab draws (tab(name).page() for another). page.url(), .title(), .text(), .eval(js), .see(text), .click(name?, { button, modifiers }), .menu(name?, ...items), .type(text), .shot(file)
- `drag(thing)`: drags it with the mouse. drag(tab("A")).to(target) drops it where it lands on arrival (between rows, beside a tab); .into(group("B")) rests on it until it goes in; .over(target) holds it there and returns the app's drag; .drop() / .cancel() end it. Refuses a file, link or anything else the system drags (see Traps) unless given { systemDrag: true }
- `dropFiles(paths).on(thing)`: drops files from the Finder onto it; .over(thing) holds them there
- `shot(file?)`: a picture of the window; returns its path
- `burst(action, { every, max, dir })`: pictures of the window every `every` ms (50) while action runs; returns their paths
- `keyboard()`: what has the keyboard, as `role "name": "value"`, or null
- `state()`: what is on screen, as text: groups, tabs, the dialog or menu in front, toasts, what the app opened outside itself since the last state(), and the screen's outline
- `opened()`: what the app opened outside itself this run (a link in the system browser, a file in its app, a folder in Finder), each { kind: "external" | "path" | "reveal", target }; a run held off screen keeps them rather than opening them
- `theme("dark" | "light" | "system")`
- `size(width, height)`: sizes the window's content, which keeps its place off screen
- `goto(address, { newTab })`: opens an app address (/chats, instrument://settings) in the tab up
- `errors()`: console errors and uncaught exceptions since the run began
- `until(check, { timeout, every })`: waits until a function (or page expression) returns something truthy, and returns it
- `expect(value, message)`: fails the run with the screen when value is falsy
- `windows()`: the app's windows, newest first; window(n) is the n-th's own words
- `seed.file(relativePath, content)`: writes a file into the workspace folder; seed.chat(prompt) makes a chat with model.replies' next answer
- `model.replies([...], { paceMs })`: a stand-in model for the run that answers each agent turn with the next reply (text, or { tool, input }), the default model until the run ends; returns what it was asked. With paceMs a reply streams a piece at a time, that far apart
- `js(expression)`: evaluates in the app window's page and returns its JSON value
<!-- words:end -->

## Single commands and booting

`goto`, `state`, `snapshot`, `click`, `press`, `type`, `wait`, `modal`, `eval` (also `js`), `shot`, `rpc`, `bash`, `port` and `status` each run one thing over a connection of their own; `help` lists them with their flags. `snapshot` prints the accessibility tree as `role "name"` lines, the names the words match on. A control that shows as a bare `button` with no name is a labeling bug a screen reader meets too: give it an `aria-label` in the app rather than marking it from a script.

`boot --purpose <one or two words>` (24 characters at most) labels the instance for its life: on macOS the app is `Instrument <purpose>` in Cmd-Tab, the Dock and the menu bar, with a `color` (in boot's output) as a dot on its Dock icon, kept across boots unless another live instance wears it; tell the person which color to look for. Reusing an instance with a different purpose is refused until it is stopped.

A booted instance never comes on screen, since a window put up can land on another Space and take the person's focus. It renders, takes input and answers pictures off screen, in-app browser pages included, so never raise it (`osascript … frontmost`); the person takes one over from its Dock icon. `--visible` puts it up without focus, for a run that needs real pixels (`screencapture -l`), and marks it as a person's: Checkout and the billing portal open in the system browser and replies post notifications, both held back off screen. Off screen, the menu bar icon stays out of the person's menu bar unless boot runs with `STUDIO_DRIVE_TRAY=1`, and its menu, opened from the icon, is held for the run; the first-close notification is only logged (scope `tray`).

Every command after `boot` takes the same `--workspace`, `--clean-room`, `--scenario` or `--as`, which pick the port and the instance record; a flag it does not know is refused. When another session in the checkout already runs the instance you want, boot your own with `--as <name>` (the refusal names one). The port comes from the checkout, never 48160, which is almost always a person's window; `--port` targets one on purpose. `stop` returns once the port is free; on Windows it quits the app with a plain `taskkill` on its main process, the one listening on the port, and ends the instance's processes outright (`taskkill /T /F`) when they are still up 10 s later. `status` lists the checkout's instances.

Several checkouts can run Studio at once: dev skips the single-instance lock, and the servers an instance binds fall back past the ports another one holds. Boot through `studio-drive.mjs` rather than `pnpm dev`, so a checkout that already has an instance reuses it and the CDP port comes from the checkout path instead of a guess. Plain boots all share one dev userData dir, so two of them are two writers of one set of preferences and one workspace; `--workspace <fixture>` (below) gets a disposable one.

`boot` returns once `window.__studioDrive` (`client/lib/studio-drive.ts`, in a development run and a preview build) is up and the restored window has settled. It holds main and preload at the bytes it started with, so another agent's edit under `electron-main/` or `packages/` does not relaunch it, and neither does yours: stop and boot again, or boot with `--hot`. Renderer HMR stays on, and a write HMR cannot apply reloads the page and takes the run's state with it; the next command says so on stderr (`the app reloaded since the last command`). Believe it, and take the reading again. `--frozen` turns the renderer's HMR and file watching off too, for a run whose page has to hold still for minutes (the wireframe kit's snapshot capture); the app then shows only what it booted with. A command that arrives mid-restart waits for the app; "Nothing is running for this checkout" means the instance is gone. `boot` clears `ELECTRON_RUN_AS_NODE`, which some editors set and which makes Electron exit as plain Node, and `modal` with no name lists the openers the running app has.

A plain `boot` uses the shared dev application-data directory, so what a run can reach depends on what that machine did last. `--workspace <fixture>` boots against a disposable one built from a committed description:

```bash
scripts/studio-drive boot --purpose "document viewer" --workspace documents
scripts/studio-drive goto /chats/red-and-blue-squares --workspace documents
```

It seeds when the fixture or the seeder is absent or has changed (`--fresh` forces a rebuild), and a boot that would reuse a running instance refuses when its seed is out of date, or when what answers on its port is not this checkout's app. It starts each boot with no tabs or tab groups restored from earlier runs (`--keep-tabs` keeps them), boots it as a test copy (`INSTRUMENT_TEST_COPY`), whose finished work, chats' work folders and granted folders go in `<fixture>-home` beside it, so its agents never write into the developer's real `~/Instrument Dev` or `~/.instrument-dev/work`, and reports what it seeded: each chat by its id, which is its fixture key, and each task by its session in its chat's store (a task's page is `/tasks/<session>?chat=<chat-id>`), so a script addresses a chat by name instead of grepping for one. `--workspace` belongs on every command of the run: it picks the port and the instance record, so a fixture run and a plain dev run can both be up. `pnpm workspace:seed --list` shows what exists; `fixtures/workspaces/README.md` covers adding one.

A fixture or clean room booted without `--with-sign-ins` or `--account` comes up with a stand-in model, "Studio drive stand-in", as its provider and default model, so the new tab and a chat look as they do to a person who has a provider, and a send gets an answer ("Done.") rather than a no-provider notice. It is a process of its own that lasts as long as the instance. `model.replies` scripts what a run's turns get. `--no-model` boots without it, for checking the empty state; the scenarios and the debug Notices page cover the other model states.

`--clean-room <name>` is the other kind of isolation: a blank workspace with no chats, opened by a second process on the developer's own application data and pinned to it with `INSTRUMENT_WORKSPACE`, so the developer's instance keeps its own workspace. It shares the machine's toolchain and caches, so it boots as fast as a plain run, and `--with-sign-ins` copies the developer's Instrument account and API keys into it (not a ChatGPT account, whose rotating refresh token would sign the developer's own instance out), so it can run a real agent turn, which a fixture cannot. `--with-sign-ins` works on a fixture too (`--workspace documents --with-sign-ins`), for seeded chats and a real turn in one instance, and it copies the sign-ins again on every boot. Either way the launch chooses a model the way signing in does, and since the session is the developer's own, Sign out there forgets the copy without ending it. A fixture or scenario talks to the API server the developer's own instance is set to (Settings › Developer), unless `--account` names one. An instance on the developer's application data (a clean room, or a plain boot) keeps its crash and hang diagnostics in a folder of its own, so the bell shows only its own crashes. Like `--workspace`, it goes on every command and starts each boot with no tabs or tab groups from earlier runs (`--keep-tabs` keeps them), and its chats' work folders go in `<name>-home` beside it (`INSTRUMENT_DATA_HOME`). Clean rooms live beside the fixture caches, are reaped after a day unbooted (never while their instance runs), and `--fresh` empties one first. A checkout's caches go with it: the next boot from any checkout drops those of a checkout that no longer exists.

```bash
scripts/studio-drive boot --purpose "first chat" --clean-room first-chat --with-sign-ins
scripts/studio-drive rpc workspaces.current '{}' --clean-room first-chat
```

To show a real chat in a clean room, copy its records into the clean room's `.instrument/chats/<chat id>/` before booting: an eval run's `record/` folder from `eval-results.local`, or the `chat/` folder `reports files <id>` downloads. The id is the `chat` field on the session log's first line. A report's records show redacted inputs as `<N chars>`.

`--account <file>` on `boot` signs a fixture, a clean room or a scenario in as a given Instrument account and points that instance at the account's API, so a run can start as an account in a particular state instead of signing in and working up to it. The file is JSON with the API's address (`api`) and a session token on it (`token`); the platform's own tooling writes them, and how is documented there. It replaces whatever session the workspace held, and an instance already running signed in as someone else is refused rather than reused, since the API it talks to is fixed when it boots.

```bash
scripts/studio-drive boot --purpose "near limit" --workspace documents --account ~/.instrument/accounts/scenario-near-limit-4fa6.json
```

Fixtures and clean rooms set `SKIP_ONBOARDING`, so they open on the app window whatever setup would say, and pin their workspace with `INSTRUMENT_WORKSPACE`, which a run that skips setup has to name. `--scenario <name>` is for the states setup reads: it builds application data of its own from `fixtures/scenarios/<name>.yaml` (a workspace, where the folder is, sentinel sign-ins, setup's record, and the notification and network status a development build takes from the environment), rebuilds it on every boot, and leaves setup to decide. Like `--workspace`, it goes on every command. Read where setup landed from its state rather than the screen: `setup.live.state` is a live route, so take its first value in an `eval`, as below. `setup.answer`, `setup.finish` and `setup.dev.reset` go through `rpc`. `fixtures/scenarios/README.md` lists the scenarios and the file's keys; the App states debug page's "Run setup again" forgets the record in any instance. `--skip-ai-setup` passes over setup's AI provider step (`SKIP_AI_SETUP=true`, read by development builds only), so `--scenario new --skip-ai-setup` walks a first launch's welcome, folder, model, apps and the rest without connecting an AI.

```bash
scripts/studio-drive boot --purpose "setup" --scenario beta-tester
scripts/studio-drive js '(async () => { const it = await window.__studioDebug.rpc("setup.live.state"); const { value } = await it.next(); await it.return?.(); return value; })()' --scenario beta-tester
```

An instance started from a terminal answers to the terminal's macOS privacy grants, so it usually has Full Disk Access and never sees a protected folder refuse it or ask. `boot --own-privacy` (macOS) starts Electron through a launcher that makes it responsible for its own grants, so Documents asks on first read and a Full Disk Access folder (`~/Library/Mail`) comes back refused, the way an installed app's would. Electron stays in the instance's process group, so `stop` ends it like any other. The grants belong to the instance's dev Electron clone, not a signed build: each clone has its own bundle identifier, `com.github.Electron.<checkout folder>.<instance name>` (`devBundleId` in `apps/studio/scripts/dev-supervisor.ts`), and they outlive the instance: an answer given to a prompt holds for every later `--own-privacy` run of that checkout and purpose until `tccutil reset All <that identifier>` clears it. Reading a protected folder from one opens a system prompt on the developer's screen, so say so before a run that will.

Launching an installed or locally packaged build's window from a shell asks for the login keychain password for the installed app's `Instrument Safe Storage` item, on the person's screen, and its CDP port accepts connections but never answers until someone does. Say so before such a launch. `ELECTRON_RUN_AS_NODE=1` runs do not touch the keychain, and `gh workflow run smoke-test.yml --ref <branch>` checks a packaged launch on all three systems.

Reach for a fixture when the run needs known content, a clean room when it needs an empty workspace that can talk to a model, and `INSTRUMENT_TEST_COPY=<empty dir>` when it needs a first launch on a fresh machine. Never switch the developer's instance (`workspaces.switch`) to get isolation: that restarts the window they are using.

## On another Mac

For a person to try a branch or commit on another Mac of theirs ("boot it on my laptop"), over SSH:

```bash
scripts/studio-remote start [<ref>] --host <ssh-host>   # HEAD by default; the same command again updates and reboots it
scripts/studio-remote status --host <ssh-host>          # also stop, and remove, which deletes the copy
```

`$STUDIO_REMOTE_HOST` stands in for `--host`. Commits need no push; uncommitted changes stay behind. It keeps one copy per Mac, `~/.studio-remote/checkout`, so a start replaces whatever was being tried there. Studio opens on the `documents` fixture (`--workspace <fixture>` for another) with the stand-in model; `--with-sign-ins` copies that Mac's development sign-ins in for real turns. It returns once the window is on screen, and the instance has studio-drive's three-hour idle limit. For a check nobody will look at, pass `--hidden`. A permission or installed-build check belongs on a test machine: `test-studio-on-mac`.

## A module: `run` with `app`

A file that default-exports `async (app, args) => …` gets `scripts/studio-app.mjs`'s app over the same held connection: `rpc`, `eval`, `waitFor`, `waitForIdle`, `snapshot`, `shot`, `cdp` (anything CDP can do, with `cdp.on` for events) and the words at `app.words`. The helper scripts below are written that way. The result carries every step's trace, and a failure keeps the steps before it. A write under `src/client` that HMR cannot apply reloads the window, which stops the run at that step; `--allow-reload` lets a run that expects one carry on.

## Asking the app instead of reading the page

`rpc` calls any oRPC route on the renderer's real client, through `window.__studioDebug` (`client/lib/debug-rpc-bridge.ts`):

```bash
scripts/studio-drive rpc workspace.chats.tasks '{"id":"<chat-id>"}'
scripts/studio-drive rpc workspace.chats.byId '{"id":"red-and-blue-squares"}'
scripts/studio-drive rpc gateway.models.list
```

The input is one JSON argument, and the routes are the ones in `packages/workspace/src/rpc/routes/` under `workspace.`, plus Studio's own (`apps/studio/src/electron-main/rpc/routes/`) at the top level.

A chat is the only record: `<chat-id>` is its folder name under the workspace's `.instrument/chats/` (the id in a `/chats/<id>` address), and its per-chat reads (`info`, `state`, `files`, `backgroundProcesses`) are under `workspace.chats.*`. A task is a session in its chat's store, so tasks are listed one chat at a time (`chats.tasks`, each row with its `standing` and whether it is `stoppable`), and no route lists every chat's tasks. `workspace.chats.session '{"id":"<chat-id>"}'` gives a chat's session, for the routes that read its transcript; `workspace.chats.ofSession '{"sessionId":"ses_..."}'` turns a session back into its chat.

Reach for this before the DOM whenever the question is about state rather than about pixels. Scraping `document.body.innerText` for a status answers what the UI painted; the route answers what the UI painted _from_, which is the thing under test, and it does not move when a component does.

## Running a command in the app's own sandbox

`bash` runs one command in a chat's real sandbox and returns `stdout`, `stderr`, `exitCode`, and `durationMs`, through `workspace.debug.runBash`:

```bash
scripts/studio-drive bash 'curl -sS -o /dev/null -w "%{http_code}" https://example.com' --chat <chat-id>
scripts/studio-drive bash 'ffprobe /nope.mp4 2>/dev/null; echo exit=$?' --chat <chat-id> --task <session-id>
```

It runs as the chat's own session unless `--task` names one of its tasks by session. Without `--chat` it takes the chat or task the active tab is showing, which a packaged build cannot read, so there it needs an explicit `--chat`.

This is not `run-bash`, and the difference decides which one answers a question. `run-bash` builds its own sandbox from a checkout's dependencies, with no task and no app, which makes it fast and makes it blind to anything about a package: a command missing from a bundle resolves fine from `node_modules` and reports success. `bash` runs the mounts, shims, network policy, and bundled binaries of the build that is actually running. Verifying a shipped release wants this one; iterating on a shell fix wants the other.

- It is gated on the **Developer Mode** preference, checked per call. Fixture workspaces pin it on, and every boot writes it back, so a run that turned it off gets it again by booting; the shared dev workspace depends on what was last set in Settings > General, and the bridge cannot turn it on for you. Turning it off from a run shuts the bridge for the rest of that run: typing `!dev` in the command menu turns it back on.
- `live.*` routes are event iterators and cannot come back through a single evaluation. Call the plain sibling in a loop instead (`chats.tasks`, not `chats.live.tasks`).
- Errors come back as data, so a Zod failure prints its issues rather than a stack.

## Running a chat without touching the UI

Two routes start a chat and send its first prompt, the way the window's composer does, and no part of this has to go through the composer (whose ProseMirror editor is its own trap, see [references/repro-recipes.md](references/repro-recipes.md)). The chat's session id is the caller's to choose: `ses_` and a ULID.

```bash
scripts/studio-drive rpc gateway.models.list                  # pick one; build <author>/<canonicalId>?provider=…&providerConfigId=…
SES="ses_0$(LC_ALL=C tr -dc '0-9A-HJKMNP-TV-Z' </dev/urandom | head -c 25)"
scripts/studio-drive rpc workspace.chats.ensure "{\"sessionId\":\"$SES\",\"firstWords\":\"smoke\"}"   # -> {id}
scripts/studio-drive rpc workspace.message.create "{\"id\":\"<chat-id>\",\"newSessionId\":\"$SES\",\"modelURI\":\"<uri>\",\"prompt\":\"…\"}"
scripts/studio-drive wait --idle --chat <chat-id>
scripts/studio-drive rpc workspace.message.list "{\"id\":\"<chat-id>\",\"sessionId\":\"$SES\"}"
```

`scripts/chat-turn.mjs` does all of that in one `run`, and returns the turn as one short line per step (text, tool call, refusal) rather than the full `message.list`, stopping early when one of the chat's own cards is waiting (`waitingOn` lists them): `scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/chat-turn.mjs --quiet --args '{"prompt":"…"}'`, then `{"chat":"<id>","prompt":"…"}` to follow up, `{"chat":"<id>","answer":"allowed"}` (or `always`, `declined`) to answer its cards and read on, or just `{"chat":"<id>"}` to read the latest turn. `"wait": false` returns once the prompt is sent, for a turn that starts a long task. Cards and turns are read per chat over RPC, so several chats can be driven at once.

`message.create` with `sessionId` instead of `newSessionId` sends a follow-up into the same session. Tasks the chat starts show up in `chats.tasks`; read one's transcript with `message.list` and its session. A seeded fixture workspace holds no credentials unless booted with `--with-sign-ins`: a turn there runs on the stand-in model.

### Waiting for a turn

`wait --idle` polls the chat's routes until nothing in it is at work, which is the signal the app itself uses. Without `--chat` it takes the chat or task the active tab is showing.

```bash
scripts/studio-drive wait --idle --chat <chat-id>                       # blocks for the turn, default timeout 10m
scripts/studio-drive wait --idle --chat <chat-id> --task <session-id>   # one task in it
```

Two things about that status are worth knowing before trusting a wait built on it by hand:

- A chat is busy while `chats.byId` reports `working: true`: its own turn is under way, a task it started is moving, or a wake is on its way to start a turn. Read `working`, not `status`, which says `waiting` over work while a card waits on the person. A task is busy while its `chats.tasks` row is `stoppable`, meaning its session carries the `agent.alive` tag, which every non-final state of the session machine does. A turn that is over reports not working rather than `agent.done`, because the workspace machine drops the ref when the session finishes.
- Which makes "not working" also what a chat or task reports _before_ its turn starts. `wait --idle` covers that by requiring idle to hold for `--settle` (2s) until it has seen it busy, and reports `sawBusy` so you can tell which happened. `sawBusy: false` on a wait that was meant to follow a prompt means the prompt never started an agent.

## Page model

An app window is one web contents: its chrome and every open tab mount in the same page, each tab a router of its own across the bar. There can be several, each a page of its own (`docs/architecture/windows.md`): `rpc window.openNew '{}'` opens one, and `--page window:<n>` drives the nth, counted as the debug endpoint lists them, newest first; with no `--page` a command drives the first listed. Agent-browser tabs are renderer `<webview>` guests inside it, not separate DevTools targets. The onboarding window, on a first run, is a second page under `/renderer/`; commands drive the app window's unless given `--page onboarding`. A first launch of a packaged build opens there, so that is how its sign-in and welcome steps are driven. A launch that refuses its workspace (one made by a newer build, or a folder it cannot read) opens only a window of its own, a `data:` page with no `__studioDrive` behind it: `boot` returns once it is up, with `refusal: true`, and `--page refusal` drives it (`shot`, `snapshot`, `click --text`).

The renderer keeps the current route out of the window URL, and the window restores its persisted tabs on load. So `location.hash` is not the route, and navigating the web contents to a route URL does not open it. Use `state` to read where you are and `goto` to move: `goto` sends the tab up to the route, or a new tab in the group up with `--new-tab`, and `state` reports the tab up's `path`, the `tabs`, and `dialog`. A path no route matches fails with the routes there are, rather than opening a "Page not found" screen. A script that names addresses imports them from `apps/studio/scripts/drive-routes.ts` (`chatHref(id)`, `filesHref({ path: "", root: "~" })`), whose paths are typed against the route tree: a renamed route is a type error there (studio's `check:types`), and a name it no longer exports fails as the script loads. Add an address there rather than writing a path into a script. A chat's own tabs (its browsers and files down its rail) are not routes; read them with `snapshot` or `eval`.

In `state`, `path` is authoritative; `tabs[].pathname` mirrors it a moment later.

### Sweeping its screens for errors

`scripts/sweep-screens.mjs` walks every screen of the app window and reports the console errors, warnings and uncaught exceptions each one produced, named by screen:

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/sweep-screens.mjs
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/sweep-screens.mjs --args '{"reload":true}'
```

It reads an app slug, a chat and one of its tasks off the running app, so the parameterized screens are covered without an id written down here going stale and turning an unvisited screen into a clean result. `reload` restarts the renderer first, which is the only way to see what a screen logs while it _mounts_; it costs the wait, so it is off by default.

Enabling the `Runtime` domain replays the console buffer, so a run would otherwise open by reporting whatever the window logged earlier — an older run's errors, or a person's — as its own findings. Nothing is recorded until the walk starts, and the reload happens before the enable so the buffer it clears is not the one that replays.

The event subscription behind it (`app.cdp.on`) is available to any sequence; the domain that emits them still has to be enabled (`app.cdp.send("Runtime.enable")`).

It also reports each control a press cannot reach because it lies in the window's drag area, which neither a screenshot nor `click` shows: Electron takes every `drag` box in the page whatever is drawn over it. `scripts/drag-audit.mjs` runs that check alone, on the screen up now, or with `--args '{"setup":true}'` on each setup step in turn (boot a `--scenario` that opens setup with a workspace behind it, such as `quit-after-chatgpt`). Run it after changing a drag area or anything drawn over one.

`scripts/align-audit.mjs` finds what sits a pixel or two off what it should line up with: an icon (an `svg`, the tile it sits on, or a small ringed mark such as a choice's number) whose middle is off the middle of its label's capitals, and a row in a stack whose first letter or first icon's middle starts 1 to 4px from where the other rows' do. It walks the same screens plus a chat's transcript and task, a stand-in chat with a question card, the command menu and each Settings section, a page at a time down each scroller, opening every popup trigger and resting the pointer on each kind of row that shows more under it. Each offset of `threshold` px or more (default 1) is written to `out` as three crops: as drawn, with the measurement drawn beside it, and moved by the offset. `findings.json` lists them worst first, with the components they sit in. `zoom` sweeps at another UI zoom, and `here` measures only the screen up now. Icons in this app sit about 0.4px above the capitals' middle, so that is the baseline, not a finding.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/align-audit.mjs --workspace documents --args '{"out":"<dir>","chat":"red-and-blue-squares","threshold":0.75}'
```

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

## Checking for flicker

`flicker.mjs` reads every frame the window draws during an action (a CDP screencast at half size; `burst`'s pictures are 50 ms apart and would miss a flash of a frame or two) and reports what flickered: a region that left a look it had held and was back at it within 400 ms, and an area that dropped to the window's bare background between two looks. It opens a new tab, opens a chat in a new tab, switches tabs, opens and switches tab groups, and streams a long Markdown reply from the stand-in model, paced a few words at a time.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/flicker.mjs --quiet --clean-room flicker --args '{"out":"<folder>"}'
```

Per action it gives the frames read, the frames with flicker, the largest area, the frames with a bare area, and each finding with the box around it and three pictures in `out`: the frame before, its worst frame and the frame after. `only` names the actions to run. It detects only: a mark meant to pulse once and settle reads as a finding, and the pictures tell which it is.

## Checking for jumps on a slow computer

`jumps.mjs` finds what moves or changes its words as main's answers land. A fast computer hides it, since they land together: the script holds every question the window asks main and lets them through one at a time. Run it after adding a section, a row or a line that waits on a read.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/jumps.mjs --quiet --allow-reload --workspace documents --args '{"screens":["/apps/"]}'
```

It takes about 30 seconds a screen, and looks at each twice: opened in a running window, and with the window reloaded on it. `jumps` names the route whose answer moved something, how far, and the words that moved or changed. `shifts` is what Chromium itself saw move, including a jump that is back a frame later. It reports and passes no judgment: a transcript arriving is meant to move. `finished: false` means the run hit its limit and its list is partial. A window remembers how much some sections showed last time, so the first launch of a fresh fixture jumps where later ones do not. The installed app logs `Layout shifts:` for the same thing in real use ([layout-shifts](../../../docs/follow-ups/layout-shifts.md)).

## States a dev build otherwise cannot reach

Both have a control on the App states debug page (`/debug/app-states`):

- **Just updated** — the toast only fires when the app launches on a newer version than the last launch. The item queues the bump and reloads, the path a real update takes. It auto-dismisses in a few seconds, so capture promptly.
- **Quit prompt** — dev builds skip the running-agent quit prompt so hot reload is never blocked on a dialog nobody sees. In memory only, so a relaunch clears it; while on, a main-process rebuild waits on the dialog.

The quit prompt is a native `showMessageBox`, outside the web contents. CDP cannot capture it.

Dictation needs a microphone, and a real one raises the system's permission prompt in front of whoever is at the machine. Boot with `FAKE_MICROPHONE=true scripts/studio-drive boot …` and the app records Chromium's test tone instead, with access reported as granted. To dictate real words, set it to the path of a WAV file instead (`FAKE_MICROPHONE=/path/speech.wav`), which the fake device plays on a loop; `say -o speech.wav --data-format=LEI16@16000 "…"` makes one. Main reads it at launch, so it takes a fresh boot.

Offline is two states. A scenario's `network` (`INSTRUMENT_NETWORK_STATUS`) moves only main's status; to take the page offline too, send `Network.emulateNetworkConditions` with `offline: true` from a `run` script, which fires the page's `offline` event and pauses remote queries while main's own requests still go through. A dead API is `INSTRUMENT_PLATFORM_API=http://localhost:<unused port>` on `boot`, which wins over the API server set in Settings (a plain boot otherwise talks to whatever the developer picked there).

## Ordering bugs: a slow window and real input

An idle Mac runs the window's renderer fast enough that events from main and the pages land in one order; a person with fifty tabs gets the other. `run --slow <rate>` slows the app window's renderer that many times (`Emulation.setCPUThrottlingRate`) for the run, through reloads, and sets it back when the run ends; main and the pages' guests keep their speed, which is what puts the window behind them. `tabs:drive --slow <rate>` does the same for the tab sequences (apps/studio `CLAUDE.md`, Tests) and stretches its waits for the window by the rate, so a finding is a window that drew the wrong thing, not one still drawing; it plays about a third as many sequences a minute, so give it longer, and replay a finding unslowed. A script of your own waits on what it expects (`until`, `see`) rather than a fixed pause, for the same reason. Rates of 6 to 20 are the useful range.

```bash
scripts/studio-drive run $F --slow 20 sequence.js
pnpm --filter @instrument-org/studio tabs:drive --slow 10 --seed 3
```

What CDP input cannot show is focus. A click or key sent over CDP reaches the page without moving the browser process's focus the way a real press does, so a race between a press, the window's focus and a `<webview>`'s blur coming back through main never happens in a driven instance, slowed or not. Those need real input on the macOS test VM:

1. `test-studio-on-mac`: `reset-vm`, then `install-release` (or `install-preview`).
2. Launch past setup on a disposable workspace: `open -n -g -a /Applications/Instrument.app --env INSTRUMENT_TEST_COPY=1 --env SKIP_ONBOARDING=true --env INSTRUMENT_WORKSPACE=<empty dir> --args --remote-debugging-port=48183` over SSH, then `tunnel`.
3. Hold the slowdown for as long as the presses take: `scripts/studio-drive run --port <local port> --slow 20 -e 'await new Promise((r) => setTimeout(r, 600_000))'` in the background, and use other commands over the same port to set up and read (`keyboard()`, `state`).
4. Press with `drive-host-desktop`: `click` / `right_click` with `delivery_mode=foreground` at the window's screen coordinates, keys with `press_key scope=desktop`.

A bug like this showed in two of three tries that way and never over CDP. Hover-only controls (a row's ✕) do not appear for the desktop driver's pointer moves; show them for the run by injecting a style over CDP (`js` that appends a `<style>` making them visible).

## Traps

The words handle these, so they matter for a module or a single command:

- `element.click()` from an evaluated script misses handlers on an ancestor and every Radix menu, popover and select (they open on `pointerdown`), and returns normally either way. Use real input.
- Keys sent over CDP never reach `before-input-event` or the menu bar, so Cmd+T, Cmd+W and the other main-process chords do nothing that way. `press` sends them through the window (`webContents.sendInputEvent`) and falls back to the menu item the chord belongs to.
- Mouse events sent to the app's page do not reach a `<webview>` guest; `page()` drives the guest on its own CDP target.
- On a guest's own CDP target, `Page.reload` reloads the app's window, which makes every guest anew and leaves the session answering nothing, and `Input.synthesizeScrollGesture` answers and scrolls nothing. Reload from the page (`location.reload()`) and scroll with `Input.dispatchMouseEvent` wheel turns.
- A native menu or dialog (a context menu, the folder picker, a message box, a download's Save As) is held in main for a driven instance, and `menu(…)` and `dialog` answer it. A link, file or folder the app would open outside itself (system browser, Finder, another app) is kept rather than opened, and `opened()` and `state()` show it.
- A drag from a file row, a link or anything else `draggable` is the system's, not the page's: it follows the real pointer, so on the person's Mac it takes over their mouse until the instance quits. `drag()` refuses one; `dropFiles()` stands in for a drop from Finder, and a real one is for the macOS test host, with `drag(thing, { systemDrag: true })`.
- A side with one tab draws no tab strip, so `tab(name)` finds nothing there; `tab()` still means the tab up.
- `use-stick-to-bottom` releases auto-follow on `wheel`, so assigning `scrollTop` is overridden immediately.
- A mouse move sent over CDP while a button is held is lost once it lands on a `<webview>` guest, where a real drag holds the pointer: drag an edge beside a page away from the page, a few px a frame, so the pointer stays on the edge.
- A window held off screen takes a new size about once a second and draws no frame between, so nothing about a window resize's frames can be read there.
- `data-tab-key` in a tab strip is not the tab's id as `look()` gives it; a strip lists its tabs in the group's order, so find one by its place.
- A script that leaves an observer in the window (`window.__x ??= …`) meets its own older version on the next run after an edit: give it a `stop()` and replace it.
- After a main-process edit, stop and boot again: a booted instance keeps main at the bytes it started with (`--hot` for one that should reload).

## Checking the words

`node scripts/drive/suite.mjs` boots an instance of its own off screen on the documents fixture, runs one check per word family against it with a minute's cap each, prints a line per check and stops it (`--only <name>`, `--keep`). Run it after changing `words.mjs` or a name the app gives a control. `node --test scripts/drive/*.test.mjs` covers the pure parts and checks the list above against the code.

## The CLI, for what it alone can do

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

## Reference

[references/repro-recipes.md](references/repro-recipes.md): the `/debug/*` pages, the composer's raw-DOM-write gotcha where `fill` leaves the send button disabled, reading a `<webview>` guest's internal state, and why screenshot pixel math should never be hand-converted.
