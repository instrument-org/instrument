# Whether extension native helpers stay one per connection

**Status:** closed 2026-12-20: one helper per connection holds · **Check after:** 2026-12-16 · **Last checked:** 2026-12-19

## What we're waiting to learn

An extension that talks to an app on this computer (1Password, KeePassXC, Bitwarden's desktop unlock) does it through a helper process the library starts for `runtime.connectNative`. Before the library's fix (`native-messaging-host.ts` in [`packages/electron-chrome-extensions`](../../packages/electron-chrome-extensions)) tied each helper to its worker, page and extension, a 1Password worker that Electron stopped when idle left its helper running, and a new one started each time the worker woke: 1,060 helpers in a day on one Mac, with 1Password's popup stuck on "Open 1Password". The fix keeps a worker running while its port is open, as Chrome does, ends a helper with whatever opened it, and caps one extension at 8 open helpers. What's left to learn is whether a real day of use shows one helper per connection, and whether the cap ever fires.

## The signal

In a packaged build's `logs/main.log`, the `native messaging:` lines:

- `opened ... for <extension id> pid=...` and `closed ... (<reason>)`. A healthy day has a handful of opens per extension, mostly at launch and after updates.
- `has N connections open; closing its oldest`: an extension reaching the cap. Any of these means an extension reconnects without disconnecting.
- `ignored SIGTERM; killing it`: a helper that would not end.
- `closed ... (it exited, code N); its last error output: ...`: a helper failing on its own, with what it printed.

Count opens and closes over a day, not only the warnings. Alongside, count the helpers running under the app: `ps -axo ppid,command | awk -v p=$(pgrep -x Instrument | head -1) '$1==p' | grep -c BrowserSupport` should stay at 1 with 1Password installed.

## What each answer means

- **One helper, few opens:** close this follow-up.
- **Opens every minute or so with `its worker stopped`:** the worker is stopping despite the open port; check that `startTask` still exists on `ServiceWorkerMain` in the Electron in use.
- **The cap firing:** read which extension and what it does before connecting; raise the cap only if the extension really holds that many ports in Chrome.

## Result

Checked 2026-12-19 from the main log of a Mac in daily use since 2026-12-02. One to nine opens a day, 26 on the busiest (2026-12-07); every close gives the extension disconnecting as its reason. The cap never fired, no helper ignored SIGTERM, and one helper runs under the app. Before the fix it was 1,060 opens a day.
