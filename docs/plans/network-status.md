# Plan: one network status, shown in the window's corner

Status: done. Landed in full: the status, the window-bar pill and its card in `f5721409f` (which replaced `PlatformApiIndicator`), setup's pill opening the card in `2d35eedf9`. The card's Status link waits on a status page.

When the computer is offline, or online but Instrument's servers don't answer, the window's corner says so with one pill, in setup and in the app alike. No screen handles the network itself: forms, sheets and sign-in pages stay as they are, and a request that fails while the pill is up fails the way it always does. A chat's turn is the exception: it [waits](#a-turn-waits-out-a-lost-connection).

## The status

One value, kept in main (`electron-main/lib/network-status.ts`) and sent live to every window over `network.live.status` (`NetworkStatus`, `shared/network-status.ts`). A development build's `INSTRUMENT_NETWORK_STATUS=offline|instrument-unreachable` pins it, for scenarios and screenshots:

- `online`: the computer has a connection and the platform API answers.
- `offline`: Electron's `net.isOnline()` says there is no connection and the platform API is not known to answer. `net.isOnline()` can keep saying so after a connection came up (an app opened at login, before the network), so while it does the platform API is asked too, and an answer counts as online. Checked when the OS reports a change (`powerMonitor` and the renderer's `online`/`offline` events, forwarded) and every 15 seconds, since `net.isOnline` can miss a dropped Wi-Fi network that still holds an address, and a turn should hear of a drop before it runs out of tries.
- `instrument-unreachable`: online, and the platform API does not answer. It comes from the probe (`platform-api/reachability.ts`), which asks only while something failed: every 5 seconds in a development build, doubling from 5 seconds to a minute in a packaged one. Any HTTP response counts as an answer, so an API error is not "unreachable".

A failed request to the platform API reports its outcome to the probe as it does now, so the status turns as soon as a request finds out, not only on the timer. Coming back online, or the API answering again, runs the queries that failed again.

## On screen

- **The pill**, beside the bell in the window bar, and in setup's top-right corner. Offline: "You're offline" in setup, since a local model gets through setup with no network, "Offline" in the app. Unreachable: "Can't reach Instrument". It goes away by itself.
- **The card**, opened from the app's pill. Offline: "You're offline" / "Instrument can't reach AI providers until your computer is back online. Your local files and folders still work." Unreachable: "Can't reach Instrument models" / "Chats on Instrument models, web search, and dictation aren't available right now." A Status link joins it once there is a status page. It never mentions other providers.

The development-build indicator for an API server that isn't running (`PlatformApiIndicator`) becomes this pill, naming the server only in developer mode.

## A turn waits out a lost connection

The workspace's host process is told of each drop (`noteConnection`, `lib/connection-drops.ts`). A model request that times out or fails in a way another try could fix, while the status is `offline`, puts its turn in the agent machine's `WaitingForConnection` ([`agent.ts`](../../packages/workspace/src/machines/agent.ts), [`connection-wait.ts`](../../packages/workspace/src/lib/connection-wait.ts)). The turn goes on when the connection is back, with all of its tries.

- **A wrong `offline` costs a pause.** The turn also tries its request while it waits, after 30 seconds at first and at most 8 minutes apart, and an answer carries it on.
- **It ends.** After 6 hours awake the turn ends on its error, as it does online. Stop ends it at once.
- **It is not a stall.** A waiting task doesn't wake its chat as stalled, and after 5 minutes the chat stops keeping the computer awake.
- **A model on this computer or the local network never waits**, and neither does a turn while the status is `online` or `instrument-unreachable`: a provider that is down uses up the tries and ends the turn.
- **On screen** it is the failed attempt's own card, "You’re offline. Instrument will try again when you’re back online.", without Try now while the turn is running.

## Out of scope

- Holding Send.
- Per-provider reachability (ChatGPT, Claude, Grok, key providers): their failures stay their own errors.
