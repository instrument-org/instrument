# Writing a module

A file that default-exports `async (app, args) => …` gets `studio-app.mjs`'s app over the same held connection: `rpc`, `eval`, `waitFor`, `waitForIdle`, `snapshot`, `shot`, `cdp` (anything CDP can do, with `cdp.on` for events) and the words at `app.words`. The helper scripts are written that way. The result carries every step's trace, and a failure keeps the steps before it. A write under `src/client` that HMR cannot apply reloads the window, which stops the run at that step; `--allow-reload` lets a run that expects one carry on.

## Windows, pages and addresses

An app window is one web contents: its chrome and every open tab mount in the same page, each tab a router of its own across the bar. There can be several, each a page of its own (`docs/architecture/windows.md`): `rpc window.openNew '{}'` opens one, and `--page window:<n>` drives the nth, counted as the debug endpoint lists them, newest first; with no `--page` a command drives the first listed. Agent-browser tabs are renderer `<webview>` guests inside it, not separate DevTools targets. Setup's steps, on a first run, are in the app window and driven like any screen. A launch that refuses its workspace (one made by a newer build, or a folder it cannot read) opens only a window of its own, a `data:` page with no `__studioDrive` behind it: `boot` returns once it is up, with `refusal: true`, and `--page refusal` drives it (`shot`, `snapshot`, `click --text`).

`goto` brings up the tab at a route or opens one, and always opens one with `--new-tab`. `state` reports the `path` of the tab up on the side with the keyboard (a web page's whole address) and the `dialog`. Its `tabs` is the window's own place, which names only the group on screen: the group's tabs are `look()`'s. A script that names addresses imports them from `apps/studio/scripts/drive-routes.ts` (`chatHref(id)`, `filesHref({ path: "", root: "~" })`), whose paths are typed against the route tree: a renamed route is a type error there (studio's `check:types`), and a name it no longer exports fails as the script loads. Add an address there rather than writing a path into a script. A chat's own tabs (its browsers and files down its rail) are not routes; read them with `snapshot` or `eval`.

## Traps

The words handle these, so they matter when a script sends input or reads the page itself. [SKILL.md](../SKILL.md#traps) has the ones that reach every script.

- `element.click()` from an evaluated script misses handlers on an ancestor and every Radix menu, popover and select (they open on `pointerdown`), and returns normally either way. Use real input.
- Keys sent over CDP never reach `before-input-event` or the menu bar, so Cmd+T, Cmd+W and the other main-process chords do nothing that way. `press` sends them through the window (`webContents.sendInputEvent`) and falls back to the menu item the chord belongs to.
- Mouse events sent to the app's page, all but the wheel, do not reach a `<webview>` guest; `page()` drives the guest on its own CDP target.
- On a guest's own CDP target, `Page.reload` reloads the app's window, which makes every guest anew and leaves the session answering nothing, and `Input.synthesizeScrollGesture` answers and scrolls nothing. Reload from the page (`location.reload()`) and scroll with `Input.dispatchMouseEvent` wheel turns.
- `use-stick-to-bottom` releases auto-follow on `wheel`, so assigning `scrollTop` is overridden immediately.
- A mouse move sent over CDP while a button is held is lost once it lands on a `<webview>` guest, where a real drag holds the pointer: drag an edge beside a page away from the page, a few px a frame, so the pointer stays on the edge.
- A window held off screen takes a new size about once a second and draws no frame between, so nothing about a window resize's frames can be read there.
- `data-tab-key` in a tab strip is not the tab's id as `look()` gives it; a strip lists its tabs in the group's order, so find one by its place.
- A script that leaves an observer in the window (`window.__x ??= …`) meets its own older version on the next run after an edit: give it a `stop()` and replace it.

## Checking the words

`node .agents/skills/studio-chrome-devtools/scripts/drive/suite.mjs` boots an instance of its own off screen on the documents fixture, runs one check per word family against it with a minute's cap each, prints a line per check and stops it (`--only <name>`, `--keep`). Run it after changing `words.mjs` or a name the app gives a control. `node --test .agents/skills/studio-chrome-devtools/scripts/drive/*.test.mjs` covers the pure parts and checks the list of words in [SKILL.md](../SKILL.md#words) against the code.
