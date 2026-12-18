# Plan: diagnostics that work in the packaged app as they do in development

Status: open. Nothing built yet; the audit below is the first step.

The slow-frame log ([slow-frames](../follow-ups/slow-frames.md)) was checked in a development run, where it named the scripts behind each slow frame. The packaged app never named one: its renderer is served from the app's own scheme, and Chromium's long animation frames name scripts only on an http(s) page, so every packaged line read `script=0ms` (ac9eb4d60 made the line say so). The logs and alarms have found many edge-case bugs, so a diagnostic that is blind only in the build people run costs us the bugs it would have found.

## 1. Audit every diagnostic against the packaged build

For each log line, counter, report and alarm, and each signal a [follow-up](../follow-ups/README.md) waits on: does it fire, and do its fields vary, in the installed app's own log on macOS and Windows? Look for what differs between the two builds: web APIs that need an http(s) page or a document policy, names minified in the bundle, branches on `app.isPackaged` or the build mode, fuses, the sandbox, sampling thresholds that never trip, and log rotation dropping a line before anyone reads it. Each finding is fixed or recorded in `docs/findings/`.

## 2. Name the functions behind slow frames in a packaged build

The JS Self-Profiling API samples the renderer's stacks and works on the app's scheme when the page is served with `Document-Policy: js-profiling`. In a bare Electron page, sampling every 10 ms left a 32 ms block of JavaScript within run-to-run noise (three alternating runs each way). Facebook reported under 1% on page loads; Sentry's browser profiling is built on it.

Behind a developer setting or a flag first, not on for everyone: serve the renderer with the header, keep a rolling profile, and when a long animation frame arrives, name the functions its time was spent in. Before it ships:

- Measure the launch cost in the app itself, where the browser maps all of the bundle's code for the profiler on load.
- Names in the packaged bundle are minified, so either the line carries what the source maps turn back into names, or a release's maps are kept to read it with.
