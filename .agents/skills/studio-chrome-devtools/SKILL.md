---
name: studio-chrome-devtools
description: Boot, drive, inspect and measure the Studio Electron app from this checkout with `scripts/studio-drive`. Use to run the app, check a change in it, click through a flow, take a screenshot of a screen, call an RPC route, send a chat a prompt, or measure speed, flicker or alignment. Also when asked to boot, open or try a branch or commit on another Mac ("boot it on my laptop"), and before any `chrome-devtools` command against Studio.
---

# Studio Chrome DevTools

How to drive and inspect the Studio Electron app.

`studio-drive.mjs` is the way in, and a script in the product's words is the way to use it: tabs, groups, sides, the composer, the omnibar, menus by item name, dialogs. Every word finds its target by role and accessible name, acts with real input, and returns once the app has settled, so a script never sleeps; a miss fails with what is on screen, the nearest names and a picture.

```bash
F="--workspace documents --as mine"

scripts/studio-drive boot --purpose "split" $F                 # once; off screen
scripts/studio-drive run $F -e 'await menu("New Tab in Split"); await composer.type("hi"); return state()'
scripts/studio-drive run $F sequence.js --args '{"chat":"red-and-blue-squares"}'
scripts/studio-drive run $F split                              # a scene: this skill's scripts/drive/scenes/split.js
scripts/studio-drive stop $F                                   # once
```

`run --purpose <p>` boots first when nothing is up. One `run` is one held connection, so twelve steps take about a second where twelve commands take minutes: write the sequence, and reach for a single command only for one question. The generic `chrome-devtools` skills know nothing of Studio (the port, a restart from a crash); read them only for the profiler ([the CLI](references/devtools-cli.md)).

`scripts/studio-drive` is at the repo root. Every other script named here is in this skill's own `scripts/`, so from the root it is `.agents/skills/studio-chrome-devtools/scripts/<name>`.

## Read the file for your task

| Task | File |
| --- | --- |
| Send a prompt and read the turn, wait for a chat, run a command in the app's sandbox | [chats-and-shell.md](references/chats-and-shell.md) |
| Boot as an account, into setup (`--scenario`), with its own privacy grants, on a real chat's records, or a packaged build | [booting.md](references/booting.md) |
| Time or count anything: renders, launch, main thread, tabs, input, a page against Chrome, a production build | [measuring.md](references/measuring.md) |
| Sweep screens for errors, unreachable buttons, misalignment, flicker or jumps | [screen-checks.md](references/screen-checks.md) |
| Find what snaps or blinks, or show a motion change as a before and after movie | [finding-jumps.md](references/finding-jumps.md) |
| Dictation, offline, just-updated and quit states; focus and ordering bugs, real input | [states-and-input.md](references/states-and-input.md) |
| A performance trace, heap snapshot or Lighthouse | [devtools-cli.md](references/devtools-cli.md) |
| Debug pages, reading inside a web page, measuring on screen | [repro-recipes.md](references/repro-recipes.md) |

## Words

A script is statements with every word in scope, `args` for `--args`, and a `return` for what to print; each step prints one line with its time. The same body runs from `-e`, a file, stdin (`run -`) or a scene name, so an inline script that earned its keep becomes a scene by saving it to this skill's `scripts/drive/scenes/<name>.js`. A file that default-exports `(app, args)` gets the lower-level `app` ([A module](#a-module-run-with-app)) with the words at `app.words`. `scripts/studio-drive words` prints this list from the code. A script may name its own variables after words (`const row = …`), except from the word itself (`const look = await look()`).

