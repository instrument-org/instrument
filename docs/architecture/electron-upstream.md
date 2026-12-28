# Electron and Chromium upstream

What Studio leaves to Electron and Chromium, what it sets itself, and what to read and check again when the Electron version moves. Most of what goes wrong across an upgrade is a Chromium default that changed, and other Electron apps have usually met it first.

## What the app sets

- **The version** is the `electron` entry of the catalog in `pnpm-workspace.yaml`. `agent-reference get electron` gives its source at that version.
- **Chromium switches** are all set in [`setup-environment.ts`](../../apps/studio/src/electron-main/setup-environment.ts), before the app is ready, each with its reason beside it. None of them chooses how the app draws: whether the GPU is used, and through which backend, is Chromium's choice.
- **Drawing without the GPU** is the one override, for a machine whose driver leaves the window blank or garbled: `{"disable-hardware-acceleration": true}` in `launch-overrides.json` in the app's data folder ([`launch-overrides.ts`](../../apps/studio/src/electron-main/lib/launch-overrides.ts)). Every launch logs the file's path.
- **What Chromium chose** is one `GpuStatus` line in the launch log ([`gpu-status.ts`](../../apps/studio/src/electron-main/lib/gpu-status.ts)): accelerated or software, the card, the renderer. A run that falls back to software later is recorded as an event ([crashes-and-freezes.md](crashes-and-freezes.md)).

## On an upgrade

1. **Read Electron's breaking changes** for every major version crossed (`breaking-changes.md`, in the docs folder of the `electron` reference) and the release notes of the version taken.
2. **Read VS Code's startup switches.** `src/mainImpl.ts` in the `vscode` reference sets `enable-features`, `disable-features` and `disable-blink-features`, each entry with the Chromium or VS Code issue behind it. A switch added or dropped there since the last upgrade is a regression met on that Chromium across far more machines than Studio runs on, and the history of that file names the commit and the issue. The other apps in the `electron-apps` reference set are worth the same read when a problem is already in hand.
3. **Check each switch the app sets** against the reason beside it: the feature may have shipped, been renamed, or stopped reading the setting. `FedCm` is off because Electron has no account chooser: once it has one, turn the feature back on and sign in with Google on a site that uses it.
4. **Boot on each platform and read the `GpuStatus` line.** It should say `accelerated` wherever it did before. Then start once with `disable-hardware-acceleration` on and confirm the app opens in software.
5. **Check again every finding and follow-up that names an upstream issue**: `rg -l 'electron/electron#|issues.chromium.org' docs/findings docs/follow-ups`.

## Before adding a switch

Run it on each platform and read the `GpuStatus` line and `chrome://gpu`'s feature status after it: a switch means what the Chromium under it has left to fall back to. `disable-skia-graphite` is the example. Other apps have shipped it to keep GPU drawing while avoiding a Graphite bug, and on macOS it turns GPU drawing off altogether, compositing and rasterization included, because Graphite is the only GPU backend Chromium has there.
