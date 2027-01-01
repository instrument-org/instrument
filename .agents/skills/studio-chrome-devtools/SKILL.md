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

`run --purpose <p>` boots first when nothing is up. One `run` is one held connection, so twelve steps take about a second where twelve commands take minutes: write the sequence, and reach for a single command only for one question. A generic `chrome-devtools` skill or CLI knows nothing of Studio (the port, a restart from a crash), so leave it out.

`scripts/studio-drive` is at the repo root. Every other script named here is in this skill's own `scripts/`, so from the root it is `.agents/skills/studio-chrome-devtools/scripts/<name>`.

## Read the file for your task

| Task | File |
| --- | --- |
| Send a prompt and read the turn, wait for a chat, run a command in the app's sandbox | [chats-and-shell.md](references/chats-and-shell.md) |
| Boot as an account, into setup (`--scenario`), with its own privacy grants, on a real chat's records, a packaged build, or on another Mac for a person to try | [booting.md](references/booting.md) |
| Time or count anything: renders, launch, main thread, tabs, input, a page against Chrome, a production build; take a trace or heap snapshot | [measuring.md](references/measuring.md) |
| Sweep screens for errors, unreachable buttons, misalignment, flicker or jumps | [screen-checks.md](references/screen-checks.md) |
| Find what snaps or blinks, or show a motion change as a before and after movie | [finding-jumps.md](references/finding-jumps.md) |
| Dictation, offline, just-updated and quit states; focus and ordering bugs, real input | [states-and-input.md](references/states-and-input.md) |
| Write a module (`app`, raw CDP, input of your own), or change `words.mjs` | [modules.md](references/modules.md) |
| Debug pages, reading inside a web page, measuring on screen | [repro-recipes.md](references/repro-recipes.md) |

## Words

A script is statements with every word in scope, `args` for `--args`, and a `return` for what to print; each step prints one line with its time. The same body runs from `-e`, a file, stdin (`run -`) or a scene name, so an inline script that earned its keep becomes a scene by saving it to this skill's `scripts/drive/scenes/<name>.js`. A file that default-exports `(app, args)` gets the lower-level `app` ([a module](references/modules.md)) with the words at `app.words`. `scripts/studio-drive words` prints this list from the code. A script may name its own variables after words (`const row = …`), except from the word itself (`const look = await look()`).

A failed step stops the run, and its last line says why: `Stopped at line 7, <the code>: No button "Sned" on screen. Nearest: …`. The screen as it was and a picture come before that line. `--quiet` leaves out the step lines when the run succeeds.

<!-- words:start -->
- `thing.nth(i)`: the i-th of several things with one name (0 first, -1 last)
- `thing.button(name) / .field / .toggle / .tab / .row / .item / .link / .find(role, name)`: one inside this one
- `thing.text()`: the words it shows; thing.see(text) waits for text inside it
- `thing.source(), source(text)`: the file:line of the JSX that wrote it, or those words, then of the components around it
- `thing.click({ button, count, modifiers, at, force })`: a real click at its middle (or at [fx, fy] of its box), refused when it is disabled unless force
- `thing.wheel(dy, { dx, at })`: a real wheel turn over it, down for a positive dy, until the scroll rests; returns the { left, top } it rests at, or null when nothing in the window scrolled. find("Iframe") is the web page up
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
- `find(role, name)`: anything by its role and accessible name, or by the words it shows where it has none: find("paragraph", "Last line.")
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
- `events()`: keyboard moves, presses, wheel turns, chords and tab changes so far, each with the code behind it; a run that fails prints the last ten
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

`goto`, `state`, `snapshot`, `click`, `press`, `type`, `wait`, `modal`, `eval` (also `js`), `shot`, `rpc`, `routes`, `bash`, `port` and `status` each run one thing over a connection of their own; `help` lists them with their flags. `modal` with no name lists the openers the running app has. `snapshot` prints the accessibility tree as `role "name"` lines, the names the words match on. A control that shows as a bare `button` with no name is a labeling bug a screen reader meets too: give it an `aria-label` in the app rather than marking it from a script.

