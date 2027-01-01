---
name: drive-host-desktop
description: Drive a test host's desktop outside Studio (system file pickers, permission prompts, installers, the default browser during sign-in) through Cua Driver over SSH, reading accessibility trees instead of screenshots wherever it can. Use alongside test-studio-on-windows, test-studio-on-linux or test-studio-on-mac whenever a check leaves Studio's own window, or to see what is on a test host's screen.
---

# Drive a host's desktop

Studio's own window is driven over CDP with `studio-drive` (`studio-chrome-devtools`, plus the host's `test-studio-on-*` skill for the tunnel). That stays the first choice for anything inside the app: it is exact and cheap. This skill covers what CDP cannot reach: native dialogs the app opens, the system browser a sign-in hands off to, an installer, a notification, the desktop itself.

```bash
DESK=.agents/skills/drive-host-desktop/scripts/desk.mjs
node "$DESK" <host> run -e '<JavaScript>'                      # several steps, in words
node "$DESK" <host> <tool> [key=value ...] [--json '{...}']    # one of the driver's own tools
```

`<host>` is the SSH alias. The driver is [Cua Driver](https://github.com/trycua/cua). Each host runs it in its interactive desktop session; `desk.mjs` reaches it over SSH and prints trees as Markdown and images as local file paths to `Read`.

## Scripts

Write the whole flow as one script. Every word finds its window or control by name as it acts and waits up to 10 s for it, so a script needs no tree read first, no element numbers and no sleeps. Start with `state()` when you don't know what is on screen, or `window("Finder").state()` when you know the app, then do the rest in one script:

```bash
node "$DESK" <mac-host> run -e 'return state()'

node "$DESK" <mac-host> run - <<'JS'
await open("https://example.com");
await window("Safari").see("Example Domain");
await window("Safari").menu("File", "Export as PDF…");
await pickFile("~/Desktop/example.pdf");
return ssh("ls -l ~/Desktop/example.pdf");
JS

node "$DESK" <mac-host> run -e 'await click("Allow"); await gone("would like to access")'

node "$DESK" <windows-host> run - <<'JS'
await open("ms-settings:clipboard");
const history = window("Settings").toggle("Clipboard history");
const before = await history.isOn();
await history.turn(!before);
return { before, after: await history.isOn() };
JS
```

Each step prints one line with its time, and `return` prints a value. The first step that fails stops the script: it prints what is on screen, a picture's path, and last the line it stopped at with the nearest names, so the next script can start from there. The script also runs from a file (`run flow.js`) or stdin (`run -`).

`turn`, `fill` and `pickFile` check their own result and fail when it did not take, so a screenshot afterwards tells you nothing more. After a `click` or `press`, wait for what it should bring: `see`, `wait` or `gone`.

<!-- words:start -->
- `thing.nth(i)`: the i-th of several with one name (0 first, -1 last)
- `thing.click({ button })`: presses it; button "right" opens its menu
- `thing.fill(text)`: replaces what a field has, and checks it took
- `thing.type(text)`: types at its cursor, keeping what it has
- `thing.turn(on)`: flips a switch or checkbox unless it is already so, and waits until it is
- `thing.isOn()`: whether a switch or checkbox is on
- `thing.value()`: what a field has
- `thing.exists()`: whether it is on screen now, without waiting
- `thing.wait({ timeout }) / thing.gone({ timeout })`: until it shows, or until it no longer does
- `window(name)`: a window by title or app, the front one that fits: every word below on it alone (window("Print").button("Cancel")), and .wait(), .gone(), .exists(), .state()
- `windows()`: the windows on screen, front first, each { app_name, title, pid, window_id }
- `button(name), field(name), toggle(name), item(name)`: a control by its name, in any window, the app in use first. item is a row, a tab or a menu item; toggle a switch, checkbox or radio button
- `find(role, name)`: a control of any other role, as a tree names it ("slider", "statictext")
- `click(name)`: presses whatever has that name. When no window has it, clicks those words in a picture of the screen, which is how a macOS permission prompt or Gatekeeper is answered: click("Allow")
- `see(text, { timeout })`: waits until the text shows, in a window or in the picture, and returns its line; gone(text) waits until it does not
- `press(chord)`: keys to the app in use, which is the one the script last acted in or waited for a window of, or else the front one: "enter", "cmd+shift+s", "ctrl+l"
- `type(text)`: types into what has the keyboard in the app in use
- `menu("File", "Save…")`: picks a menu item of the app in use
- `pickFile(path)`: answers the file dialog that is open on macOS or Windows: a file or folder to open, or the folder and name to save as, where ~ is the home folder on both; waits until it closes
- `open(target)`: an app by name, a file, a folder, a web page or a settings page ("ms-settings:clipboard", "x-apple.systempreferences:…")
- `screen`: the screen as a picture. screen.text() is its words, each line with its click point; screen.see(text) and screen.click(text) look only there
- `state()`: what is on screen as text: the windows, the controls of the one in use (the front one at first), and words only the picture shows
- `shot(file?)`: a picture of the screen; returns its path
- `ssh(command)`: runs a command on the host and returns what it printed, in the login shell, or PowerShell on Windows, quoted only once; fails when it exits non-zero
- `tool(name, { window, ...args })`: any of the driver's own tools, for what no word covers (drag, scroll, zoom), on the window named
- `until(check, { timeout })`: waits until a function returns something truthy, and returns it
<!-- words:end -->

A name fits the way a person reads it: case, `…` and a shortcut don't count, and the closest fit wins, so give `/a pattern/` for anything looser. Input goes in the background, and a window that takes none there is brought forward for that step, whose line then says `in front`.

## Single tools

For one question, or what no word covers, call a tool on its own:

```bash
node "$DESK" <host> list_windows
node "$DESK" <host> get_window_state window="Select Folder" query="folder"
node "$DESK" <host> set_value window="Select Folder" el=12 value='C:\Users\me\Documents'
node "$DESK" <host> click window="Select Folder" el=31
```

- `window=<text>` picks the first window whose title or app name contains the text (case-insensitive) and fills in `pid` and `window_id`. Pass them yourself when two windows match.
- `el=<n>` is element `[n]` from the most recent `get_window_state` on that host. Any newer tree read replaces it, a script's included, so act right after the read you mean.
- `query=<text>` cuts a tree to rows whose name matches, and their ancestors; `max_elements` and `max_depth` bound a large one. A browser window's full tree runs to thousands of rows, so query it.
- `grep=<text>` keeps only the printed lines containing the text, role included, so `grep=button` lists a dialog's buttons whatever they are called. A folder picker's confirm button is "Select Folder" from one opener and "Add" from another, and `query` finds neither without its name.
- Values are parsed: numbers, `true`/`false`, and JSON arrays or objects (`keys='["ctrl","l"]'`). Anything else is a string. `--json` takes a whole argument object.

`node "$DESK" <host> tools` lists every tool in one line each; `describe <tool>` lists its arguments. Read those instead of guessing an argument name.

## Screenshots

`get_window_state` returns only the tree unless you pass `include_screenshot=true`. Ask for an image when the tree cannot answer: something drawn rather than labeled, layout, or proof for a report. `get_window_state` and `get_desktop_state` cap the long edge at 1280 px, which reads fine and costs a fraction of a full-resolution capture; `zoom` with a region returns that part at full resolution. Coordinates for a desktop-scope click (`scope=desktop x= y=`) come from the `get_desktop_state` image.

`text=true` prints the words in the picture, each line after its click point, read on this Mac in about a second. Use it when the words are what you need, and open the image only for what words cannot say: `node "$DESK" <host> get_desktop_state text=true`.

`out=<path>` saves the picture where you name it, creating the folder: `node "$DESK" <host> get_desktop_state out=shots/dialog.png`. On `get_window_state` it also asks for the image.

## Input delivery

A script sees to this itself. A single tool's action goes to the window in the background by default, without raising it, so the person at the machine is not interrupted. Some targets drop background input, and the driver then answers `background_unavailable` instead of acting. Retry that one action with `delivery_mode=foreground`, which raises the window briefly. Do not start with foreground.

## Traps

- **The broker.** The driver scopes sessions and tree snapshots to one connection, so the first run for a host starts a background broker holding one connection, and later runs talk to it (about 0.1 s a call). It exits after 15 idle minutes. When something looks wedged, `node "$DESK" <host> stop` and run again; its log is `$TMPDIR/desk/<host>-broker.log`.
- **A sleeping display returns stale pixels on Windows.** A capture taken after the monitor slept showed the taskbar clock hours behind, with no error. If a screenshot's clock or content looks old, wake the display (move the mouse or press a key through the driver) and capture again.
- **Modern Windows apps** (Settings, the new Notepad) refuse background key presses. Their trees read in full. A switch in Settings is a `Button` whose row says whether it is on.
- **`kill_app` and invoking items act on the person's real desktop.** Invoking a file's icon opens it. Prefer the app under test's own windows, and never close something you did not open.
- **An Electron window's first tree after a launch is empty** or nearly so, Studio's included: reading it is what makes the app build one, so read again a few seconds later. Once in five launches on Windows it was still empty after 30 s, and full when read a few minutes later. On GNOME Studio's tree stays empty. Drive Studio with `studio-drive` over CDP all the same; use this skill for what lies outside it.
- **A native file picker can ignore background keys.** Enter sent in the background to Windows' folder picker did nothing, with no error; `delivery_mode=foreground` worked. `pickFile` handles both dialogs. By hand, `set_value` the name box in a Save dialog and the folder picker; an Open dialog's name box refuses it ("has no option"), so click it and type in the foreground. Then `click` the confirm button, found with `grep=button`.
- **GNOME on Wayland: the driver's raw input does not work.** Its keys and pointer go through the RemoteDesktop portal and libei, which on GNOME 50 either raise a consent dialog and time out or fail with "libei worker channel closed" before any dialog. Element actions through AT-SPI (`click` on an element, `set_value`), trees and screenshots work. For keys, typing and clicks at coordinates use `input`, which goes through Mutter's own RemoteDesktop API with no consent prompt, into whatever has focus. No other host has `input`; there, the driver's `press_key`, `hotkey`, `type_text` and `click` take `scope=desktop`.

  ```bash
  node "$DESK" <host> input action=key keys='["ctrl","l"]'
  node "$DESK" <host> input action=type text='hello'
  node "$DESK" <host> input action=click x=640 y=400 [button=right] [count=2]
  ```

  Coordinates are screen pixels; `get_desktop_state`'s note gives the factor from its image to the screen. If a consent dialog does come up, an agent cancels it, never approves it.

- **macOS menus need a window.** `invoke_menu` takes a `window_id`, so an app with no window open (Finder, at login) has no menu to reach; open one first (`open -g /Applications` over SSH gives Finder one). The Apple menu is `path='["Apple","Shut Down…"]'` on the frontmost app's window. A menu item is more reliable than a toolbar or title-bar button, which can read as an unnamed `AXButton` whose press does nothing.
- **macOS system dialogs are not in `list_windows`.** Permission prompts, Gatekeeper's warnings and the shutdown confirmation appear only in `get_desktop_state`. In a script, `see` and `click` find them there on their own (`click("Allow")`); by hand, read the click points with `text=true` and `click scope=desktop` at one. Newer drivers refuse to answer a permission prompt or Gatekeeper at all (`security_prompt_protected`, see enrollment). That is theirs to refuse: stop and say so, and don't look for another way to press it.
- **A file dialog on macOS takes its folder only from the keyboard**, so `pickFile` brings the app to the front and leaves it there.
- **UAC prompts** sit on a secure desktop that no driver can reach. The Windows driver runs elevated (see enrollment), so it can drive apps run as administrator, which also means it can do anything an administrator can.

## Host enrollment

`desk.mjs` reads `desktop.mcp` from the host profile (`~/.instrument/studio-host.json`, the file the `test-studio-on-*` helpers read): the command that starts the driver's MCP server in that host's shell. When it is missing, follow [references/host-enrollment.md](references/host-enrollment.md).
