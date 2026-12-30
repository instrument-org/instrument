# Plan: diagnostics that work in the packaged app as they do in development

Status: open. The first audit pass is done and its findings fixed, and the frame profiler is built behind a developer flag and was read in real use, where the first name to lead was fixed (`9ea33b02de`); [slow-frames](../follow-ups/slow-frames.md) carries it from here. Left: the sustained-CPU warning compares Electron's `percentCPUUsage`, which is divided by the processor count, with a limit meant as a share of one core (`process-cpu.ts`), so one busy core never trips it on a computer with seven or more; a renderer hang's stack has not been seen in a packaged build; the installed Windows log has not been read for this audit.

The slow-frame log ([slow-frames](../follow-ups/slow-frames.md)) was checked in a development run, where it named the scripts behind each slow frame. The packaged app never named one: its renderer is served from the app's own scheme, and Chromium's long animation frames name scripts only on an http(s) page, so every packaged line read `script=0ms` (ac9eb4d60 made the line say so). The logs and alarms have found many edge-case bugs, so a diagnostic that is blind only in the build people run costs us the bugs it would have found.

## 1. Audit every diagnostic against the packaged build

For each log line, counter, report and alarm, and each signal a [follow-up](../follow-ups/README.md) waits on: does it fire, and do its fields vary, in the installed app's own log on macOS and Windows? Look for what differs between the two builds: web APIs that need an http(s) page or a document policy, names minified in the bundle, branches on `app.isPackaged` or the build mode, fuses, the sandbox, sampling thresholds that never trip, and log rotation dropping a line before anyone reads it. Each finding is fixed or recorded in `docs/findings/`.

A first pass read the code and the installed macOS app's own log (about 137,000 lines over eleven weeks); Windows is unread. What it found:

- **The window's own warnings and errors never reach the log.** `forwardRendererLog` returns at once outside development (`client/lib/forward-renderer-logs.ts`), and main listens for `renderer-log` only in its development block (`electron-main/lib/electron-logger.ts`). No line from an explicit `logger.warn` or `logger.error` in the window is in the installed log, among them the signal [new-tab-stays-after-first-send](../follow-ups/new-tab-stays-after-first-send.md) waits on and the cause behind every error toast. Uncaught errors reach it by another route. Fixed: a packaged build writes them under the `renderer` scope, through the redaction every main line gets.
- **`debug` lines are dropped.** The packaged file transport is at `info`, so a key sent without focus that the page did not report handling (`keyboard-without-focus.ts`) is never written, while 304 lines of the same feature at `info` are. Fixed: that line is at `info`, naming a key like `Enter` but never a typed character.
- **Boot marks after a reload read as boot times.** `first render at` is logged for every page load in milliseconds since the process started: 10 of 69 such lines are over two minutes, one about 5.7 hours. Fixed: each mark is logged once per window.
- **Never seen firing, so unproven:** the sustained-CPU line (`process-cpu.ts`, none in the log) and a renderer hang's stack (`register-crash-diagnostics.ts`, no `unresponsive` line, and no packaged way to make a hang). Each needs one positive control in a packaged build. The CPU reads now log the hottest process once a day (`CPU read:`), so a log with no episode still shows whether they read above 0. The hang stack still needs a preview build made to hang.

## 2. Name the functions behind slow frames in a packaged build

The JS Self-Profiling API samples the renderer's stacks and works on the app's scheme when the page is served with `Document-Policy: js-profiling`. In a bare Electron page, sampling every 10 ms left a 32 ms block of JavaScript within run-to-run noise (three alternating runs each way). Facebook reported under 1% on page loads; Sentry's browser profiling is built on it.

Built behind the developer flag Frame Profiler (`client/lib/frame-profiler.ts`), off for everyone else. In production builds, launch-ab over 20 paired runs put first paint about 20 ms later with the profiler sampling and no measurable change with the header alone; renderer CPU rose about 0.19 s per idle minute, off the main thread; scroll and typing frames showed no difference. What is left: serve the renderer with the header, keep a rolling profile, and when a long animation frame arrives, name the functions its time was spent in. Before it ships:

- Read a day of the line from real use and judge whether the names it gives point at fixes.
- The packaged bundle keeps function names, so no source maps are needed to read them.