A failed step stops the run, and its last line says why: `Stopped at line 7, <the code>: No button "Sned" on screen. Nearest: …`. The screen as it was and a picture come before that line. `--quiet` leaves out the step lines when the run succeeds.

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
- `look()`: the window as data: groups, sides, tabs (id, title, address, kind, isUp), theme, sidebarOpen
- `groups()`: the window's groups, each with the name group(name) finds it by, its sides and tabs
- `press(chord)`: a key or chord as a person presses it: "Escape", "Meta+t", "Shift+Meta+]". The window's own shortcuts hear it, then the page, then the menu bar's
- `type(text)`: types into what has the keyboard; fails when nothing has it
- `paste(text)`: pastes text into what has the keyboard, leaving the clipboard alone
- `menu(...items)`: picks an item in the menu that is open (the app's or a system one held for the run); with none open, in the menu bar: menu("File", "Print…") or menu("Print…")
- `menu.items()`: what the open menu offers, as lines
- `menu.close()`: closes the open menu
- `menu.bar()`: the menu bar's menus and items, as lines
- `dialog`: the dialog in front, the app's or a system one held for the run. dialog.text(), dialog.button(name).click(), dialog.answer(button), dialog.cancel(), dialog.choose(paths) for a file picker
- `composer`: the message box of the side with the keyboard, or of the other side when only it has one. composer.type(text), composer.send(text), composer.text(), composer.clear(), composer.button(name)
- `omnibar`: the address field of the page up. omnibar.go(address) opens it (in a new tab's box when no page is up), omnibar.type(text), omnibar.rows(), omnibar.pick(row), omnibar.text()
- `commandMenu`: ⌘K. commandMenu.open(), commandMenu.search(text), commandMenu.rows(), commandMenu.pick(name), commandMenu.close()
- `sidebar`: sidebar.toggle(), sidebar.isOpen(), sidebar.width(px) drags its edge, sidebar.button(name), sidebar.new() makes a group
- `settings`: settings.open(section?) opens Settings at a section, settings.toggle(name) a switch on it
- `toast()`: the toasts showing, each one's text in a list; toast.text() as one text, toast.see(text), toast.button(name) inside the front one ("Undo")
- `chat(name?)`: a chat, opened from the command menu by name; chat() is the one up. .open(), .state() (title, working, model), .idle() waits for its agent to stop
- `files`: the Files screen. files.open(folder?) opens it, files.item(name) a file or folder in it (.click(), .dblclick(), .menu(...))
- `page()`: the web page up in the side with the keyboard, or in the other side when only it shows one, or the HTML file a file tab draws (tab(name).page() for another). Waits for it to load. page().url(), .title(), .text(), .eval(js or function, ...args), .see(text), .click(name?, { button, modifiers }), .menu(name?, ...items), .type(text), .shot(file)
- `drag(thing)`: drags it with the mouse. drag(tab("A")).to(target) drops it where it lands on arrival (between rows, beside a tab); .into(group("B")) rests on it until it goes in; .over(target) holds it there and returns the app's drag; .drop() / .cancel() end it. Refuses a file, link or anything else the system drags (see Traps) unless given { systemDrag: true }
- `dropFiles(paths).on(thing)`: drops files from the Finder onto it; .over(thing) holds them there
- `shot(file?)`: a picture of the window; returns its path
- `burst(action, { every, max, dir })`: pictures of the window every `every` ms (50) while action runs; returns their paths
- `keyboard()`: what has the keyboard, as `role "name": "value"`, or null
- `state()`: what is on screen, as text: groups, tabs, the dialog or menu in front, toasts, what the app opened outside itself since the last state(), and the screen's outline
- `opened()`: what the app opened outside itself this run (a link in the system browser, a file in its app, a folder in Finder), each { kind: "external" | "path" | "reveal", target }; a run held off screen keeps them rather than opening them
- `theme("dark" | "light" | "system")`
- `size(width, height)`: sizes the window's content, which keeps its place off screen
- `goto(address, { newTab })`: brings up a screen (/chats, instrument://settings/general), in the tab already at it when there is one, or opens a web page (https://…, file://…); fails for an address that is no screen
- `errors()`: console errors and uncaught exceptions since the run began
- `pause(ms)`: waits a fixed time, for what no check can see, such as how long something stays; until() and see() wait for everything else
- `until(check, { timeout, every, label })`: waits until a function (or page expression) returns something truthy, and returns it; one that throws has not come true yet, and the last error is in the failure
- `expect(value, message)`: fails the run with the screen when value is falsy
- `windows()`: the app's windows, newest first; window(n) is the n-th's own words
- `seed.file(relativePath, content)`: writes a file into the workspace folder; seed.chat(prompt) makes a chat with model.replies' next answer
- `model.replies([...], { paceMs })`: a stand-in model for the run that answers each agent turn with the next reply (text, or { tool, input }), the default model until the run ends; returns what it was asked. With paceMs a reply streams a piece at a time, that far apart
- `app / cdp`: the connection studio-app.mjs gives a module script (app.click, app.trace) and its raw CDP socket (cdp.send(method, params))
- `js(expression or function, ...args)`: evaluates in the app window's page and returns its JSON value; a function is called there with args and sees none of the script's own variables
- `rpc(route, input)`: calls an oRPC route ("workspace.chats.byId") and returns its answer, a live one's current value; `studio-drive routes <word>` finds routes
- `settle()`: waits until the app has nothing under way, as every word does after acting
<!-- words:end -->

## Single commands and booting

`goto`, `state`, `snapshot`, `click`, `press`, `type`, `wait`, `modal`, `eval` (also `js`), `shot`, `rpc`, `routes`, `bash`, `port` and `status` each run one thing over a connection of their own; `help` lists them with their flags. `snapshot` prints the accessibility tree as `role "name"` lines, the names the words match on. A control that shows as a bare `button` with no name is a labeling bug a screen reader meets too: give it an `aria-label` in the app rather than marking it from a script.

`boot --purpose <one or two words>` (cut to 24 characters) labels the instance for its life: on macOS the app is `Instrument <purpose>` in Cmd-Tab, the Dock and the menu bar, with a `color` (in boot's output) as a dot on its Dock icon, kept across boots unless another live instance wears it; tell the person which color to look for. Reusing an instance with a different purpose is refused until it is stopped.

A booted instance never comes on screen, since a window put up can land on another Space and take the person's focus. It renders, takes input and answers pictures off screen, in-app browser pages included, so never raise it (`osascript … frontmost`); the person takes one over from its Dock icon. `--visible` puts it up without focus, for a run that needs real pixels (`screencapture -l`), and marks it as a person's: Checkout and the billing portal open in the system browser and replies post notifications, both held back off screen. Off screen, the menu bar icon stays out of the person's menu bar unless boot runs with `STUDIO_DRIVE_TRAY=1`, and its menu, opened from the icon, is held for the run; the first-close notification is only logged (scope `tray`). Off screen it also plays no sound, even once taken over from the Dock, and no page counts as audible (`isCurrentlyAudible`), so boot with `STUDIO_DRIVE_SOUND=1` to check tab sound or the now-playing card, or to hand a person an instance they should hear.

Every command after `boot` takes the same `--workspace`, `--clean-room`, `--scenario` or `--as`, which pick the port and the instance record; a flag it does not know is refused. When another session in the checkout already runs the instance you want, boot your own with `--as <name>` (the refusal names one). The port comes from the checkout, never 48160, which is almost always a person's window; `--port` targets one on purpose. `stop` returns once the port is free; on Windows it quits the app with a plain `taskkill` on its main process, the one listening on the port, and ends the instance's processes outright (`taskkill /T /F`) when they are still up 10 s later. `status` lists the checkout's instances.

Several checkouts can run Studio at once: dev skips the single-instance lock, and the servers an instance binds fall back past the ports another one holds. Boot through `studio-drive.mjs` rather than `pnpm dev`, so a checkout that already has an instance reuses it and the CDP port comes from the checkout path instead of a guess. Plain boots all share one dev userData dir, so two of them are two writers of one set of preferences and one workspace; `--workspace <fixture>` (below) gets a disposable one.

On a busy computer a boot can take minutes. One that gives up after five leaves the app starting: run the same boot again to go on waiting for it.

`boot` returns once `window.__studioDrive` (`client/lib/studio-drive.ts`, in a development run and a preview build) is up and the restored window has settled. It holds main and preload at the bytes it started with, so another agent's edit under `electron-main/` or `packages/` does not relaunch it, and neither does yours: stop and boot again, or boot with `--hot`. Renderer HMR stays on, and a write HMR cannot apply reloads the page and takes the run's state with it; the next command says so on stderr (`the app reloaded since the last command`). Believe it, and take the reading again. `--frozen` turns the renderer's HMR and file watching off too, for a run whose page has to hold still for minutes (the wireframe kit's snapshot capture); the app then shows only what it booted with. A command that arrives mid-restart waits for the app; "Nothing is running for this checkout" means the instance is gone. `boot` clears `ELECTRON_RUN_AS_NODE`, which some editors set and which makes Electron exit as plain Node, and `modal` with no name lists the openers the running app has.

A plain `boot` uses the shared dev application-data directory, so what a run can reach depends on what that machine did last. `--workspace <fixture>` boots against a disposable one built from a committed description:

```bash
scripts/studio-drive boot --purpose "document viewer" --workspace documents
scripts/studio-drive goto /chats/red-and-blue-squares --workspace documents
```

It seeds when the fixture or the seeder is absent or has changed (`--fresh` forces a rebuild), and a boot that would reuse a running instance refuses when its seed is out of date, or when what answers on its port is not this checkout's app. It starts each boot with no tabs or tab groups restored from earlier runs (`--keep-tabs` keeps them), boots it as a test copy (`INSTRUMENT_TEST_COPY`), whose finished work, chats' work folders and granted folders go in `<fixture>-home` beside it, so its agents never write into the developer's real `~/Instrument Dev` or `~/.instrument-dev/work`, and reports what it seeded: each chat by its id, which is its fixture key, and each task by its session in its chat's store (a task's page is `/tasks/<session>?chat=<chat-id>`), so a script addresses a chat by name instead of grepping for one. `--workspace` belongs on every command of the run: it picks the port and the instance record, so a fixture run and a plain dev run can both be up. `pnpm workspace:seed --list` shows what exists; `fixtures/workspaces/README.md` covers adding one.

A fixture or clean room booted without `--with-sign-ins` or `--account` comes up with a stand-in model, "Studio drive stand-in", as its provider and default model, so the new tab and a chat look as they do to a person who has a provider, and a send gets an answer ("Done.") rather than a no-provider notice. It is a process of its own that lasts as long as the instance. `model.replies` scripts what a run's turns get. `--no-model` boots without it, for checking the empty state; the scenarios and the debug Notices page cover the other model states.

`--clean-room <name>` is the other kind of isolation: a blank workspace with no chats, opened by a second process on the developer's own application data and pinned to it with `INSTRUMENT_WORKSPACE`, so the developer's instance keeps its own workspace. It shares the machine's toolchain and caches, so it boots as fast as a plain run, and `--with-sign-ins` copies the developer's Instrument account and API keys into it (not a ChatGPT account, whose rotating refresh token would sign the developer's own instance out), so it can run a real agent turn, which a fixture cannot. `--with-sign-ins` works on a fixture too (`--workspace documents --with-sign-ins`), for seeded chats and a real turn in one instance, and it copies the sign-ins again on every boot. Either way the launch chooses a model the way signing in does, and since the session is the developer's own, Sign out there forgets the copy without ending it. A fixture or scenario talks to the API server the developer's own instance is set to (Settings › Developer), unless `--account` names one. An instance on the developer's application data (a clean room, or a plain boot) keeps its crash and hang diagnostics in a folder of its own, so the bell shows only its own crashes. Like `--workspace`, it goes on every command and starts each boot with no tabs or tab groups from earlier runs (`--keep-tabs` keeps them), and its chats' work folders go in `<name>-home` beside it (`INSTRUMENT_DATA_HOME`). Clean rooms live beside the fixture caches, are reaped after a day unbooted (never while their instance runs), have their browser caches emptied at any checkout's boot once idle for an hour, and `--fresh` empties one first. A checkout's caches go with it: the next boot from any checkout drops those of a checkout that no longer exists. All of it is under `~/Library/Caches/instrument-studio-drive` on macOS, or `$STUDIO_DRIVE_CACHE_HOME/instrument-studio-drive` where that names a folder that exists, such as an external drive.

```bash
scripts/studio-drive boot --purpose "first chat" --clean-room first-chat --with-sign-ins
scripts/studio-drive rpc workspaces.current '{}' --clean-room first-chat
```

Reach for a fixture when the run needs known content, a clean room when it needs an empty workspace that can talk to a model, and `INSTRUMENT_TEST_COPY=<empty dir>` when it needs a first launch on a fresh machine. Never switch the developer's instance (`workspaces.switch`) to get isolation: that restarts the window they are using.

## On another Mac

For a person to try a branch or commit on another Mac of theirs ("boot it on my laptop"), over SSH:

```bash
scripts/studio-remote start [<ref>] --host <ssh-host>   # HEAD by default; the same command again updates and reboots it
scripts/studio-remote status --host <ssh-host>          # also stop, and remove, which deletes the copy
```

`$STUDIO_REMOTE_HOST` stands in for `--host`. Commits need no push; uncommitted changes stay behind. It keeps one copy per Mac, `~/.studio-remote/checkout`, so a start replaces whatever was being tried there. Studio opens on the `documents` fixture (`--workspace <fixture>` for another) with the stand-in model; `--with-sign-ins` copies that Mac's development sign-ins in for real turns. It returns once the window is on screen, and the instance has studio-drive's three-hour idle limit. For a check nobody will look at, pass `--hidden`. A permission or installed-build check belongs on a test machine: `test-studio-on-mac`.

## A module: `run` with `app`

A file that default-exports `async (app, args) => …` gets `studio-app.mjs`'s app over the same held connection: `rpc`, `eval`, `waitFor`, `waitForIdle`, `snapshot`, `shot`, `cdp` (anything CDP can do, with `cdp.on` for events) and the words at `app.words`. The helper scripts are written that way. The result carries every step's trace, and a failure keeps the steps before it. A write under `src/client` that HMR cannot apply reloads the window, which stops the run at that step; `--allow-reload` lets a run that expects one carry on.

## Asking the app instead of reading the page

`rpc` calls any oRPC route on the renderer's real client, through `window.__studioDebug` (`client/lib/debug-rpc-bridge.ts`):

```bash
scripts/studio-drive rpc workspace.chats.tasks '{"id":"<chat-id>"}'
scripts/studio-drive rpc workspace.chats.byId '{"id":"red-and-blue-squares"}'
scripts/studio-drive rpc workspace.models.list
```

The input is one JSON argument. `scripts/studio-drive routes <word>` lists the routes with that word in them, and a route that does not exist fails with the ones near it. They are the ones in `packages/workspace/src/rpc/routes/` under `workspace.`, plus Studio's own (`apps/studio/src/electron-main/rpc/routes/`) at the top level.

A chat is the only record: `<chat-id>` is its folder name under the workspace's `.instrument/chats/` (the id in a `/chats/<id>` address), and its per-chat reads (`info`, `state`, `files`, `backgroundProcesses`) are under `workspace.chats.*`. A task is a session in its chat's store, so tasks are listed one chat at a time (`chats.tasks`, each row with its `standing` and whether it is `stoppable`), and no route lists every chat's tasks. `workspace.chats.live.rows` lists every chat, oldest first. `workspace.chats.session '{"id":"<chat-id>"}'` gives a chat's session, for the routes that read its transcript; `workspace.chats.ofSession '{"sessionId":"ses_..."}'` turns a session back into its chat.

Reach for this before the DOM whenever the question is about state rather than about pixels. Scraping `document.body.innerText` for a status answers what the UI painted; the route answers what the UI painted _from_, which is the thing under test, and it does not move when a component does.

- `rpc` and `bash` are gated on the **Developer Mode** preference, checked per call. Fixture workspaces pin it on, and every boot writes it back, so a run that turned it off gets it again by booting; the shared dev workspace depends on what was last set from the command menu (`!dev`), and the bridge cannot turn it on for you. Turning it off from a run shuts the bridge for the rest of that run, until `!dev` turns it back on.
- A `live.*` route answers with its current value and closes. To wait for a change, ask again with `until`.
- Errors come back as data, so a Zod failure prints its issues rather than a stack.

To send a prompt and read the turn as short lines, use `chat-turn.mjs` ([chats and the sandbox shell](references/chats-and-shell.md)).

## Page model

An app window is one web contents: its chrome and every open tab mount in the same page, each tab a router of its own across the bar. There can be several, each a page of its own (`docs/architecture/windows.md`): `rpc window.openNew '{}'` opens one, and `--page window:<n>` drives the nth, counted as the debug endpoint lists them, newest first; with no `--page` a command drives the first listed. Agent-browser tabs are renderer `<webview>` guests inside it, not separate DevTools targets. Setup's steps, on a first run, are in the app window and driven like any screen. A launch that refuses its workspace (one made by a newer build, or a folder it cannot read) opens only a window of its own, a `data:` page with no `__studioDrive` behind it: `boot` returns once it is up, with `refusal: true`, and `--page refusal` drives it (`shot`, `snapshot`, `click --text`).

The renderer keeps the current route out of the window URL, and the window restores its persisted tabs on load. So `location.hash` is not the route, and navigating the web contents to a route URL does not open it. Use `state` to read where you are and `goto` to move: `goto` brings up the tab at the route or opens one, and always opens one with `--new-tab`; `state` reports the `path` of the tab up (a web page's whole address) and `dialog`. A path no route matches fails with the routes there are, rather than opening a "Page not found" screen. A script that names addresses imports them from `apps/studio/scripts/drive-routes.ts` (`chatHref(id)`, `filesHref({ path: "", root: "~" })`), whose paths are typed against the route tree: a renamed route is a type error there (studio's `check:types`), and a name it no longer exports fails as the script loads. Add an address there rather than writing a path into a script. A chat's own tabs (its browsers and files down its rail) are not routes; read them with `snapshot` or `eval`.

In `state`, `path` is the tab up on the side with the keyboard. `tabs` is the window's own place, which names only the group on screen: the group's tabs are `look()`'s.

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

`node .agents/skills/studio-chrome-devtools/scripts/drive/suite.mjs` boots an instance of its own off screen on the documents fixture, runs one check per word family against it with a minute's cap each, prints a line per check and stops it (`--only <name>`, `--keep`). Run it after changing `words.mjs` or a name the app gives a control. `node --test .agents/skills/studio-chrome-devtools/scripts/drive/*.test.mjs` covers the pure parts and checks the list above against the code.
