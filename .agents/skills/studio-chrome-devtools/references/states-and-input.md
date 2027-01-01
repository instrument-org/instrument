# States and real input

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

What a CDP press cannot show is focus: it reaches the page without moving the browser process's focus the way a real press does. A press sent through main does move it (`webContents.sendInputEvent` on the window or on a page's guest), so a race between a press, the window's focus and a `<webview>`'s blur coming back through main shows in an off-screen instance, most of the time with `--slow`. `tabs:drive` presses that way, presses as an agent does (`debug.drive.pressAsAgent`), and checks after each step where the keyboard is by where a CDP key lands, since Chromium sends one to whatever really has the keyboard. Such a key raises no `before-input-event` in main. An off-screen window never has the system's focus, so `webContents.isFocused()` is false for every page there, and switching to another app and back, main's own handling of a person's keys in a page, and anything else that turns on a window in front need real input on the macOS test VM:

1. `test-studio-on-mac`: `reset-vm`, then `install-release` (or `install-preview`).
2. Launch past setup on a disposable workspace: `open -n -g -a /Applications/Instrument.app --env INSTRUMENT_TEST_COPY=1 --env SKIP_ONBOARDING=true --env INSTRUMENT_WORKSPACE=<empty dir> --args --remote-debugging-port=48183` over SSH, then `tunnel`.
3. Hold the slowdown for as long as the presses take: `scripts/studio-drive run --port <local port> --slow 20 -e 'await new Promise((r) => setTimeout(r, 600_000))'` in the background, and use other commands over the same port to set up and read (`keyboard()`, `state`).
4. Press with `drive-host-desktop`: `click` / `right_click` with `delivery_mode=foreground` at the window's screen coordinates, keys with `press_key scope=desktop`.

A bug like this showed in two of three tries that way and never with a CDP press. Hover-only controls (a row's ✕) do not appear for the desktop driver's pointer moves; show them for the run by injecting a style over CDP (`js` that appends a `<style>` making them visible).

## Picturing a bug and its fix

Set the state up through RPC on a fixture, take the picture, then edit the page in the same run to show the proposed change, and label that picture as mocked. Use the app's own classes so the mock matches the theme, and mock each version when a fix could go more than one way.

- An unread chat: `rpc("workspace.chats.unread", { id: "red-and-blue-squares" })`.
- A project: `rpc("workspace.projects.create", { name })`, once per boot, since the fixture keeps it between runs.
- Only unread chats: `goto("/chat-list")`, `field("Search chats").click()`, then `click("Unread")`.
- Text split over several nodes: take the innermost element whose whole text matches, `[...document.querySelectorAll("*")].filter((e) => e.textContent === "…").pop()`.