`boot --purpose <one or two words>` (cut to 24 characters) labels the instance for its life: on macOS the app is `Instrument <purpose>` in Cmd-Tab, the Dock and the menu bar, with a `color` (in boot's output) as a dot on its Dock icon, kept across boots unless another live instance wears it; tell the person which color to look for. Reusing an instance with a different purpose is refused until it is stopped.

A booted instance never comes on screen, since a window put up can land on another Space and take the person's focus. It renders, takes input and answers pictures off screen, in-app browser pages included, so never raise it (`osascript … frontmost`); the person takes one over from its Dock icon. It plays no sound, posts no notifications and shows no menu bar icon ([what it holds back](references/booting.md#what-an-off-screen-instance-holds-back)). `--visible` puts it up without focus, for a run that needs real pixels (`screencapture -l`).

Every command after `boot` takes the same `--workspace`, `--clean-room`, `--scenario` or `--as`, which pick the port and the instance record; a flag it does not know is refused. When another session in the checkout already runs the instance you want, boot your own with `--as <name>` (the refusal names one). The port comes from the checkout, never 48160, which is almost always a person's window; `--port` targets one on purpose. `stop` returns once the port is free, and `status` lists the checkout's instances. Never start the app with `pnpm dev`: it guesses a port and shares one workspace and one set of preferences with every other plain run.

On a busy computer a boot can take minutes. One that gives up after five leaves the app starting: run the same boot again to go on waiting for it.

`boot` returns once the app is up and the restored window has settled. It holds main and preload at the bytes it started with, so neither another agent's edit under `electron-main/` or `packages/` nor yours relaunches it: after a main-process edit, stop and boot again, or boot with `--hot`. Renderer HMR stays on, and a write HMR cannot apply reloads the page and takes the run's state with it; the next command says so on stderr (`the app reloaded since the last command`). Believe it, and take the reading again. A command that arrives mid-restart waits for the app; "Nothing is running for this checkout" means the instance is gone.

Choose what it boots against:

- **`--workspace <fixture>`** when the run needs known content: a disposable workspace built from a committed description, whose agents never write into the developer's own folders. `boot` prints the chats and tasks it seeded, a chat's id being its fixture key. `pnpm workspace:seed --list` shows what exists; `fixtures/workspaces/README.md` covers adding one.
- **`--clean-room <name>`** when it needs an empty workspace. `--with-sign-ins` copies the developer's Instrument account and API keys in, for a real agent turn; it works on a fixture too.
- **`INSTRUMENT_TEST_COPY=<empty dir>`** when it needs a first launch on a fresh machine.

```bash
scripts/studio-drive boot --purpose "document viewer" --workspace documents
scripts/studio-drive goto /chats/red-and-blue-squares --workspace documents
scripts/studio-drive boot --purpose "first chat" --clean-room first-chat --with-sign-ins
```

Each boot starts with no tabs or tab groups from earlier runs (`--keep-tabs` keeps them), and `--fresh` rebuilds or empties the workspace first. A plain `boot` uses the shared dev application data, so what it can reach depends on what that machine did last. Never switch the developer's instance (`workspaces.switch`) to get isolation: that restarts the window they are using. What each kind copies, where it is stored and when it is deleted: [booting.md](references/booting.md#what-a-fixture-and-a-clean-room-hold).

A fixture or clean room booted without `--with-sign-ins` or `--account` comes up with a stand-in model, "Studio drive stand-in", as its provider and default model, so the new tab and a chat look as they do to a person who has a provider, and a send gets an answer ("Done.") rather than a no-provider notice. It is a process of its own that lasts as long as the instance. `model.replies` scripts what a run's turns get. `--no-model` boots without it, for checking the empty state; the scenarios and the debug Notices page cover the other model states.

## Asking the app instead of reading the page

`rpc` calls any oRPC route on the renderer's real client, through `window.__studioDebug` (`client/lib/debug-rpc-bridge.ts`):

```bash
scripts/studio-drive rpc workspace.chats.tasks '{"id":"<chat-id>"}'
scripts/studio-drive rpc workspace.chats.byId '{"id":"red-and-blue-squares"}'
scripts/studio-drive rpc workspace.models.list
```

The input is one JSON argument. `scripts/studio-drive routes <word>` lists the routes with that word in them, and a route that does not exist fails with the ones near it. They are the ones in `packages/workspace/src/rpc/routes/` under `workspace.`, plus Studio's own (`apps/studio/src/electron-main/rpc/routes/`) at the top level.

A chat is the only record: `<chat-id>` is its folder name under the workspace's `.instrument/chats/` (the id in a `/chats/<id>` address), and its per-chat reads (`info`, `state`, `files`, `backgroundProcesses`) are under `workspace.chats.*`. A task is a session in its chat's store, so tasks are listed one chat at a time (`chats.tasks`, each row with its `standing` and whether it is `stoppable`), and no route lists every chat's tasks. `workspace.chats.live.rows` lists every chat, oldest first. `workspace.chats.session '{"id":"<chat-id>"}'` gives a chat's session, for the routes that read its transcript; `workspace.chats.ofSession '{"sessionId":"ses_..."}'` turns a session back into its chat.

Use it before the DOM whenever the question is about state rather than pixels: the page shows what the UI painted, the route what it painted _from_.

- `rpc` and `bash` are gated on the **Developer Mode** preference, checked per call. Fixture workspaces pin it on, and every boot writes it back, so a run that turned it off gets it again by booting; the shared dev workspace depends on what was last set from the command menu (`!dev`), and the bridge cannot turn it on for you. Turning it off from a run shuts the bridge for the rest of that run, until `!dev` turns it back on.
- A `live.*` route answers with its current value and closes. To wait for a change, ask again with `until`.
- Errors come back as data, so a Zod failure prints its issues rather than a stack.

To send a prompt and read the turn as short lines, use `chat-turn.mjs` ([chats and the sandbox shell](references/chats-and-shell.md)).

## Where you are

The renderer keeps the current route out of the window URL, so `location.hash` is not the route and navigating the web contents to one does not open it. `state` says where you are (`path` is the tab up on the side with the keyboard) and `goto` moves, failing with the routes there are when none matches. Every tab mounts in the window's one page, and a web page in a tab is a `<webview>` guest inside it. Several windows, a launch that refuses its workspace, and addresses in a script: [modules.md](references/modules.md#windows-pages-and-addresses).

## Traps

- A drag from a file row, a link or anything else `draggable` is the system's, not the page's: it follows the real pointer, so on the person's Mac it takes over their mouse until the instance quits. `drag()` refuses one; `dropFiles()` stands in for a drop from Finder, and a real one is for the macOS test host, with `drag(thing, { systemDrag: true })`.
- A side with one tab draws no tab strip, so `tab(name)` finds nothing there; `tab()` still means the tab up.
- A native menu or dialog (a context menu, the folder picker, a message box, a download's Save As) is held in main for a driven instance, and `menu(…)` and `dialog` answer it. A link, file or folder the app would open outside itself (system browser, Finder, another app) is kept rather than opened, and `opened()` and `state()` show it.
- `element.click()` from `js` misses every Radix menu, popover and select and returns normally either way. Use the words, or read the rest of the traps in [modules.md](references/modules.md#traps) before sending input yourself.
